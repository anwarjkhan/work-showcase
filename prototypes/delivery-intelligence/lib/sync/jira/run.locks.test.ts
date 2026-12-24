/**
 * Task 12.1: the run lock and the two connections (packet 12-13, sections 2 and 3, cases L01 to L17).
 * Every test names its case id. A fake Jira and a database of its own: no network.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { JiraError } from './errors';
import { JIRA_CONFIG } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as schema from '@/lib/db/schema';
import * as t from '@/lib/db/schema';
import { takeWriterLock, tryFeedLock, tryProjectLock, unlockAll, writerLockWaiters } from '../locks';
import { openScratch, emptySyncTables, type Scratch } from '../test-db';
import { CsvFolderFeed } from '../portfolio/csv-folder-feed';
import { importExtract } from '../portfolio/import';
import { edit, fixtureIssue, inwardLink, outwardLink, RUN_AT } from './normalise/test-input';
import { sandboxDirectory } from './sandbox-book';
import { readLedger } from './budget';
import { runJiraSync, type JiraResult } from './run';
import { CLOUD_ID, fakeJira, type FakeHooks } from './test-fake';
import type { JiraIssue } from './types';

const url = process.env.DATABASE_URL;
const A = 'DEMO',
  B = 'XYZ';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const base = { pointsPerHour: 100_000_000, cloudId: CLOUD_ID, config: JIRA_CONFIG, boardIds: [42], directory: sandboxDirectory, now: RUN_AT };
const story = (n: number, project = A) =>
  edit(fixtureIssue('DEMO-20'), { id: String(40000 + n), key: project + '-' + (2000 + n), parent: null, noLinks: true });
const LATER = '2026-11-19T08:00:00.000Z';

describe.skipIf(!url)('12.1: the run lock and the two connections', () => {
  let scratch: Scratch;
  let pool: pg.Pool;
  let db: Database;
  beforeAll(async () => {
    scratch = await openScratch();
    pool = scratch.handle.pool;
    db = scratch.handle.db;
  }, 60000);
  afterAll(async () => {
    await scratch?.close();
  }, 30000);
  beforeEach(async () => {
    await emptySyncTables(scratch.handle);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  type Fake = ReturnType<typeof fakeJira>;
  const run = (
    jira: Fake,
    over: Partial<Parameters<typeof runJiraSync>[0]> = {},
  ): Promise<JiraResult> => runJiraSync({ ...base, projectKeys: [A], pool, client: jira.client, mode: 'backfill', ...over });
  const slowFields = (ms = 200): FakeHooks => ({ before: async (kind) => void (kind === 'field' && (await sleep(ms))) });
  const runs = () => db.select().from(t.syncRun);
  const issuesOf = (...list: JiraIssue[]) => list;
  /** A database default reaches only new connections, so the pool's idle ones are ended first. */
  const setDefault = async (value: string | null, setting = 'idle_in_transaction_session_timeout') => {
    await scratch.admin.query(`alter database ${scratch.name} ${value ? 'set ' + setting + ' = ' + value : 'reset ' + setting}`);
    const probe = (await scratch.probe.query('select pg_backend_pid() p')).rows[0].p;
    await scratch.admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> $2', [scratch.name, probe]);
    await sleep(300);
  };
  const lockFree = async (key: string) => {
    const ok = await tryProjectLock(drizzle(scratch.probe, { schema }), key);
    await unlockAll(drizzle(scratch.probe, { schema }));
    return ok;
  };

  /** A pool whose first connection of a run is the lock connection and whose second is the data connection. It logs what each is asked. */
  function spy(log: string[], onQuery?: (role: 'lock' | 'data', text: string, run: () => Promise<unknown>) => Promise<unknown> | undefined) {
    const clients: pg.PoolClient[] = [];
    let n = 0;
    const spied = {
      async connect() {
        const client = await pool.connect();
        const role = n++ % 2 === 0 ? 'lock' : 'data';
        clients.push(client);
        const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
        const release = client.release.bind(client);
        (client as unknown as { query: unknown }).query = (...args: unknown[]) => {
          const first = args[0] as string | { text: string };
          const text = typeof first === 'string' ? first : first.text;
          log.push(role + ': ' + text);
          return onQuery?.(role, text, () => query(...args)) ?? query(...args);
        };
        (client as unknown as { release: unknown }).release = (destroy?: boolean) => {
          (client as unknown as { query: unknown }).query = query;
          (client as unknown as { release: unknown }).release = release;
          release(destroy);
        };
        return client;
      },
    };
    return { pool: spied as unknown as pg.Pool, clients };
  }

  it('L01 two runs for one project started together: exactly one runs, 20 times over', async () => {
    for (let i = 0; i < 20; i++) {
      await emptySyncTables(scratch.handle);
      const [x, y] = [fakeJira(slowFields()), fakeJira(slowFields())];
      x.state.issues = y.state.issues = issuesOf(story(1));
      const results = await Promise.all([run(x), run(y)]);
      expect(results.map((r) => r.status).sort()).toEqual(['refused', 'succeeded']);
      const refused = results.findIndex((r) => r.status === 'refused');
      expect(results[refused]).toMatchObject({ reason: 'locked', project: A });
      // The refused run made no request and left no record.
      expect([x, y][refused]!.client.requestCount).toBe(0);
      expect(await runs()).toHaveLength(1);
    }
  }, 120000);

  it('L03 runs for A+B and B+A together: one runs, one is refused, and nothing deadlocks', async () => {
    for (let i = 0; i < 10; i++) {
      await emptySyncTables(scratch.handle);
      const [x, y] = [fakeJira(slowFields()), fakeJira(slowFields())];
      x.state.issues = y.state.issues = issuesOf(story(1), story(2, B));
      const results = await Promise.all([run(x, { projectKeys: [A, B] }), run(y, { projectKeys: [B, A] })]);
      expect(results.map((r) => r.status).sort()).toEqual(['refused', 'succeeded']);
      expect(await runs()).toHaveLength(1);
    }
  }, 120000);

  it('L15 a refused run writes no sync_run row and makes no request', async () => {
    const holder = await pool.connect();
    try {
      expect(await tryProjectLock(drizzle(holder, { schema }), A)).toBe(true);
      const jira = fakeJira();
      expect(await run(jira)).toMatchObject({ status: 'refused', reason: 'locked', project: A });
      expect(jira.client.requestCount).toBe(0);
      expect(await runs()).toHaveLength(0);
    } finally {
      holder.release(true);
    }
    // A project of the run that comes first, and is free, is not left locked by the refusal for the one after it.
    const other = await pool.connect();
    try {
      expect(await tryProjectLock(drizzle(other, { schema }), B)).toBe(true);
      const jira = fakeJira();
      expect(await run(jira, { projectKeys: [A, B] })).toMatchObject({ status: 'refused', project: B });
      expect(jira.client.requestCount).toBe(0);
      expect(await lockFree(A)).toBe(true);
    } finally {
      other.release(true);
    }
  });

  /** The fixture of L02 and L13: two projects, a link between them, a person in both, a sprint on two boards and an issue that moves. */
  const ADA = '5b10ac8d82e05b22cc7d4e01';
  function world() {
    const d1 = edit(story(1), { assignee: ADA, fields: { updated: LATER } });
    d1.fields.issuelinks = [{ ...outwardLink('Needs', '59001', { id: '40002', key: 'XYZ-2002' }) }];
    const x1 = edit(story(2, B), { assignee: ADA, fields: { updated: LATER } });
    x1.fields.issuelinks = [{ ...inwardLink('Needs', '59001', { id: '40001', key: 'DEMO-2001' }) }];
    const before = story(10);
    const moved = edit(story(10, B), { fields: { updated: LATER } });
    return { d1, x1, before, moved };
  }
  async function dump() {
    const tables = await db.execute<{ s: string; n: string }>(
      sql`select table_schema s, table_name n from information_schema.tables
        where table_schema in ('core','raw') or (table_schema='sync' and table_name not in ('sync_run', 'budget_use', 'backfill_position')) order by 1,2`,
    );
    const out: Record<string, unknown> = {};
    for (const { s, n } of tables.rows) {
      const found = await db.execute(sql.raw(`select coalesce(jsonb_agg(x order by x::text),'[]') as rows from "${s}"."${n}" x`));
      out[s + '.' + n] = found.rows[0]!.rows;
    }
    return out;
  }
  const bothBoards = (jira: Fake) => {
    const sprint = jira.state.sprints.values[0]!;
    jira.state.boards = { '42': [sprint], '43': [sprint] };
  };

  it('L02 runs for A and for B together equal the same runs one after the other', async () => {
    const outcome = async (how: 'AB' | 'BA' | 'together') => {
      await emptySyncTables(scratch.handle);
      const { d1, x1, before, moved } = world();
      const jira = fakeJira(how === 'together' ? slowFields(150) : {});
      bothBoards(jira);
      const options = { boardIds: [42, 43] };
      jira.state.issues = [before];
      expect((await run(jira, options)).status).toBe('succeeded');
      jira.state.issues = [d1, x1, moved];
      // One client each, over the same fake Jira: a client's meter serves one run at a time.
      const other = { ...jira, client: jira.another() };
      const go = (project: string) => run(project === A ? jira : other, { ...options, projectKeys: [project], mode: 'incremental' });
      const results =
        how === 'together'
          ? await Promise.all([go(A), go(B)])
          : how === 'AB'
            ? [await go(A), await go(B)]
            : [await go(B), await go(A)];
      expect(results.map((r) => r.status)).toEqual(['succeeded', 'succeeded']);
      return dump();
    };
    const ab = await outcome('AB');
    const ba = await outcome('BA');
    const together = await outcome('together');
    // The shared tables hold what the shared tables hold after any order.
    for (const key of ['raw.jira_issue_link', 'raw.jira_user', 'raw.jira_sprint', 'sync.field_map', 'sync.status_map', 'core.person'])
      expect(together[key], key).toEqual(ab[key]);
    expect([ab, ba]).toContainEqual(together);
    // The link between the projects, the person in both, the sprint on two boards and the moved issue are all there once.
    expect(together['raw.jira_issue_link']).toHaveLength(1);
    expect((together['raw.jira_user'] as unknown[]).length).toBeGreaterThan(0);
    expect((together['raw.jira_sprint'] as unknown[]).length).toBeGreaterThan(0);
    const issues = together['raw.jira_issue'] as { jira_id: number; project_key: string; deleted_at: string | null }[];
    expect(issues.find((i) => i.jira_id === 40010)).toMatchObject({ project_key: B, deleted_at: null });
  }, 240000);

  it('L04 a run for A while the portfolio import runs: both succeed. A second import at the same time is refused', async () => {
    const feed = () => new CsvFolderFeed(fileURLToPath(new URL('../portfolio/fixtures/pts-20261126-1730', import.meta.url)));
    const jira = fakeJira(slowFields(100));
    jira.state.issues = issuesOf(story(1));
    const [imported, ran] = await Promise.all([importExtract(db, feed(), { now: '2026-12-01T00:00:00Z' }), run(jira)]);
    expect(imported.status).toBe('succeeded');
    expect(ran.status).toBe('succeeded');
    // The import of a feed holds the feed lock for its transaction: a second one does not wait, it is refused.
    const holder = await pool.connect();
    try {
      const h = drizzle(holder, { schema });
      await holder.query('begin');
      expect(await tryFeedLock(h, 'csv-folder')).toBe(true);
      const before = await db.select().from(t.syncRun);
      const second = await importExtract(db, feed(), { now: '2026-12-02T00:00:00Z' });
      expect(second.status).toBe('refused');
      expect(await db.select().from(t.syncRun)).toHaveLength(before.length);
      await holder.query('rollback');
    } finally {
      holder.release();
    }
    expect((await importExtract(db, feed(), { now: '2026-12-02T00:00:00Z' })).status).not.toBe('refused');
    // The feed lock comes before the writer lock: a second import of a held feed is refused at once, whoever holds the writer lock.
    const feedHolder = await pool.connect();
    const writerHolder = await pool.connect();
    try {
      await feedHolder.query('begin');
      expect(await tryFeedLock(drizzle(feedHolder, { schema }), 'csv-folder')).toBe(true);
      await writerHolder.query('begin');
      await takeWriterLock(drizzle(writerHolder, { schema }));
      const answer = await Promise.race([importExtract(db, feed(), { now: '2026-12-03T00:00:00Z' }), sleep(4000).then(() => 'waited')]);
      expect(answer).toMatchObject({ status: 'refused' });
    } finally {
      await writerHolder.query('rollback');
      await feedHolder.query('rollback');
      writerHolder.release();
      feedHolder.release();
    }
  }, 120000);

  /** Starts the child of test-child.mjs. `said(text)` resolves when it prints that text. */
  function child(env: Record<string, string> = {}) {
    const proc = spawn(process.execPath, [fileURLToPath(new URL('./test-child.mjs', import.meta.url))], {
      env: { ...process.env, DATABASE_URL: scratch.url, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '',
      errors = '';
    proc.stdout.on('data', (d) => (output += d));
    proc.stderr.on('data', (d) => (errors += d));
    const exited = new Promise<number | null>((resolve) => proc.on('exit', (code) => resolve(code)));
    return {
      proc,
      exited,
      said: (text: string) => expect.poll(() => (output.includes(text) ? true : errors || undefined), { timeout: 60000, interval: 100 }).toBe(true),
    };
  }
  const freeSoon = (key: string) => expect.poll(() => lockFree(key), { timeout: 20000, interval: 200 }).toBe(true);
  /** The writer lock is free when a transaction of ours takes it at once. */
  const writerFree = () =>
    Promise.race([db.transaction((tx) => takeWriterLock(tx)).then(() => true), sleep(5000).then(() => false)]);

  async function killed(during: 'fetching' | 'writing') {
    const good = fakeJira();
    expect((await run(good)).status).toBe('succeeded');
    const before = await dump();
    const blocker = await pool.connect();
    const kid = child(during === 'fetching' ? { CHILD_HANG: 'fetch' } : {});
    try {
      if (during === 'fetching') await kid.said('FETCHING');
      else {
        // A table lock held here stops the child inside its write phase: it has the writer lock and has not committed.
        await blocker.query('begin');
        await blocker.query('lock table raw.jira_issue_link in access exclusive mode');
        await expect
          .poll(async () => (await db.execute<{ n: number }>(sql`select count(*)::int n from pg_locks where not granted and relation = 'raw.jira_issue_link'::regclass`)).rows[0]!.n, {
            timeout: 60000,
            interval: 100,
          })
          .toBeGreaterThan(0);
        expect(await writerFree()).toBe(false);
      }
      expect((await runs()).filter((r) => r.status === 'running')).toHaveLength(1);
      expect(await lockFree(A)).toBe(false);
      kid.proc.kill('SIGKILL');
      await kid.exited;
    } finally {
      kid.proc.kill('SIGKILL');
      await blocker.query('rollback').catch(() => {});
      blocker.release(true);
    }
    await freeSoon(A);
    expect(await writerFree()).toBe(true);
    const [hung] = (await runs()).filter((r) => r.status === 'running');
    expect(hung).toMatchObject({ status: 'running', finishedAt: null, projectKeys: [A] });
    // Core is as it was. A backfill's issue steps may have committed raw rows.
    const core = (all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).filter(([name]) => name.startsWith('core.')));
    expect(core(await dump())).toEqual(core(before));
    // The killed run's reservation never closed, so it still counts in full in the hour.
    const reserved = await db.select().from(t.budgetUse).where(eq(t.budgetUse.runId, hung!.id));
    expect(reserved).toEqual([expect.objectContaining({ pointsUsed: null, releasedAt: null })]);
    expect((await readLedger(db, new Date(RUN_AT))).find((r) => r.points === reserved[0]!.pointsReserved)).toBeDefined();
    // Killed in the write phase the backfill is unfinished, so only a backfill goes on.
    const next = await run(good, { mode: during === 'writing' ? 'backfill' : 'incremental' });
    expect(next.status).toBe('succeeded');
    const [marked] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, hung!.id));
    expect(marked).toMatchObject({ status: 'failed', errors: [{ code: 'interrupted' }] });
    expect(marked!.finishedAt).not.toBeNull();
  }
  it('L05 a process killed during fetching frees its locks at once, leaves the record running and core as it was; the next run marks it interrupted', () => killed('fetching'), 180000);
  it('L06 a process killed during the write phase: as L05', () => killed('writing'), 180000);

  it('L07 Jira fails half way: the record says failed, written on the lock connection, with its request count; the last good data stays and the locks are free', async () => {
    const good = fakeJira();
    expect((await run(good)).status).toBe('succeeded');
    const before = await dump();
    const log: string[] = [];
    const spied = spy(log);
    // A run of another project is going: a failure of this one must not touch its record.
    const [other] = await db
      .insert(t.syncRun)
      .values({ status: 'running', system: 'work-tracker', mode: 'backfill', source: 'jira', projectKeys: [B] })
      .returning({ id: t.syncRun.id });
    const bad = fakeJira();
    bad.client.sprints = async () => {
      throw new JiraError('Sprints cannot be read.');
    };
    const result = await run(bad, { pool: spied.pool, mode: 'incremental' });
    expect(result.status).toBe('failed');
    const [row] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, result.runId));
    expect(row).toMatchObject({ status: 'failed', errors: [{ message: 'Sprints cannot be read.' }] });
    expect((row!.counts as Record<string, number>)['jira.requests']).toBe(bad.client.requestCount);
    expect(bad.client.requestCount).toBeGreaterThan(0);
    // Written by the lock connection, after the data transaction was rolled back; the data connection never wrote the record.
    const writes = (role: string) => log.filter((l) => l.startsWith(role + ': update "sync"."sync_run"'));
    expect(writes('lock')).toHaveLength(2); // the interrupted marking, then the failure
    expect(writes('data')).toHaveLength(0);
    const rolledBack = log.indexOf('data: rollback');
    expect(rolledBack).toBeGreaterThan(-1);
    const failed = log.map((l, i) => (l.startsWith('lock: update "sync"."sync_run"') ? i : -1)).filter((i) => i >= 0);
    expect(failed.at(-1)).toBeGreaterThan(rolledBack);
    expect(await dump()).toEqual(before);
    expect(await lockFree(A)).toBe(true);
    expect((await db.select().from(t.syncRun).where(eq(t.syncRun.id, other!.id)))[0]).toMatchObject({ status: 'running', finishedAt: null });
  });

  it('L08 an interrupted record for B is left alone when a run for A starts; one that shares a project is marked', async () => {
    const insert = (projectKeys: string[]) =>
      db.insert(t.syncRun).values({ status: 'running', system: 'work-tracker', mode: 'backfill', source: 'jira', projectKeys }).returning({ id: t.syncRun.id });
    const [[b], [a], [ab], [none]] = [await insert([B]), await insert([A]), await insert([A, B]), await insert([])];
    const jira = fakeJira();
    jira.state.issues = issuesOf(story(1), story(2, B));
    // A run for A and B overlaps a row of A alone, and a row of B alone, as well as one of both.
    const result = await run(jira, { projectKeys: [A, B] });
    expect(result.status).toBe('succeeded');
    const status = async (id: string) => (await db.select().from(t.syncRun).where(eq(t.syncRun.id, id)))[0]!;
    expect(await status(none!.id)).toMatchObject({ status: 'running' });
    for (const row of [a!, ab!, b!]) expect(await status(row.id)).toMatchObject({ status: 'failed', errors: [{ code: 'interrupted' }] });
  });

  it('L09 another connection reads the running record and the old data while a run goes', async () => {
    const first = fakeJira();
    first.state.issues = issuesOf(story(1));
    expect((await run(first)).status).toBe('succeeded');
    const oldKeys = (await db.select().from(t.jiraIssue)).map((r) => r.key);
    const second = fakeJira();
    second.state.issues = issuesOf(story(1), story(2), story(3));
    const seen: { runs: string[]; keys: string[] }[] = [];
    second.state.hooks.before = async (kind) => {
      if (kind !== 'sprint') return;
      // After the first page was written by the run, before it commits.
      seen.push({ runs: (await runs()).map((r) => r.status), keys: (await db.select().from(t.jiraIssue)).map((r) => r.key) });
    };
    expect((await run(second, { mode: 'incremental' })).status).toBe('succeeded');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.runs.sort()).toEqual(['running', 'succeeded']);
    expect(seen[0]!.keys).toEqual(oldKeys);
    expect((await db.select().from(t.jiraIssue)).map((r) => r.key).sort()).toEqual(['DEMO-2001', 'DEMO-2002', 'DEMO-2003']);
  });

  it('L10 the session lock outlives every commit of the data connection: a second run is refused between them', async () => {
    // The purge (13.1) and the backfill steps (12.2) are transactions on the data connection that commit while the run
    // goes on. This holds what they rely on: the project lock is on the lock connection, not on those transactions.
    const { openRunConnections } = await import('../connections');
    const conns = await openRunConnections(pool, 'run');
    try {
      expect(await tryProjectLock(conns.lockDb, A)).toBe(true);
      for (const step of [1, 2]) {
        await conns.dataDb.transaction(async (tx) => {
          await tx.execute(sql`select ${step}::int as step`);
        });
        const jira = fakeJira();
        expect(await run(jira)).toMatchObject({ status: 'refused', project: A });
        expect(jira.client.requestCount).toBe(0);
      }
    } finally {
      await conns.release();
    }
    expect((await run(fakeJira())).status).toBe('succeeded');
  });

  it('L10 with the real purge (13.1): after the purge transaction commits, a second run is refused while the first goes on', async () => {
    const first = fakeJira();
    first.state.issues = issuesOf(story(1), story(2));
    expect((await run(first)).status).toBe('succeeded');
    const jira = fakeJira();
    jira.state.issues = issuesOf(story(1), { ...story(2), fields: { ...story(2).fields, security: { id: '10100', name: 'Restricted' } } });
    const seen: { purged: boolean; second: JiraResult['status']; requests: number }[] = [];
    jira.state.hooks.before = async (kind) => {
      // The second search is the main one: the restricted query and the purge are behind it.
      if (kind !== 'search' || jira.state.requests.length !== 1 || seen.length) return;
      const purged = !(await db.select().from(t.jiraIssue).where(eq(t.jiraIssue.jiraId, 40002))).length;
      const other = fakeJira();
      const second = await run(other);
      seen.push({ purged, second: second.status, requests: other.client.requestCount });
    };
    expect((await run(jira, { mode: 'incremental' })).status).toBe('succeeded');
    expect(seen).toEqual([{ purged: true, second: 'refused', requests: 0 }]);
  });

  it('L11 inside a run: keepalives on both connections, no idle limit on data and one minute on lock, also when the database says 5min', async () => {
    await setDefault("'5min'");
    try {
      const seen: Record<string, string>[] = [];
      const log: string[] = [];
      const spied = spy(log);
      const jira = fakeJira();
      jira.state.issues = issuesOf(story(1));
      jira.state.hooks.before = async (kind) => {
        if (kind !== 'status') return;
        for (const client of spied.clients.slice(-2)) {
          const show = async (name: string) => ((await client.query(`show ${name}`)).rows[0] as Record<string, string>)[name]!;
          seen.push({
            idle: await show('tcp_keepalives_idle'),
            interval: await show('tcp_keepalives_interval'),
            count: await show('tcp_keepalives_count'),
            timeout: await show('idle_in_transaction_session_timeout'),
          });
        }
      };
      expect((await run(jira, { pool: spied.pool })).status).toBe('succeeded');
      expect(seen).toHaveLength(2);
      for (const s of seen) expect([parseInt(s.idle!), parseInt(s.interval!), s.count]).toEqual([30, 10, '3']);
      expect(seen.map((s) => s.timeout)).toEqual(['1min', '0']);
    } finally {
      await setDefault(null);
    }
  });

  it('L11 with idle_session_timeout set on the database, both connections show 0 and a run longer than it keeps its project lock', async () => {
    await setDefault("'2s'", 'idle_session_timeout');
    try {
      const spied = spy([]);
      const jira = fakeJira();
      jira.state.issues = issuesOf(story(1));
      const seen: string[] = [];
      let heldAfter: boolean | undefined;
      jira.state.hooks.before = async (kind) => {
        if (kind !== 'status') return;
        await sleep(4500);
        for (const client of spied.clients.slice(-2)) seen.push(((await client.query('show idle_session_timeout')).rows[0] as Record<string, string>).idle_session_timeout!);
        heldAfter = !(await lockFree(A));
      };
      expect((await run(jira, { pool: spied.pool })).status).toBe('succeeded');
      expect(seen).toEqual(['0', '0']);
      expect(heldAfter).toBe(true);
    } finally {
      await setDefault(null, 'idle_session_timeout');
    }
  }, 60000);

  it('L18 the lock connection is killed during fetching: run 2 gets in, and run 1 neither commits nor writes succeeded over the interrupted record', async () => {
    const log: string[] = [];
    const spied = spy(log);
    const one = fakeJira();
    one.state.issues = issuesOf(story(1));
    const two = fakeJira();
    two.state.issues = issuesOf(story(2));
    let second: JiraResult | undefined;
    one.state.hooks.before = async (kind) => {
      if (kind !== 'status') return;
      const pid = (await spied.clients[0]!.query('select pg_backend_pid() p')).rows[0].p as number;
      await scratch.admin.query('select pg_terminate_backend($1)', [pid]);
      await expect.poll(() => lockFree(A), { timeout: 10000 }).toBe(true);
      second = await run(two);
    };
    const first = await run(one, { pool: spied.pool });
    expect(second?.status).toBe('succeeded');
    // Run 1 knows: it ends failed with a clear message and saved nothing.
    expect(first.status).toBe('failed');
    expect(first.errors.at(-1)?.message).toMatch(/lost its project lock/);
    const [record] = await db.select().from(t.syncRun).where(eq(t.syncRun.id, first.runId));
    expect(record).toMatchObject({ status: 'failed', errors: [{ code: 'interrupted' }] });
    expect((await db.select().from(t.jiraIssue)).map((r) => r.key)).toEqual(['DEMO-2002']);
    expect((await db.select().from(t.syncRun).where(eq(t.syncRun.id, second!.runId)))[0]).toMatchObject({ status: 'succeeded' });
  }, 60000);

  it('L18 for the purge (13.1): the lock connection is killed before the purge commits, so the purge does not commit', async () => {
    const before = fakeJira();
    before.state.issues = issuesOf(story(1), story(2));
    expect((await run(before)).status).toBe('succeeded');
    const log: string[] = [];
    const spied = spy(log);
    const one = fakeJira();
    one.state.issues = issuesOf(story(1), { ...story(2), fields: { ...story(2).fields, security: { id: '10100', name: 'Restricted' } } });
    one.state.hooks.before = async (kind) => {
      // The restricted query: the purge transaction comes right after it.
      if (kind !== 'search' || one.state.requests.length) return;
      const pid = (await spied.clients[0]!.query('select pg_backend_pid() p')).rows[0].p as number;
      await scratch.admin.query('select pg_terminate_backend($1)', [pid]);
      await expect.poll(() => lockFree(A), { timeout: 10000 }).toBe(true);
    };
    const first = await run(one, { pool: spied.pool, mode: 'incremental' });
    expect(first.status).toBe('failed');
    expect(first.errors.at(-1)?.message).toMatch(/lost its project lock/);
    // Nothing committed: the next run that holds the lock purges it.
    expect((await db.select().from(t.jiraIssue).where(eq(t.jiraIssue.jiraId, 40002))).length).toBe(1);
    expect(one.state.requests).toHaveLength(1);
  }, 60000);

  it('L12 SYNC_DB_CONNECTION=transaction-pooler, and =foo: the run refuses to start, naming the variable, with no request and no record', async () => {
    for (const value of ['transaction-pooler', 'foo']) {
      vi.stubEnv('SYNC_DB_CONNECTION', value);
      const jira = fakeJira();
      await expect(run(jira)).rejects.toThrow(/SYNC_DB_CONNECTION.*direct connection or session pooling/);
      expect(jira.client.requestCount).toBe(0);
      expect(await runs()).toHaveLength(0);
    }
    vi.stubEnv('SYNC_DB_CONNECTION', 'session-pooler');
    expect((await run(fakeJira())).status).toBe('succeeded');
  });

  it('L13 an issue moved from A to B while a reconcile of A and an incremental of B run: B keeps it live', async () => {
    const stay = story(1);
    const old = story(10);
    const first = fakeJira();
    first.state.issues = issuesOf(stay, old);
    expect((await run(first)).status).toBe('succeeded');
    // In Jira the issue is now in B. B's run writes it and holds the row until it commits; A's reconcile has already
    // found it stored under A and missing from A's ids.
    const moved = edit(story(10, B), { fields: { updated: LATER } });
    let written: () => void;
    const aWait = new Promise<void>((resolve) => (written = resolve));
    const jiraB = fakeJira({
      before: async (kind) => {
        if (kind !== 'sprint') return;
        written();
        await sleep(1200);
      },
    });
    const jiraA = fakeJira();
    jiraA.state.issues = jiraB.state.issues = issuesOf(stay, moved);
    const ranB = run(jiraB, { projectKeys: [B], mode: 'incremental' });
    await aWait;
    const ranA = run(jiraA, { projectKeys: [A], mode: 'reconcile' });
    const [b, a] = await Promise.all([ranB, ranA]);
    expect(b.status).toBe('succeeded');
    expect(a.status).toBe('succeeded');
    const [row] = await db.select().from(t.jiraIssue).where(eq(t.jiraIssue.jiraId, 40010));
    expect(row).toMatchObject({ projectKey: B, key: 'XYZ-2010', deletedAt: null });
    const [item] = await db.select().from(t.workItem).where(eq(t.workItem.jiraId, 40010));
    expect(item).toMatchObject({ key: 'XYZ-2010', deletedAt: null });
  }, 60000);

  describe('the commit is cut', () => {
    /**
     * The main data transaction's COMMIT (the one after the final status; the purge transaction of 13.1 commits before
     * it): lets it through, then loses the connection (`landed`), or loses it before it is sent.
     */
    const cut = (landed: boolean) => {
      const log: string[] = [];
      let last = '';
      const spied = spy(log, (role, text, go) => {
        if (role !== 'data') return undefined;
        const previous = last;
        last = text;
        if (text.trim().toLowerCase() !== 'commit' || !/^update "sync"."sync_run" set /.test(previous)) return undefined;
        if (landed) return go().then(() => Promise.reject(new Error('connection lost')));
        return Promise.reject(new Error('connection lost'));
      });
      return spied.pool;
    };
    it('L14 a commit that landed leaves the row succeeded, though the connection was lost before it answered', async () => {
      const jira = fakeJira();
      jira.state.issues = issuesOf(story(1));
      const result = await run(jira, { pool: cut(true) });
      expect(result.status).toBe('succeeded');
      const [row] = await db.select().from(t.syncRun);
      expect(row).toMatchObject({ status: 'succeeded', id: result.runId });
      expect(await db.select().from(t.workItem)).not.toHaveLength(0);
    });
    it('L14 a commit that never landed: the lock connection writes failed', async () => {
      const jira = fakeJira();
      jira.state.issues = issuesOf(story(1));
      // The connection error is not Jira's, so it is raised after the record is written, as for any unexpected error.
      await expect(run(jira, { pool: cut(false) })).rejects.toThrow('Failed query: commit');
      const [row] = await db.select().from(t.syncRun);
      expect(row).toMatchObject({ status: 'failed', errors: expect.arrayContaining([{ code: 'DrizzleQueryError', message: 'unexpected error' }]) });
      expect(await db.select().from(t.workItem)).toHaveLength(0);
    });
  });

  it('L17 a call to Jira that outlasts the database default idle limit does not end the data session (scaled; the 10 minute run is below)', async () => {
    await setDefault("'3s'");
    try {
      const jira = fakeJira({ before: async (kind) => void (kind === 'changelog' && (await sleep(8000))) });
      const result = await run(jira);
      expect(result.status).toBe('succeeded');
      expect(jira.client.requestCount).toBeGreaterThan(0);
    } finally {
      await setDefault(null);
    }
  }, 120000);

  it.skipIf(!process.env.DI_LONG_TESTS)('L17 one changelogs call that lasts 11 minutes of real time: the run succeeds', async () => {
    await setDefault("'5min'");
    try {
      // The client gives up on one request after a minute by default: this one is allowed to take as long as the call.
      let slow = true; // the first page of the call only; the call has two pages
      const jira = fakeJira(
        {
          before: async (kind) => {
            if (kind !== 'changelog' || !slow) return;
            slow = false;
            await sleep(11 * 60 * 1000);
          },
        },
        { timeoutMs: 20 * 60 * 1000 },
      );
      expect((await run(jira)).status).toBe('succeeded');
    } finally {
      await setDefault(null);
    }
  }, 20 * 60 * 1000);

  it('the writer lock is taken before any shared table is written, and no request to Jira follows it', async () => {
    const log: string[] = [];
    const spied = spy(log);
    const jira = fakeJira();
    const marks: string[] = [];
    const hook = jira.state.hooks;
    hook.before = (kind) => void log.push('jira: ' + kind);
    jira.state.issues = issuesOf(story(1));
    expect((await run(jira, { pool: spied.pool })).status).toBe('succeeded');
    marks.push(...log);
    // The purge transaction (13.1) takes the writer lock too and commits before the fetch: no request while either holds it.
    const locks = [...marks.keys()].filter((i) => marks[i]!.startsWith('data: select pg_' + 'advisory_xact_lock('));
    expect(locks).toHaveLength(2);
    for (const at of locks) {
      const end = marks.indexOf('data: commit', at);
      expect(end).toBeGreaterThan(at);
      expect(marks.slice(at, end).filter((l) => l.startsWith('jira: '))).toEqual([]);
    }
    // The purge transaction's first statement is its writer lock (6.3): it reads nothing before it.
    const purgeBegin = marks.indexOf('data: begin');
    expect(marks.slice(purgeBegin + 1).find((l) => l.startsWith('data: '))).toMatch(new RegExp('^data: select pg_' + 'advisory_xact_lock\\('));
    const lockAt = locks.at(-1)!;
    expect(marks.slice(lockAt).filter((l) => l.startsWith('jira: '))).toEqual([]);
    const shared = ['"raw"."jira_user"', '"raw"."jira_sprint"', '"sync"."field_map"', '"sync"."status_map"', '"raw"."jira_issue_link"', '"core"."person"'];
    for (const [i, l] of marks.entries())
      if (l.startsWith('data: insert into') && shared.some((table) => l.includes(table))) expect(i, l).toBeGreaterThan(lockAt);
    expect(await writerLockWaiters(db)).toBe(0);
  });

  it('the final status is the last statement of the data connection before COMMIT, and the lock connection keeps off the row meanwhile', async () => {
    const log: string[] = [];
    const spied = spy(log);
    const jira = fakeJira();
    jira.state.issues = issuesOf(story(1));
    jira.state.hooks.before = (kind) => void log.push('jira: ' + kind);
    expect((await run(jira, { pool: spied.pool })).status).toBe('succeeded');
    // The last commit is the main data transaction's; the purge transaction (13.1) commits before it.
    const commit = log.lastIndexOf('data: commit');
    expect(commit).toBeGreaterThan(log.indexOf('data: commit'));
    expect(log[commit - 1]).toMatch(/^data: update "sync"."sync_run" set .*"status" = /);
    const firstRequest = log.findIndex((l) => l.startsWith('jira: '));
    const between = log.slice(firstRequest, commit + 1).filter((l) => l.startsWith('lock: '));
    expect(between).toEqual([]);
  });
});
