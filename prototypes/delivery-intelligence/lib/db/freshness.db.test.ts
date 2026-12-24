/**
 * Freshness read from the database (packet 12, section 5): `DbSource` on the no-snapshot path. F04 to F07, F10, F12
 * and F14 against Postgres, then the label's words for what was read. The pure rules are in lib/data/freshness.test.ts.
 */
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { describeMeta, describeSource } from '@/lib/data/freshness';
import { createSyntheticPortfolio, DEFAULT_SEED } from '@/lib/data/synthetic';
import { takeTestSuiteLock } from '@/lib/sync/locks';
import type { PortfolioData, SourceFreshness } from '@/lib/types';
import { createDb, type DbHandle } from './client';
import { DbSource } from './source';
import { writePortfolio } from './write';

const url = process.env.DATABASE_URL;
const MIN = 60_000;

describe.skipIf(!url)('DbSource freshness (packet 12, section 5)', () => {
  let handle: DbHandle;
  let lock: pg.Client;
  let source: PortfolioData;
  /** A fixed instant every row is placed around, so the words do not depend on how long the test takes. */
  const NOW = Date.parse('2026-12-24T12:00:00.000Z');
  const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();

  beforeAll(async () => {
    lock = new pg.Client({ connectionString: url });
    await lock.connect();
    await takeTestSuiteLock(lock);
    handle = createDb(url);
    await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL('./migrations', import.meta.url)) });
    source = createSyntheticPortfolio(DEFAULT_SEED);
  }, 300_000);

  afterAll(async () => {
    // Leave the synthetic book behind, as the other database tests do.
    if (handle) {
      await handle.db.execute(sql`delete from sync.backfill_position`);
      await handle.db.execute(sql`delete from sync.withheld_ref`);
      await writePortfolio(handle.db, source);
    }
    await handle?.close();
    await lock?.end();
  });

  async function empty() {
    await writePortfolio(handle.db, source);
    await handle.db.execute(sql`delete from sync.sync_run`);
    await handle.db.execute(sql`delete from sync.snapshot`);
    await handle.db.execute(sql`delete from sync.backfill_position`);
    await handle.db.execute(sql`delete from sync.withheld_ref`);
  }

  interface Run {
    source?: 'jira' | 'portfolio-csv';
    status: 'succeeded' | 'failed' | 'paused' | 'rejected';
    projects?: string[];
    started: string;
    finished: string;
    errors?: unknown[];
    asOf?: string;
    records?: number;
  }
  async function run(r: Run): Promise<string> {
    const src = r.source ?? 'jira';
    const out = await handle.db.execute<{ id: string }>(sql`
      insert into sync.sync_run (snapshot_id, system, finished_at, record_count, status, source, mode, started_at, as_of, errors, project_keys)
      values (null, ${src === 'jira' ? 'work-tracker' : 'portfolio-system'}::core.source_system_id, ${r.finished}::timestamptz, ${r.records ?? 5},
        ${r.status}::core.sync_status, ${src}::core.row_source, ${src === 'jira' ? 'incremental' : 'import'}::core.sync_mode,
        ${r.started}::timestamptz, ${r.asOf ?? (src === 'jira' ? r.started : null)}::timestamptz, ${JSON.stringify(r.errors ?? [])}::jsonb,
        string_to_array(${src === 'jira' ? (r.projects ?? ['PAY']).join(',') : ''}, ','))
      returning id`);
    return out.rows[0]!.id;
  }
  /** A portfolio import, so that the database loads when no Jira run has succeeded. */
  const feed = () => run({ source: 'portfolio-csv', status: 'succeeded', started: ago(60), finished: ago(59), asOf: ago(60 * 20) });

  const read = async () => (await new DbSource(handle.db).load()).meta;
  const jiraOf = (meta: PortfolioData['meta']) => meta.freshness.find((f) => f.system === 'work-tracker');

  /** Words in UTC, so they do not depend on the machine's zone. NOW is 12:00 UTC. */
  const say = (f: SourceFreshness) => describeSource(f, NOW, 'UTC');
  const p = (key: string, asOf: string | null, over: Partial<SourceFreshness['projects'][number]> = {}) => ({ key, asOf, lastFailure: null, waiting: false, ...over });
  const waitFor = (key: string, runId: string) =>
    handle.db.execute(sql`
      insert into sync.backfill_position (project_key, first_run_id, started_at, phase, paused_run_id)
      values (${key}, ${runId}::uuid, ${ago(30)}::timestamptz, 'core', ${runId}::uuid)`);

  it('F04 A started 5 minutes ago and B 20: as of B, stale, naming B', async () => {
    await empty();
    await run({ status: 'succeeded', projects: ['A'], started: ago(5), finished: ago(4) });
    await run({ status: 'succeeded', projects: ['B'], started: ago(20), finished: ago(1) });
    // An older good run of A does not count: only each project's latest.
    await run({ status: 'succeeded', projects: ['A'], started: ago(40), finished: ago(39) });
    const f = jiraOf(await read())!;
    expect(f.projects).toEqual([p('A', ago(5)), p('B', ago(20))]);
    expect(f.asOf).toBe(ago(20));
    expect(f.limitMinutes).toBe(15);
    expect(say(f).text).toBe('Jira, stale: as of 11:40 (B)');
  }, 240_000);

  it('F05 a run that started 16 minutes ago and finished 10 minutes ago is stale: the start counts', async () => {
    await empty();
    await run({ status: 'succeeded', projects: ['PAY'], started: ago(16), finished: ago(10), records: 64 });
    const f = jiraOf(await read())!;
    expect(f.asOf).toBe(ago(16));
    // The finish is kept for the footer.
    expect(f.lastSyncedAt).toBe(ago(10));
    expect(f.recordCount).toBe(64);
    expect(say(f).state).toBe('stale');
    expect(say(f).text).toBe('Jira, stale: as of 11:44 (PAY)');
  }, 240_000);

  it('F06 a failed run after a good one 3 minutes ago: fresh, with "last sync failed"', async () => {
    await empty();
    await run({ status: 'succeeded', started: ago(3), finished: ago(2) });
    await run({ status: 'failed', started: ago(1), finished: ago(0.5), errors: [{ code: 'JiraServerError', message: 'Jira answered 500.' }] });
    // A failure older than the good run says nothing.
    await run({ status: 'failed', started: ago(30), finished: ago(29) });
    await run({ status: 'succeeded', projects: ['CARD'], started: ago(2), finished: ago(1) });
    await run({ status: 'failed', projects: ['CARD'], started: ago(8), finished: ago(7) });
    const f = jiraOf(await read())!;
    expect(f.lastFailure).toEqual({ at: ago(0.5), kind: 'failed' });
    expect(f.projects).toEqual([p('CARD', ago(2)), p('PAY', ago(3), { lastFailure: { at: ago(0.5), kind: 'failed' } })]);
    expect(say(f).text).toBe('Jira, as of 11:57, last sync failed (PAY)');
  }, 240_000);

  it('F06 a good run newer than the failure clears it', async () => {
    await empty();
    await run({ status: 'failed', started: ago(6), finished: ago(5) });
    await run({ status: 'succeeded', started: ago(3), finished: ago(2) });
    expect(jiraOf(await read())!.lastFailure).toBeNull();
  }, 240_000);

  it('F07 no successful Jira run: "Jira, not loaded", with its failure (S2)', async () => {
    await empty();
    await feed();
    await run({ status: 'failed', started: ago(6), finished: ago(5), errors: [{ code: 'budget', message: 'Jira, over the hourly limit.' }] });
    const meta = await read();
    const f = jiraOf(meta)!;
    expect(f).toMatchObject({ asOf: null, lastSyncedAt: null, recordCount: 0, projects: [p('PAY', null, { lastFailure: { at: ago(5), kind: 'budget' } })] });
    expect(describeMeta(meta, NOW, 'UTC').map((i) => i.text)).toEqual(['Jira, not loaded (PAY), over the hourly limit (PAY)', 'Portfolio system, as of 23 Dec 16:00']);
  }, 240_000);

  it('F07 M1 a project that has only failed is not hidden behind a loaded one: "not loaded (CARD)"', async () => {
    await empty();
    await run({ status: 'succeeded', projects: ['PAY'], started: ago(4), finished: ago(3) });
    await run({ status: 'failed', projects: ['CARD'], started: ago(3), finished: ago(2), errors: [{ code: 'budget', message: 'm' }] });
    // A first backfill with a position and no run yet is not loaded either.
    await handle.db.execute(sql`
      insert into sync.backfill_position (project_key, first_run_id, started_at, phase)
      values ('LOAN', gen_random_uuid(), ${ago(1)}::timestamptz, 'issues')`);
    const f = jiraOf(await read())!;
    expect(f.projects.map((x) => [x.key, x.asOf])).toEqual([
      ['CARD', null],
      ['LOAN', null],
      ['PAY', ago(4)],
    ]);
    expect(say(f).text).toBe('Jira, not loaded (CARD, LOAN), over the hourly limit (CARD)');
  }, 240_000);

  it('F10 a good run with 3 errors: "3 records could not be read", keys and codes only, never a restricted key', async () => {
    await empty();
    const restricted = 'PAY-99';
    await handle.db.execute(sql`insert into sync.withheld_ref (ref_hash, since) values (${createHash('sha256').update(`key:${restricted}`, 'utf8').digest('hex')}, now())`);
    await run({
      status: 'succeeded',
      projects: ['PAY', 'CARD'],
      started: ago(4),
      finished: ago(3),
      errors: [
        { code: 'unresolved-deliverable', issueKey: 'PAY-1', field: 'deliverableId', value: 'TD-987654321', message: 'PAY-1 names a secret deliverable.' },
        { code: 'bad-date', issueKey: 'PAY-2', field: 'dueDate', value: '2026-02-31', message: 'PAY-2 has a bad date.' },
        { code: 'bad-date', issueKey: 'PAY-2', field: 'startDate', value: '2026-02-30', message: 'PAY-2 has another bad date.' },
        { code: 'bad-date', issueKey: 'CARD-3', field: 'dueDate', value: 'x', message: 'CARD-3 has a bad date.' },
        // Withheld as restricted: never listed.
        { code: 'bad-date', issueKey: restricted, field: 'dueDate', value: 'y', message: 'A restricted issue.' },
        // A run-level notice names no issue: not a record.
        { code: 'deadlock', message: 'The database ended the run.' },
      ],
    });
    const meta = await read();
    const f = jiraOf(meta)!;
    expect(f.unreadable).toEqual([
      { key: 'CARD-3', code: 'bad-date' },
      { key: 'PAY-1', code: 'unresolved-deliverable' },
      { key: 'PAY-2', code: 'bad-date' },
    ]);
    for (const u of f.unreadable) expect(Object.keys(u).sort()).toEqual(['code', 'key']);
    const text = JSON.stringify(meta.freshness);
    for (const secret of ['TD-987654321', 'secret', 'bad date', restricted, 'deadlock', 'dueDate']) expect(text).not.toContain(secret);
    expect(say(f).text).toBe('Jira, as of 11:56, 3 records could not be read');
  }, 240_000);

  it("F10 only the errors of each project's latest good run count, and only that project's keys", async () => {
    await empty();
    await run({ status: 'succeeded', projects: ['PAY'], started: ago(9), finished: ago(8), errors: [{ code: 'bad-date', issueKey: 'PAY-7', field: 'f', value: null, message: 'm' }] });
    await run({ status: 'succeeded', projects: ['PAY'], started: ago(4), finished: ago(3), errors: [{ code: 'bad-date', issueKey: 'CARD-1', field: 'f', value: null, message: 'm' }] });
    expect(jiraOf(await read())!.unreadable).toEqual([]);
  }, 240_000);

  it("F12 a newer budget stop, and a newer stop by Jira's own header: \"over the hourly limit\"", async () => {
    for (const code of ['budget', 'jira-limit']) {
      await empty();
      await run({ status: 'succeeded', started: ago(4), finished: ago(3) });
      await run({ status: 'failed', started: ago(2), finished: ago(1), errors: [{ code, message: 'Jira, over the hourly limit.' }] });
      const f = jiraOf(await read())!;
      expect(f.lastFailure, code).toEqual({ at: ago(1), kind: 'budget' });
      expect(say(f).text, code).toBe('Jira, as of 11:56, over the hourly limit (PAY)');
    }
  }, 240_000);

  it('F12 a newer pause: "waiting for a person"', async () => {
    await empty();
    await run({ status: 'succeeded', started: ago(4), finished: ago(3) });
    await run({ status: 'paused', started: ago(2), finished: ago(1) });
    const f = jiraOf(await read())!;
    expect(f.lastFailure).toEqual({ at: ago(1), kind: 'paused' });
    expect(say(f).text).toBe('Jira, as of 11:56, waiting for a person (PAY)');
  }, 240_000);

  it('F12 M2 one project waiting for a person does not hide that another is stale', async () => {
    await empty();
    await run({ status: 'succeeded', projects: ['PAY'], started: ago(5), finished: ago(4) });
    await run({ status: 'succeeded', projects: ['CARD'], started: ago(50), finished: ago(49) });
    const paused = await run({ status: 'paused', projects: ['PAY'], started: ago(2), finished: ago(1) });
    await waitFor('PAY', paused);
    // A completed backfill does not wait.
    await handle.db.execute(sql`
      insert into sync.backfill_position (project_key, first_run_id, started_at, phase, completed_at)
      values ('CARD', ${paused}::uuid, ${ago(60)}::timestamptz, 'core', ${ago(55)}::timestamptz)`);
    const f = jiraOf(await read())!;
    expect(f.waitingForPerson).toEqual(['PAY']);
    expect(f.projects.find((x) => x.key === 'PAY')!.waiting).toBe(true);
    const item = say(f);
    expect(item.state).toBe('stale');
    expect(item.text).toBe('Jira, stale: as of 11:10 (CARD), waiting for a person (PAY)');
  }, 240_000);

  it('F12 M2 every project waiting: "waiting for a person", with the oldest time', async () => {
    await empty();
    const good = await run({ status: 'succeeded', projects: ['PAY'], started: ago(5), finished: ago(4) });
    await waitFor('PAY', good);
    expect(say(jiraOf(await read())!).text).toBe('Jira, waiting for a person (PAY), as of 11:55');
  }, 240_000);

  it('F14 a portfolio extract is as of its as-of: 25 hours old fresh, then 26 stale', async () => {
    await empty();
    await run({ source: 'portfolio-csv', status: 'succeeded', started: ago(10), finished: ago(9), asOf: ago(25 * 60) });
    let f = (await read()).freshness.find((s) => s.system === 'portfolio-system') as SourceFreshness;
    expect(f).toMatchObject({ asOf: ago(25 * 60), lastSyncedAt: ago(9), limitMinutes: 26 * 60, projects: [], unreadable: [] });
    expect(say(f).state).toBe('fresh');
    await empty();
    await run({ source: 'portfolio-csv', status: 'succeeded', started: ago(10), finished: ago(9), asOf: ago(26 * 60) });
    await run({ source: 'portfolio-csv', status: 'rejected', started: ago(5), finished: ago(4) });
    f = (await read()).freshness.find((s) => s.system === 'portfolio-system') as SourceFreshness;
    expect(say(f).text).toBe('Portfolio system, stale: as of 23 Dec 10:00, last sync failed');
  }, 240_000);

  it('F14 S2 a feed that has only failed: "not loaded", with its failure', async () => {
    await empty();
    await run({ status: 'succeeded', started: ago(4), finished: ago(3) });
    await run({ source: 'portfolio-csv', status: 'rejected', started: ago(5), finished: ago(4) });
    const f = (await read()).freshness.find((s) => s.system === 'portfolio-system')!;
    expect(f).toMatchObject({ asOf: null, lastSyncedAt: null, recordCount: 0 });
    expect(say(f).text).toBe('Portfolio system, not loaded, last sync failed');
  }, 240_000);

  it('a snapshot build keeps its finish times as the as-of', async () => {
    await writePortfolio(handle.db, source);
    expect((await read()).freshness).toStrictEqual(source.meta.freshness);
  }, 240_000);
});
