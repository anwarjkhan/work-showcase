/**
 * Task 12.2: schedule, budget, stepped backfill and nightly reconcile against Postgres (packet 12-13, section 4).
 * Every test names its case id. A fake Jira and a database of its own: no network.
 */
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JIRA_CONFIG, type JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { tryProjectLock, unlockAll } from '../locks';
import { CsvFolderFeed } from '../portfolio/csv-folder-feed';
import { importExtract } from '../portfolio/import';
import { dueRuns, readScheduleState, scheduleConfig } from '../schedule';
import { emptySyncTables, openScratch, type Scratch } from '../test-db';
import { runTick, type TickDeps } from '../watch';
import { loadedProjects } from './backfill';
import { readLedger, reserve, type RunMeter } from './budget';
import { allFixtureIssues, edit, fixtureIssue, RUN_AT } from './normalise/test-input';
import { dryRunJira, runJiraSync, type JiraResult } from './run';
import { sandboxDirectory } from './sandbox-book';
import { CLOUD_ID, fakeJira } from './test-fake';
import type { JiraIssue } from './types';

const url = process.env.DATABASE_URL;
const A = 'DEMO';
const HOUR = 3_600_000;
const at = (hours: number) => new Date(Date.parse(RUN_AT) + hours * HOUR).toISOString();
const OLD = '2026-11-01T10:00:00.000Z';
const story = (n: number, over: Record<string, unknown> = {}, project = A) =>
  edit(fixtureIssue('DEMO-20'), { id: String(40000 + n), key: project + '-' + (2000 + n), parent: null, noLinks: true, fields: { updated: OLD }, ...over });
const stories = (count: number, over: Record<string, unknown> = {}) => Array.from({ length: count }, (_, i) => story(i + 1, over));
/** Points per issue found, so that a few issues cost a whole step. */
const dear = (search: number): JiraConfig => ({ ...JIRA_CONFIG, requestPoints: { ...JIRA_CONFIG.requestPoints, perItem: { ...JIRA_CONFIG.requestPoints.perItem, search } } });
const base = { cloudId: CLOUD_ID, config: JIRA_CONFIG, projectKeys: [A], boardIds: [42], directory: sandboxDirectory, pointsPerHour: 100_000_000 };
type Fake = ReturnType<typeof fakeJira>;
type Mode = 'backfill' | 'incremental' | 'reconcile';

function jiraWith(issues: JiraIssue[] | undefined, now: () => string = () => RUN_AT): Fake {
  const fake = fakeJira();
  fake.state.issues = issues;
  fake.state.clock = () => Date.parse(now());
  return fake;
}

describe.skipIf(!url)('12.2: schedule, budget, backfill and reconcile', () => {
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
    await db.execute(sql`truncate core.investment_request_link, core.investment_request cascade`);
  });

  const run = (jira: Fake, mode: Mode = 'backfill', over: Partial<Parameters<typeof runJiraSync>[0]> = {}): Promise<JiraResult> =>
    runJiraSync({ ...base, pool, client: jira.client, mode, now: RUN_AT, ...over });
  const records = () => db.select().from(t.syncRun).orderBy(asc(t.syncRun.startedAt));
  const ledger = () => db.select().from(t.budgetUse).orderBy(asc(t.budgetUse.reservedAt));
  const position = async (key = A) => (await db.select().from(t.backfillPosition).where(eq(t.backfillPosition.projectKey, key)))[0];
  const liveWork = () => db.select().from(t.workItem).where(isNull(t.workItem.deletedAt));
  const rawLive = () => db.select().from(t.jiraIssue).where(isNull(t.jiraIssue.deletedAt));
  /** Points already spent in the hour before `now`. */
  const spent = (points: number, mode: string, now: string) =>
    db.insert(t.budgetUse).values({ mode, reservedAt: now, pointsReserved: points, pointsUsed: points, releasedAt: now });
  const lockFree = async (key: string) => {
    const probe = drizzle(scratch.probe);
    const ok = await tryProjectLock(probe, key);
    await unlockAll(probe);
    return ok;
  };
  const tickDeps = (jira: Fake, now: () => string, over: Partial<TickDeps> = {}): TickDeps => ({
    ...base,
    db,
    pool,
    client: jira.client,
    timeZone: 'Europe/London',
    now: () => new Date(now()),
    log: () => {},
    ...over,
  });
  const reconciledTonight = (now: string, projects = [A]) =>
    db.insert(t.syncRun).values({ status: 'succeeded', system: 'work-tracker', source: 'jira', mode: 'reconcile', projectKeys: projects, startedAt: now, finishedAt: now });

  // ---- The ledger ----

  it('B09 a reservation that never closed counts in full until it is an hour old', async () => {
    await db.insert(t.budgetUse).values({ mode: 'incremental', reservedAt: RUN_AT, pointsReserved: 500 });
    const sum = async (minutes: number) => (await readLedger(db, new Date(Date.parse(RUN_AT) + minutes * 60000))).reduce((n, r) => n + r.points, 0);
    expect([await sum(59), await sum(61)]).toEqual([500, 0]);
  });

  it('B10 two runs that reserve the last points together: one gets them, 20 times over', async () => {
    const [x, y] = [await pool.connect(), await pool.connect()];
    try {
      for (let i = 0; i < 20; i++) {
        await db.execute(sql`truncate sync.budget_use`);
        await spent(8500, 'incremental', RUN_AT);
        const ask = (client: pg.PoolClient) =>
          reserve(drizzle(client, { schema: t }), { runId: null, mode: 'incremental', now: new Date(RUN_AT), pointsPerHour: 10010, points: JIRA_CONFIG.requestPoints });
        const granted = (await Promise.all([ask(x), ask(y)])).map((r) => r.granted).sort((a, b) => a - b);
        expect(granted).toEqual([0, 1001]);
      }
    } finally {
      x.release();
      y.release();
    }
  });

  it('B19 background use at 70% of P: a reconcile reservation is refused and an incremental one is granted', async () => {
    await spent(7007, 'reconcile', RUN_AT);
    const ask = (mode: 'reconcile' | 'incremental') =>
      reserve(db, { runId: null, mode, now: new Date(RUN_AT), pointsPerHour: 10010, points: JIRA_CONFIG.requestPoints });
    expect((await ask('reconcile')).granted).toBe(0);
    expect((await ask('incremental')).granted).toBe(1001);
  });

  it('B29 the first reservation refused: no request, the run failed with budget, locks free', async () => {
    await spent(10000, 'incremental', RUN_AT);
    const jira = jiraWith(stories(1));
    const result = await run(jira, 'incremental', { pointsPerHour: 10010 });
    expect(result).toMatchObject({ status: 'failed', errors: [{ code: 'budget', message: 'Jira, over the hourly limit.' }] });
    expect(jira.client.requestCount).toBe(0);
    expect((await records())[0]).toMatchObject({ status: 'failed' });
    expect(await lockFree(A)).toBe(true);
  });

  it('B28 an incremental whose grant runs out four times: four reservations for one run, all closed', async () => {
    const jira = jiraWith(stories(40));
    jira.state.pageSize = 10;
    const result = await run(jira, 'incremental', { config: dear(10), pointsPerHour: 10500 });
    expect(result.status).toBe('succeeded');
    const rows = await ledger();
    expect(rows.map((r) => r.runId)).toEqual(Array(4).fill(result.runId));
    expect(rows.every((r) => r.pointsUsed !== null && r.releasedAt !== null)).toBe(true);
  });

  it('a budget stop in an incremental rolls the data back', async () => {
    await spent(8800, 'incremental', RUN_AT);
    const jira = jiraWith(stories(40));
    jira.state.pageSize = 10;
    const result = await run(jira, 'incremental', { config: dear(10), pointsPerHour: 10010 });
    expect(result).toMatchObject({ status: 'failed', errors: [{ code: 'budget' }] });
    expect(await rawLive()).toHaveLength(0);
    expect(await liveWork()).toHaveLength(0);
  });

  // ---- The stepped backfill ----

  it('B26 3,000 issues of one updated minute, grants for 1,000 each: three issue steps move the position, and core is written once', async () => {
    let now = RUN_AT;
    const jira = jiraWith(stories(3000), () => now);
    jira.state.pageSize = 100;
    const seen: number[] = [];
    jira.state.hooks.before = async (kind) => {
      if (kind !== 'search') return;
      // What is committed when a search goes out: nothing yet counts as 0.
      const row = await position();
      const after = row?.afterIssueId ?? 0;
      if ((!row || row.phase === 'issues') && !seen.includes(after)) seen.push(after);
    };
    const first = await run(jira, 'backfill', { pointsPerHour: 4440, now: () => now });
    expect(first).toMatchObject({ status: 'failed', errors: [{ code: 'budget' }] });
    expect(seen).toEqual([0, 41000, 42000]);
    expect(await position()).toMatchObject({ phase: 'catch-up', completedAt: null });
    expect(await rawLive()).toHaveLength(3000);
    expect(await liveWork()).toHaveLength(0);
    now = at(2);
    const second = await run(jira, 'backfill', { pointsPerHour: 4440, now: () => now });
    expect(second.status).toBe('succeeded');
    expect(await liveWork()).toHaveLength(3000);
    expect((await position())!.completedAt).not.toBeNull();
  }, 180000);

  it('B12 B13 three grants in two runs: nothing partial is visible, core is written once in the last, and an issue edited between steps is newer there', async () => {
    let now = RUN_AT;
    const issues = stories(2500);
    const jira = jiraWith(issues, () => now);
    jira.state.pageSize = 100;
    await spent(1000, 'backfill', RUN_AT);
    const first = await run(jira, 'backfill', { pointsPerHour: 4440, now: () => now });
    expect(first).toMatchObject({ status: 'failed', errors: [{ code: 'budget' }] });
    expect((await ledger()).filter((r) => r.runId === first.runId)).toHaveLength(2);
    expect(await position()).toMatchObject({ phase: 'issues', afterIssueId: 42000, firstRunId: first.runId });
    expect(await liveWork()).toHaveLength(0);
    expect(await db.select().from(t.syncCursor)).toHaveLength(0);
    jira.state.issues = [edit(issues[0]!, { fields: { updated: at(1), summary: 'Edited between steps' } }), ...issues.slice(1)];
    now = at(2);
    const second = await run(jira, 'backfill', { pointsPerHour: 4440, now: () => now });
    expect(second.status).toBe('succeeded');
    expect((await ledger()).filter((r) => r.runId === second.runId)).toHaveLength(1);
    expect((await records()).map((r) => r.status)).toEqual(['failed', 'succeeded']);
    expect(await liveWork()).toHaveLength(2500);
    expect((await liveWork()).find((w) => w.jiraId === 40001)!.summary).toBe('Edited between steps');
    // The first run stays the first, and the cursor is the start of the run in which the catch-up began.
    expect(await position()).toMatchObject({ firstRunId: first.runId, afterIssueId: 0 });
    expect(new Date((await db.select().from(t.syncCursor))[0]!.lastUpdated).toISOString()).toBe(at(2));
  }, 180000);

  it('L10 after the purge and the first backfill step commit, a second run is refused', async () => {
    const jira = jiraWith(stories(1500));
    jira.state.pageSize = 100;
    const seen: { committed: number; second: string }[] = [];
    jira.state.hooks.before = async (kind) => {
      if (kind !== 'search' || seen.length) return;
      const row = await position();
      if (!row || row.afterIssueId === 0) return;
      seen.push({ committed: row.afterIssueId, second: (await run(jiraWith(stories(1)))).status });
    };
    expect((await run(jira, 'backfill', { pointsPerHour: 10010 * 1, config: dear(3) })).status).toBe('succeeded');
    expect(seen).toEqual([{ committed: expect.any(Number), second: 'refused' }]);
  }, 120000);

  it('a backfill step does not commit once the lock connection is lost', async () => {
    const jira = jiraWith(stories(3));
    let killed = false;
    jira.state.hooks.before = async (kind) => {
      // The second search: the restricted query and the purge are behind it, and the first issue step is open.
      if (kind !== 'search' || jira.state.requests.length !== 1 || killed) return;
      killed = true;
      await scratch.admin.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and application_name like 'di-sync:%' and state = 'idle'", [scratch.name]);
      await expect.poll(() => lockFree(A), { timeout: 10000 }).toBe(true);
    };
    const result = await run(jira);
    expect(result.status).toBe('failed');
    expect(result.errors.at(-1)?.message).toMatch(/lost its project lock/);
    expect(await rawLive()).toHaveLength(0);
    expect(await position()).toBeUndefined();
  });

  it.each(['issue-id', 'key-number'] as const)(
    'B37 an issue moved into the project during a stepped backfill (low id, high key) is in core at the end, position by %s',
    async (choice) => {
      const issues = stories(1500);
      const jira = jiraWith(issues);
      jira.state.pageSize = 100;
      const moved = edit(story(0), { id: '30000', key: 'DEMO-9999', fields: { updated: at(0.01) } });
      jira.state.hooks.before = async (kind) => {
        // After the first pages are written, an issue arrives whose id the run has already passed.
        if (kind === 'search' && jira.state.requests.length === 5) jira.state.issues = [...issues, moved];
      };
      const result = await run(jira, 'backfill', { pointsPerHour: 4440, config: { ...JIRA_CONFIG, backfillPosition: choice } });
      expect(result.status).toBe('succeeded');
      expect((await ledger()).length).toBeGreaterThanOrEqual(2);
      expect((await liveWork()).some((w) => w.jiraId === 30000)).toBe(true);
    },
    180000,
  );

  it('B21 an unfinished backfill refuses a manual incremental and a reconcile, with the message and no record', async () => {
    await db.insert(t.backfillPosition).values({ projectKey: A, firstRunId: '00000000-0000-0000-0000-00000000000a', startedAt: RUN_AT, phase: 'issues' });
    for (const mode of ['incremental', 'reconcile'] as const) {
      const jira = jiraWith(stories(1));
      expect(await run(jira, mode)).toMatchObject({
        status: 'refused',
        reason: 'backfill-unfinished',
        message: 'A backfill of DEMO is not finished. Run --mode backfill to resume it.',
      });
      expect(jira.client.requestCount).toBe(0);
    }
    expect(await records()).toHaveLength(0);
    expect(await lockFree(A)).toBe(true);
  });

  it('B36 a catch-up whose core step pauses waits for a person, and only a confirmation finishes it', async () => {
    let now = RUN_AT;
    const book = allFixtureIssues();
    const jira = jiraWith(book, () => now);
    expect((await run(jira)).status).toBe('succeeded');
    now = at(1);
    jira.state.issues = book.map((i) => {
      if (i.fields.issuetype.name !== 'Tech Deliverable') return i;
      const copy = edit(i, { fields: { updated: at(0.5) } });
      copy.fields.issuetype = { ...copy.fields.issuetype, name: 'Epic' };
      return copy;
    });
    const paused = await run(jira, 'backfill', { catchUpFrom: new Date(RUN_AT), now: () => now });
    expect(paused.status).toBe('paused');
    expect(paused.findings.some((f) => f.code === 'retirements')).toBe(true);
    expect(await position()).toMatchObject({ phase: 'core', pausedRunId: paused.runId, completedAt: null });
    expect(await db.select().from(t.deliverable).where(isNull(t.deliverable.deletedAt))).toHaveLength(3);

    for (let tick = 0; tick < 3; tick++) expect(await runTick(tickDeps(jira, () => at(2 + tick / 60)))).toEqual([]);
    expect(await records()).toHaveLength(2);
    expect(await run(jiraWith(book), 'incremental')).toMatchObject({
      status: 'refused',
      message: `A backfill of DEMO is waiting for a person: run --mode backfill --confirm-deletions ${paused.runId}.`,
    });

    // Another run's id: its list does not match, so it pauses again for the new run.
    const [other] = await db
      .insert(t.syncRun)
      .values({ status: 'paused', system: 'work-tracker', source: 'jira', mode: 'backfill', projectKeys: [A], startedAt: at(-5), finishedAt: at(-5) })
      .returning({ id: t.syncRun.id });
    const again = await run(jira, 'backfill', { confirmDeletions: other!.id, now: () => now });
    expect(again.status).toBe('paused');
    expect(again.findings.some((f) => f.code === 'confirmation-differs')).toBe(true);
    expect((await position())!.pausedRunId).toBe(again.runId);

    jira.state.requests.length = 0;
    const done = await run(jira, 'backfill', { confirmDeletions: again.runId, now: () => now });
    expect(done.status).toBe('succeeded');
    // From the saved rows: the only search is the restricted query.
    expect(jira.state.requests.map((r) => r.jql.includes('level is not EMPTY'))).toEqual([true]);
    expect(await position()).toMatchObject({ pausedRunId: null });
    expect((await position())!.completedAt).not.toBeNull();
    expect(await db.select().from(t.deliverable).where(isNull(t.deliverable.deletedAt))).toHaveLength(0);

    // S1: the same confirmation again, after it went through: refused before any request, and nothing restarts.
    const finished = (await position())!;
    const sent = jira.client.requestCount;
    const repeated = await run(jira, 'backfill', { confirmDeletions: again.runId, now: () => at(3) });
    expect(repeated).toMatchObject({ status: 'refused', reason: 'confirmation-unknown', project: A });
    expect(repeated.message).toContain('Nothing was run.');
    expect(jira.client.requestCount).toBe(sent);
    expect(await position()).toEqual(finished);
    expect(await records()).toHaveLength(5);
  }, 60000);

  it('B36 S1 a confirmation that is no paused backfill of the project is refused before any request, and restarts nothing', async () => {
    const jira = jiraWith(stories(2));
    expect((await run(jira)).status).toBe('succeeded');
    const loaded = (await position())!;
    const unknown = '00000000-0000-0000-0000-0000000000ff';
    // On a loaded project: no Jira request, no record, the position as it was.
    const sent = jira.client.requestCount;
    for (const id of [unknown, 'not-a-run-id'])
      expect(await run(jira, 'backfill', { confirmDeletions: id, now: at(1) })).toMatchObject({ status: 'refused', reason: 'confirmation-unknown' });
    expect(jira.client.requestCount).toBe(sent);
    expect(await position()).toEqual(loaded);
    expect(await records()).toHaveLength(1);
    // On a project whose core step waits for a person: an id that is no paused backfill run is refused too.
    await db.update(t.backfillPosition).set({ completedAt: null, pausedRunId: (await records())[0]!.id });
    expect(await run(jira, 'backfill', { confirmDeletions: unknown, now: at(1) })).toMatchObject({ status: 'refused', reason: 'confirmation-unknown' });
    expect(jira.client.requestCount).toBe(sent);
  }, 60000);

  it('B12 S2 a history batch that needs more than one grant is read over several reservations and the backfill completes', async () => {
    const jira = jiraWith(
      stories(5).map((s) => {
        s.fields.issuetype = { ...s.fields.issuetype, name: 'Tech Deliverable' };
        return s;
      }),
    );
    // Each batch is answered over four pages of 600 issue entries, as a bulkfetch of long histories may be: 2,404 points,
    // where a backfill grant at this limit is 2,503 and the step has spent some of it already.
    const meter = jira.client.meter as RunMeter;
    let pages = 0;
    jira.client.changelogs = async (ids: string[]) => {
      for (let page = 0; page < 4; page++) {
        await meter.beforeRequest('changelogs', 1);
        meter.afterResponse('changelogs', new Headers());
        meter.items('changelogs', 600);
        pages += 1;
      }
      return new Map(ids.map((id) => [id, []]));
    };
    const done = await run(jira, 'backfill', { pointsPerHour: 10010 });
    expect(done.status).toBe('succeeded');
    expect(pages).toBe(4);
    expect(await position()).toMatchObject({ phase: 'core', completedAt: expect.any(String) });
    const rows = await ledger();
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.every((r) => r.releasedAt && r.pointsUsed !== null)).toBe(true);
  }, 60000);

  it('S01 a catch-up that spans runs: the finished backfill\'s cursor is the start of the run in which the catch-up began', async () => {
    let now = RUN_AT;
    const jira = jiraWith(stories(3), () => now);
    let searches = 0;
    // Jira says no room on the issues page (the second search, after the restricted query), so the run stops right
    // after its issues phase has committed the move to `catch-up`.
    jira.state.hooks.before = (kind) => {
      if (kind === 'search' && ++searches === 2) jira.state.headers = { 'x-ratelimit-remaining': '0' };
    };
    const first = await run(jira, 'backfill', { now: () => now });
    expect(first).toMatchObject({ status: 'failed', errors: [{ code: 'jira-limit' }] });
    const stopped = (await position())!;
    expect(stopped).toMatchObject({ phase: 'catch-up', completedAt: null });
    expect(Date.parse(stopped.catchUpStartedAt!)).toBe(Date.parse(RUN_AT));
    jira.state.hooks.before = undefined;
    jira.state.headers = undefined;
    now = at(2);
    expect((await run(jira, 'backfill', { now: () => now })).status).toBe('succeeded');
    const [cursor] = await db.select().from(t.syncCursor).where(eq(t.syncCursor.projectKey, A));
    expect(new Date(cursor!.lastUpdated).toISOString()).toBe(RUN_AT);
  }, 60000);

  it('S02 a catch-up page that Jira answers too late fails the run, as for an incremental search', async () => {
    let now = RUN_AT;
    const jira = jiraWith(stories(3), () => now);
    let searches = 0;
    // The third search is the catch-up's first page (after the restricted query and the issues); the clock passes the
    // minute the query asked for before it is answered.
    jira.state.hooks.before = (kind) => {
      if (kind === 'search' && ++searches === 3) now = new Date(Date.parse(RUN_AT) + 3 * 60000).toISOString();
    };
    const late = await run(jira, 'backfill', { now: () => now });
    expect(late.status).toBe('failed');
    expect(late.errors.at(-1)!.message).toContain('Jira answered the search too late');
    expect(await position()).toMatchObject({ phase: 'catch-up', completedAt: null });
  }, 60000);

  // ---- Catch-up after budget stops ----

  it('B27 B38 a bulk edit too big for an incremental: two budget stops, then a catch-up over steps, then ordinary incrementals', async () => {
    let now = RUN_AT;
    const config = dear(10);
    const issues = stories(200);
    const jira = jiraWith(issues, () => now);
    jira.state.pageSize = 10;
    expect((await run(jira, 'backfill', { config })).status).toBe('succeeded');
    await db.execute(sql`truncate sync.budget_use`);
    const loaded = (await position())!;
    jira.state.issues = issues.map((i) => edit(i, { fields: { updated: at(1), summary: 'Bulk edited' } }));
    const edited = async () => (await liveWork()).filter((w) => w.summary === 'Bulk edited').length;
    for (const hours of [2, 4]) {
      now = at(hours);
      await reconciledTonight(now);
      await spent(8600, 'incremental', now);
      const stopped = await run(jira, 'incremental', { config, pointsPerHour: 10010, now: () => now });
      expect(stopped).toMatchObject({ status: 'failed', errors: [{ code: 'budget' }] });
    }
    expect(await edited()).toBe(0);

    now = at(6);
    await reconciledTonight(now);
    const state = await readScheduleState(db, [A], { now: new Date(now), pointsPerHour: 10010, config, timeZone: 'Europe/London' });
    expect(state.projects[0]!.budgetStopsInARow).toBe(2);
    const before = (await ledger()).length;
    const planned = await runTick(tickDeps(jira, () => now, { config, pointsPerHour: 10010 }));
    expect(planned).toMatchObject([{ project: A, mode: 'backfill', catchUpFrom: new Date(Date.parse(RUN_AT) - 5 * 60000) }]);
    expect((await ledger()).length - before).toBeGreaterThanOrEqual(2);
    expect(await edited()).toBe(200);
    const done = (await position())!;
    expect(done.completedAt).not.toBeNull();
    // B38: the completed row was rewritten in place and completed again.
    expect(done.firstRunId).not.toBe(loaded.firstRunId);

    now = at(7);
    await reconciledTonight(now);
    const after = await readScheduleState(db, [A], { now: new Date(now), pointsPerHour: 10010, config, timeZone: 'Europe/London' });
    expect(after.projects[0]!.budgetStopsInARow).toBe(0);
    expect(dueRuns(new Date(now), after, scheduleConfig(config, 'Europe/London')).runs).toMatchObject([{ mode: 'incremental' }]);
  }, 180000);

  it('M1 a stop by the Jira rate-limit header backs off with no request, waits for its reset, and never becomes a catch-up', async () => {
    let now = RUN_AT;
    const jira = jiraWith(stories(2), () => now);
    expect((await run(jira)).status).toBe('succeeded');
    await reconciledTonight(at(0.1));
    const minute = (m: number) => new Date(Date.parse(RUN_AT) + m * 60000).toISOString();
    /** One tick at minute `m`: what it planned and how many requests went to Jira. */
    const tick = async (m: number) => {
      now = minute(m);
      const sent = jira.client.requestCount;
      const planned = await runTick(tickDeps(jira, () => now));
      return { planned: planned.map((r) => r.mode + (r.catchUpFrom ? ' (catch-up)' : '')), sent: jira.client.requestCount - sent };
    };
    const noRun = { planned: [], sent: 0 };

    // Jira says nothing is left, and gives no reset time: the retry steps of 1, 2 and 4 minutes, for the site.
    jira.state.headers = { 'x-ratelimit-remaining': '0' };
    expect(await tick(11)).toMatchObject({ planned: ['incremental'], sent: expect.any(Number) });
    const [stop] = (await records()).slice(-1);
    expect(stop).toMatchObject({ status: 'failed', errors: [{ code: 'jira-limit', message: 'Jira says its hourly limit is used up.' }] });
    expect(await tick(11.5)).toEqual(noRun);
    expect((await tick(12)).planned).toEqual(['incremental']);
    expect(await tick(13)).toEqual(noRun);
    expect(await tick(13.9)).toEqual(noRun);
    // Two (here three) such stops are not budget stops: an ordinary incremental is planned, never a catch-up.
    const third = new Date(Date.parse(minute(14)) + 30 * 60000);
    jira.state.headers = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': third.toISOString() };
    expect((await tick(14)).planned).toEqual(['incremental']);
    const state = await readScheduleState(db, [A], { now: new Date(minute(14)), pointsPerHour: 100_000_000, config: JIRA_CONFIG, timeZone: 'Europe/London' });
    expect(state.projects[0]).toMatchObject({ budgetStopsInARow: 0, failuresInARow: 0, jiraLimit: { inARow: 3, resetAt: third } });

    // With a reset time: nothing until it, although the retry steps would have allowed a run long before.
    for (const m of [20, 30, 43.9]) expect(await tick(m)).toEqual(noRun);
    jira.state.headers = undefined;
    expect((await tick(44)).planned).toEqual(['incremental']);
    expect((await records()).at(-1)!.status).toBe('succeeded');
    expect((await records()).map((r) => [r.mode, r.status, r.status === 'failed' ? (r.errors as { code: string }[]).at(-1)?.code : null])).toEqual([
      ['backfill', 'succeeded', null],
      ['reconcile', 'succeeded', null],
      ['incremental', 'failed', 'jira-limit'],
      ['incremental', 'failed', 'jira-limit'],
      ['incremental', 'failed', 'jira-limit'],
      ['incremental', 'succeeded', null],
    ]);
  }, 120000);

  // ---- Ticks ----

  it('B17 L15 a refused run is planned again at the next tick, with no backoff and no record', async () => {
    const jira = jiraWith(stories(2));
    expect((await run(jira)).status).toBe('succeeded');
    await reconciledTonight(at(1));
    const holder = await pool.connect();
    try {
      expect(await tryProjectLock(drizzle(holder), A)).toBe(true);
      const lines: string[] = [];
      for (const minute of [0, 1])
        expect(await runTick(tickDeps(jira, () => at(1 + minute / 60), { log: (l) => lines.push(l) }))).toMatchObject([{ mode: 'incremental' }]);
      expect(lines.map((l) => l.split(' ')[3])).toEqual(['refused', 'refused']);
    } finally {
      holder.release(true);
    }
    expect((await records()).map((r) => r.mode)).toEqual(['backfill', 'reconcile']);
  });

  it('a log line holds counts and error codes, and never a title or a message from Jira', async () => {
    const jira = jiraWith([story(1, { fields: { summary: 'SECRET-TITLE', updated: OLD } })]);
    const lines: string[] = [];
    await runTick(tickDeps(jira, () => RUN_AT, { log: (l) => lines.push(l) }));
    jira.client.sprints = async () => {
      throw new Error('SECRET-TITLE');
    };
    await runTick(tickDeps(jira, () => at(1), { log: (l) => lines.push(l) }));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('\n')).not.toContain('SECRET-TITLE');
    expect(lines[0]).toMatch(/^2026-11-20T12:00:00\.000Z DEMO backfill succeeded counts=\{.*\} errors=\{.*\}$/);
  });

  it('B18 a paused reconcile and every later tick: no confirmation is ever passed, and the next night pauses again', async () => {
    let now = RUN_AT;
    const book = allFixtureIssues();
    const jira = jiraWith(book, () => now);
    expect((await run(jira)).status).toBe('succeeded');
    jira.state.issues = book.filter((i) => i.fields.issuetype.name !== 'Tech Deliverable');
    const passed: unknown[] = [];
    const deps = tickDeps(jira, () => now, {
      run: (options) => {
        passed.push(options.confirmDeletions);
        return runJiraSync(options);
      },
    });
    for (now of [at(1), at(1.02), at(1.04), at(24), at(24.02)]) await runTick(deps);
    const reconciles = (await records()).filter((r) => r.mode === 'reconcile');
    expect(reconciles.map((r) => r.status)).toEqual(['paused', 'paused']);
    expect(passed.length).toBeGreaterThan(2);
    expect(passed.every((v) => v === undefined)).toBe(true);
  }, 60000);

  it('B32 ten projects with one board each in one tick: one field list, one status list, one restricted query, and each run reads its own board', async () => {
    const keys = Array.from({ length: 10 }, (_, i) => 'P' + String.fromCharCode(65 + i));
    const jira = jiraWith(keys.map((key, i) => story(i + 1, {}, key)));
    const kinds: string[] = [];
    jira.state.hooks.before = (kind) => void kinds.push(kind);
    const boardIds = keys.map((_, i) => 100 + i);
    await runTick(tickDeps(jira, () => RUN_AT, { projectKeys: keys, boardIds, boardProjects: new Map(keys.map((key, i) => [100 + i, [key]])) }));
    expect((await records()).map((r) => r.status)).toEqual(Array(10).fill('succeeded'));
    expect(kinds.filter((k) => k === 'field')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'status')).toHaveLength(1);
    expect(jira.state.requests.filter((r) => r.jql.includes('level is not EMPTY'))).toHaveLength(1);
    expect(jira.state.sprintBoards).toEqual(boardIds);
  }, 120000);

  it('B33 with JIRA_BOARD_PROJECTS unset every run reads every board', async () => {
    const jira = jiraWith(stories(1));
    await run(jira, 'backfill', { boardIds: [42, 43] });
    expect(jira.state.sprintBoards).toEqual([42, 43]);
  });

  // ---- Reconcile ----

  it('B14 B15 a deliverable deleted in Jira and then back without a new updated: gone, then live again with its records at the next reconcile', async () => {
    const book = allFixtureIssues();
    const jira = jiraWith(book);
    expect((await run(jira)).status).toBe('succeeded');
    await importExtract(db, new CsvFolderFeed(fileURLToPath(new URL('../portfolio/fixtures/pts-20261126-1730', import.meta.url))), { now: '2026-12-01T00:00:00Z' });
    const liveOf = async () => ({
      deliverable: (await db.select().from(t.deliverable).where(and(eq(t.deliverable.jiraId, 20003), isNull(t.deliverable.deletedAt))))[0],
      outcomes: (await db.select().from(t.outcome).where(isNull(t.outcome.deletedAt))).length,
      evidence: (await db.select().from(t.evidence).where(isNull(t.evidence.deletedAt))).length,
      history: (await db.select().from(t.pdlcMove)).length,
    });
    const before = await liveOf();
    expect(before.deliverable).toMatchObject({ investmentRequestId: 'pts-IR-1042' });
    jira.state.issues = book.filter((i) => i.key !== 'DEMO-3');
    const paused = await run(jira, 'reconcile');
    const gone = paused.status === 'paused' ? await run(jira, 'reconcile', { confirmDeletions: paused.runId }) : paused;
    expect(gone.status).toBe('succeeded');
    expect((await db.select().from(t.jiraIssue).where(eq(t.jiraIssue.jiraId, 20003)))[0]!.deletedAt).not.toBeNull();
    expect((await liveOf()).deliverable).toBeUndefined();
    jira.state.issues = book;
    expect((await run(jira, 'reconcile')).status).toBe('succeeded');
    const back = await liveOf();
    expect([back.outcomes, back.evidence, back.history]).toEqual([before.outcomes, before.evidence, before.history]);
    expect(back.deliverable).toMatchObject({ investmentRequestId: 'pts-IR-1042' });
  }, 60000);

  it('B16 an id list cut short is an error, and nothing is marked deleted', async () => {
    const jira = jiraWith(stories(3));
    await run(jira);
    jira.state.cutShort = true;
    const result = await run(jira, 'reconcile');
    expect(result.status).toBe('failed');
    expect(result.errors.at(-1)?.message).toMatch(/incomplete/);
    expect(await rawLive()).toHaveLength(3);
  });

  it('a deadlock (SQLSTATE 40P01) is a failed run that is tried again, not an unexpected error', async () => {
    const jira = jiraWith(stories(1));
    await db.execute(sql`create function raw.deadlock() returns trigger language plpgsql as $$ begin raise exception 'x' using errcode = '40P01'; end $$`);
    await db.execute(sql`create trigger deadlock before insert on raw.jira_issue for each row execute function raw.deadlock()`);
    try {
      const result = await run(jira, 'incremental');
      expect(result).toMatchObject({ status: 'failed', errors: [{ code: 'deadlock' }] });
      const state = await readScheduleState(db, [A], { now: new Date(at(1 / 60)), pointsPerHour: 100_000_000, config: JIRA_CONFIG, timeZone: 'Europe/London' });
      expect(state.projects[0]).toMatchObject({ failuresInARow: 1, lastSyncFailureAt: new Date(RUN_AT) });
    } finally {
      await db.execute(sql`drop trigger deadlock on raw.jira_issue`);
      await db.execute(sql`drop function raw.deadlock()`);
    }
  });

  it('B25 a dry run without a database stops after one step of a quarter of the hour, and records nothing', async () => {
    const jira = jiraWith(stories(30));
    const result = await dryRunJira({ ...base, client: jira.client, config: dear(30), pointsPerHour: 10010, now: RUN_AT });
    expect(result).toMatchObject({ status: 'failed', errors: [{ code: 'budget' }] });
    // The field list and the statuses fit; a search that could cost 3,001 does not fit 2,503.
    expect(jira.client.requestCount).toBe(2);
    expect(await ledger()).toHaveLength(0);
  });

  it('a dry run with a database records its points as dry-run', async () => {
    const jira = jiraWith(stories(2));
    const result = await dryRunJira({ ...base, client: jira.client, now: RUN_AT, pool });
    expect(result.status).toBe('succeeded');
    expect(await ledger()).toMatchObject([{ mode: 'dry-run', runId: result.runId }]);
    expect((await ledger())[0]!.pointsUsed).toBeGreaterThan(0);
  });

  // ---- The commands, as processes. A fake fetch replaces the network before the script loads. ----

  const app = fileURLToPath(new URL('../../../', import.meta.url));
  const preload = `import {readFileSync} from 'node:fs';
 globalThis.fetch=async (input,init)=>{
 const path=new URL(input).pathname;
 const body=JSON.parse(init.body??'{}');
 const fixture=name=>JSON.parse(readFileSync('lib/sync/jira/fixtures/'+name+'.json','utf8'));
 if(path.endsWith('/bulkfetch'))return Response.json(fixture('changelogs').pages[body.nextPageToken?1:0]);
 if(path.endsWith('/bulk'))return Response.json(fixture('users').response);
 if(path.endsWith('/jql')){ if(String(body.jql).includes('level is not EMPTY'))return Response.json({issues:[],isLast:true});
   return Response.json(fixture(body.nextPageToken?'search-page-2':'search-page-1'));}
 return Response.json(fixture({field:'fields',status:'statuses',sprint:'sprints'}[path.split('/').at(-1)]));
 };`;
  const settings = () => ({
    JIRA_CLOUD_ID: CLOUD_ID,
    JIRA_PROJECT_KEYS: 'DEMO',
    JIRA_BOARD_IDS: '42',
    JIRA_BOARD_PROJECTS: '',
    JIRA_AUTH: 'api-token',
    JIRA_API_TOKEN: 'example-only',
    JIRA_EMAIL: 'test@example.com',
    JIRA_POINTS_PER_HOUR: '100000000',
    JIRA_SITE_KIND: '',
    SYNC_TIME_ZONE: 'Europe/London',
    SYNC_DB_CONNECTION: '',
    DATABASE_URL: scratch.url,
  });
  const command = (script: string, args: string[], over: Record<string, string> = {}) =>
    spawnSync(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'), script, ...args], {
      cwd: app,
      encoding: 'utf8',
      env: { ...process.env, ...settings(), ...over },
      timeout: 120000,
    });

  it('B11 every command that calls Jira refuses without JIRA_POINTS_PER_HOUR, naming it', () => {
    for (const [script, args] of [
      ['scripts/jira-sync.mjs', ['--mode', 'incremental']],
      ['scripts/jira-sync.mjs', ['--dry-run']],
      ['scripts/sync-schedule.mjs', []],
      ['scripts/sync-schedule.mjs', ['--once']],
    ] as const) {
      const done = command(script, [...args], { JIRA_POINTS_PER_HOUR: '' });
      expect([done.status, done.stderr]).toEqual([1, expect.stringContaining('JIRA_POINTS_PER_HOUR is missing')]);
    }
  }, 120000);

  it('B24 sync:watch and sync:due refuse without a usable SYNC_TIME_ZONE', () => {
    for (const args of [[], ['--once']])
      for (const zone of ['', 'Mars/Base']) {
        const done = command('scripts/sync-schedule.mjs', args, { SYNC_TIME_ZONE: zone });
        expect([done.status, done.stderr]).toEqual([1, expect.stringContaining('SYNC_TIME_ZONE')]);
      }
  }, 120000);

  it('B25 sync:jira:dry without DATABASE_URL says its use of Jira is not recorded', () => {
    const done = command('scripts/jira-sync.mjs', ['--dry-run'], { DATABASE_URL: '' });
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout).toContain("This dry run's use of Jira is not recorded.");
  }, 60000);

  it('B33 sync:due prints the board warning once, and runs', async () => {
    const done = command('scripts/sync-schedule.mjs', ['--once']);
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout.split('JIRA_BOARD_PROJECTS is not set')).toHaveLength(2);
    expect((await records()).map((r) => [r.mode, r.status])).toEqual([['backfill', 'succeeded']]);
  }, 120000);

  it('B35 --mode backfill on a loaded project refuses with the warning without --yes, and runs with it', async () => {
    expect(command('scripts/jira-sync.mjs', ['--mode', 'backfill']).status).toBe(0);
    expect(await loadedProjects(db, [A])).toEqual([A]);
    const refused = command('scripts/jira-sync.mjs', ['--mode', 'backfill']);
    expect([refused.status, refused.stderr]).toEqual([1, expect.stringContaining('A backfill of DEMO stops their other syncs until it finishes, which may take hours.')]);
    expect(await records()).toHaveLength(1);
    const ran = command('scripts/jira-sync.mjs', ['--mode', 'backfill', '--yes']);
    expect(ran.status, ran.stderr).toBe(0);
    const all = await records();
    expect(all.map((r) => r.status)).toEqual(['succeeded', 'succeeded']);
    // It started again from nothing: the row is the second run's, read from phase `issues`, not the first's core redone.
    expect(await position()).toMatchObject({ firstRunId: all[1]!.id, completedAt: expect.any(String) });
  }, 180000);

  it('B23 SIGINT during a run: exit code 130, the record stays running, and the next run marks it interrupted', async () => {
    const proc = spawn(process.execPath, [fileURLToPath(new URL('./test-child.mjs', import.meta.url))], {
      env: { ...process.env, DATABASE_URL: scratch.url, CHILD_HANG: 'fetch', CHILD_SIGNAL: '1' },
    });
    let out = '';
    proc.stdout.on('data', (d) => (out += d));
    const exited = new Promise<number | null>((resolve) => proc.on('exit', resolve));
    try {
      await expect.poll(() => out, { timeout: 60000 }).toContain('FETCHING');
      proc.stdin.write('now\n');
      expect(await exited).toBe(130);
    } finally {
      proc.kill('SIGKILL');
    }
    expect((await records()).map((r) => r.status)).toEqual(['running']);
    await expect.poll(() => lockFree(A), { timeout: 10000 }).toBe(true);
    expect((await run(jiraWith(stories(1)), 'incremental')).status).toBe('succeeded');
    expect((await records()).map((r) => r.status).sort()).toEqual(['failed', 'succeeded']);
    expect((await records()).find((r) => r.status === 'failed')!.errors).toMatchObject([{ code: 'interrupted' }]);
  }, 120000);
});
