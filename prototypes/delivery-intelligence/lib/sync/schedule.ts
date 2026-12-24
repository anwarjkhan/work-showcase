/**
 * When each project's sync runs (packet 12-13, 4.1). `dueRuns` is pure; `readScheduleState` is the only part that
 * reads the database. No planned run ever confirms a pause: `PlannedRun` has no field for it.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import type { JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { costliestTry, poolFreeAt, readLedger } from './jira/budget';
import { JiraError } from './jira/errors';

export interface PlannedRun {
  project: string;
  mode: 'backfill' | 'incremental' | 'reconcile';
  /** Only for `backfill`: start a catch-up from the project's cursor instead of a full backfill (N4). */
  catchUpFrom?: Date;
  reason: string;
}

export interface ScheduleConfig {
  timeZone: string;
  incrementalMinutes: number;
  reconcileHour: number;
  retryMinutes: readonly number[];
  authWaitMinutes: number;
  overlapMinutes: number;
}

export interface ProjectState {
  key: string;
  /** Newest succeeded (or paused) incremental or succeeded backfill, by started_at. */
  lastIncrementalStart: Date | null;
  /** Newest succeeded or paused reconcile. */
  lastReconcileStart: Date | null;
  backfill: 'none' | 'unfinished' | 'complete';
  backfillPausedRunId: string | null;
  cursor: Date | null;
  /** Newest failed run, of a mode with no success since. */
  lastFailure: { finishedAt: Date; code: string; mode: string } | null;
  /** When the newest failed incremental or backfill that is not a budget stop finished, since that mode's success. */
  lastSyncFailureAt: Date | null;
  /** When the newest failed reconcile with tonight's night key finished. */
  lastReconcileFailureAt: Date | null;
  /** Failed runs of that mode since its newest success, not counting `budget`. */
  failuresInARow: number;
  /** Incremental runs ended with `budget` since its newest success or completed backfill (P5). */
  budgetStopsInARow: number;
  reconcileFailuresTonight: number;
  /**
   * The newest stop caused by Jira's own `X-RateLimit-Remaining` (code `jira-limit`) since the project's newest
   * success in any mode, with Jira's reset time if it gave one, and how many such stops came since that success.
   * It is not a budget stop: it never counts towards a catch-up (review 12.2, M1).
   */
  jiraLimit: { finishedAt: Date; resetAt: Date | null; inARow: number } | null;
}

export interface ScheduleState {
  projects: ProjectState[];
  /** When the background share can grant again; null when it can now. */
  backgroundFreeAt: Date | null;
  /** When the whole hour can grant an incremental again; null when it can now. */
  hourFreeAt: Date | null;
}

export function scheduleConfig(config: JiraConfig, timeZone: string): ScheduleConfig {
  return {
    timeZone,
    incrementalMinutes: config.pollMinutes,
    reconcileHour: 2,
    retryMinutes: [1, 2, 4, 8],
    authWaitMinutes: 60,
    overlapMinutes: config.overlapMinutes,
  };
}

/** `SYNC_TIME_ZONE` has no default: the night reconcile depends on it. */
export function readTimeZone(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const value = (env.SYNC_TIME_ZONE ?? '').trim();
  if (value === '') throw new JiraError('SYNC_TIME_ZONE is missing (an IANA time zone name, such as Europe/London).');
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
  } catch {
    throw new JiraError('SYNC_TIME_ZONE is not valid (an IANA time zone name, such as Europe/London).');
  }
  return value;
}

/** The night an instant belongs to: its local date when the local hour is `reconcileHour` or later, else the day before. */
export function nightKey(instant: Date, timeZone: string, reconcileHour = 2): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  const date = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  if (Number(parts.hour) < reconcileHour) date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

const MINUTE = 60_000;
/** Jira's window is an hour: a reset time further off than that is not waited for beyond it. */
const JIRA_LIMIT_MAX_WAIT = 60 * MINUTE;
/** A reconcile is retried after its first four failures of a night, then waits for the next night (B34). */
const RECONCILE_RETRIES = 4;
const byKey = (a: PlannedRun, b: PlannedRun) => (a.project < b.project ? -1 : a.project > b.project ? 1 : 0);

export function dueRuns(now: Date, state: ScheduleState, config: ScheduleConfig): { runs: PlannedRun[]; waitUntil?: Date } {
  const at = now.getTime();
  let waitUntil: number | undefined;
  const wait = (until: number) => {
    waitUntil = waitUntil === undefined ? until : Math.min(waitUntil, until);
  };
  const result = (runs: PlannedRun[]) => (waitUntil === undefined ? { runs } : { runs, waitUntil: new Date(waitUntil) });

  // A refused sign-in stops everything for an hour: repeated 401s can lock the account.
  const refused = Math.max(
    0,
    ...state.projects
      .filter((p) => p.lastFailure?.code === 'JiraAuthError')
      .map((p) => p.lastFailure!.finishedAt.getTime() + config.authWaitMinutes * MINUTE),
  );
  if (refused > at) {
    wait(refused);
    return result([]);
  }

  // Jira said it has no room. Its limit is for the site, not a project, so nothing that calls Jira is planned for any
  // project until its reset time, or, when it gave none, the 1, 2, 4 and 8 minute steps and then every 10 (M1).
  const limited = Math.max(
    0,
    ...state.projects
      .filter((p) => p.jiraLimit)
      .map(({ jiraLimit: l }) => {
        const finished = l!.finishedAt.getTime();
        if (l!.resetAt) return Math.min(l!.resetAt.getTime(), finished + JIRA_LIMIT_MAX_WAIT);
        return finished + (config.retryMinutes[Math.max(1, l!.inARow) - 1] ?? 10) * MINUTE;
      }),
  );
  if (limited > at) {
    wait(limited);
    return result([]);
  }

  const reconciles: PlannedRun[] = [],
    backfills: PlannedRun[] = [],
    incrementals: PlannedRun[] = [];
  const retryAt = (failedAt: Date, failures: number) =>
    failedAt.getTime() + (config.retryMinutes[Math.max(1, failures) - 1] ?? 10) * MINUTE;
  const background = state.backgroundFreeAt?.getTime() ?? 0;
  const hour = state.hourFreeAt?.getTime() ?? 0;
  /** Plans the run when both its own time and its pool are there; otherwise notes when to look again. */
  const plan = (list: PlannedRun[], run: PlannedRun, due: number, poolFree: number) => {
    const ready = Math.max(due, poolFree);
    if (ready > at) wait(ready);
    else list.push(run);
  };

  for (const p of state.projects) {
    // A core step that paused waits for a person: nothing at all is planned.
    if (p.backfillPausedRunId) continue;
    const syncDue = p.lastSyncFailureAt ? retryAt(p.lastSyncFailureAt, p.failuresInARow) : 0;
    if (p.backfill !== 'complete') {
      plan(backfills, { project: p.key, mode: 'backfill', reason: p.backfill === 'none' ? 'not loaded' : 'backfill unfinished' }, syncDue, background);
      continue;
    }
    if (p.budgetStopsInARow >= 2 && p.cursor) {
      const catchUpFrom = new Date(p.cursor.getTime() - config.overlapMinutes * MINUTE);
      plan(backfills, { project: p.key, mode: 'backfill', catchUpFrom, reason: 'catch-up after budget stops' }, syncDue, background);
    } else {
      const due = p.lastSyncFailureAt ? syncDue : p.lastIncrementalStart ? p.lastIncrementalStart.getTime() + config.incrementalMinutes * MINUTE : 0;
      plan(incrementals, { project: p.key, mode: 'incremental', reason: p.lastSyncFailureAt ? 'retry' : 'due' }, due, hour);
    }
    const tonight = nightKey(now, config.timeZone, config.reconcileHour);
    if (p.lastReconcileStart && nightKey(p.lastReconcileStart, config.timeZone, config.reconcileHour) === tonight) continue;
    if (p.reconcileFailuresTonight > RECONCILE_RETRIES) continue;
    const due = p.reconcileFailuresTonight && p.lastReconcileFailureAt ? retryAt(p.lastReconcileFailureAt, p.reconcileFailuresTonight) : 0;
    plan(reconciles, { project: p.key, mode: 'reconcile', reason: p.reconcileFailuresTonight ? 'retry' : 'tonight' }, due, background);
  }
  return result([...reconciles.sort(byKey), ...backfills.sort(byKey), ...incrementals.sort(byKey)]);
}

const MODES = ['backfill', 'incremental', 'reconcile'] as const;
/** The newest runs of one mode that are looked at. Older ones change nothing: retries settle at ten minutes. */
const LOOK_BACK = 50;

export async function readScheduleState(
  db: Database,
  projectKeys: string[],
  { now, pointsPerHour, config, timeZone }: { now: Date; pointsPerHour: number; config: JiraConfig; timeZone: string },
): Promise<ScheduleState> {
  const tonight = nightKey(now, timeZone);
  const projects: ProjectState[] = [];
  for (const key of [...projectKeys].sort()) {
    const state: ProjectState = {
      key,
      lastIncrementalStart: null,
      lastReconcileStart: null,
      backfill: 'none',
      backfillPausedRunId: null,
      cursor: null,
      lastFailure: null,
      lastSyncFailureAt: null,
      lastReconcileFailureAt: null,
      failuresInARow: 0,
      budgetStopsInARow: 0,
      reconcileFailuresTonight: 0,
      jiraLimit: null,
    };
    const [position] = await db.select().from(t.backfillPosition).where(eq(t.backfillPosition.projectKey, key));
    if (position) {
      state.backfill = position.completedAt ? 'complete' : 'unfinished';
      state.backfillPausedRunId = position.pausedRunId;
    }
    const [cursor] = await db.select().from(t.syncCursor).where(eq(t.syncCursor.projectKey, key));
    if (cursor) state.cursor = new Date(cursor.lastUpdated);

    for (const mode of MODES) {
      const runs = await db
        .select({ status: t.syncRun.status, startedAt: t.syncRun.startedAt, finishedAt: t.syncRun.finishedAt, errors: t.syncRun.errors })
        .from(t.syncRun)
        .where(and(eq(t.syncRun.source, 'jira'), eq(t.syncRun.mode, mode), sql`${t.syncRun.projectKeys} @> array[${key}]::text[]`))
        .orderBy(desc(t.syncRun.startedAt))
        .limit(LOOK_BACK);
      // A paused incremental or reconcile waits for a person; the next one is due on the usual schedule.
      const done = (status: string) => status === 'succeeded' || (mode !== 'backfill' && status === 'paused');
      const success = runs.find((r) => done(r.status));
      const since = success ? Date.parse(success.startedAt) : -Infinity;
      const failed = runs
        .filter((r) => r.status === 'failed' && Date.parse(r.startedAt) > since)
        .map((r) => ({
          finishedAt: new Date(r.finishedAt!),
          startedAt: Date.parse(r.startedAt),
          code: (r.errors as { code?: string }[]).at(-1)?.code ?? 'error',
        }));
      if (failed.length && (!state.lastFailure || failed[0]!.finishedAt > state.lastFailure.finishedAt))
        state.lastFailure = { finishedAt: failed[0]!.finishedAt, code: failed[0]!.code, mode };
      // Neither kind of points stop uses the ordinary retry steps: a ledger stop waits for its pool, a stop by Jira's
      // header for Jira (jiraLimit below).
      const real = failed.filter((f) => f.code !== 'budget' && f.code !== 'jira-limit');
      if (mode === 'reconcile') {
        if (success) state.lastReconcileStart = new Date(success.startedAt);
        const mine = real.filter((f) => nightKey(new Date(f.startedAt), timeZone) === tonight);
        state.reconcileFailuresTonight = mine.length;
        state.lastReconcileFailureAt = mine[0]?.finishedAt ?? null;
        continue;
      }
      if (success && (!state.lastIncrementalStart || new Date(success.startedAt) > state.lastIncrementalStart))
        state.lastIncrementalStart = new Date(success.startedAt);
      if (real.length && (!state.lastSyncFailureAt || real[0]!.finishedAt > state.lastSyncFailureAt)) {
        state.lastSyncFailureAt = real[0]!.finishedAt;
        state.failuresInARow = real.length;
      }
      if (mode === 'incremental') {
        const completed = position?.completedAt ? Date.parse(position.completedAt) : -Infinity;
        const after = Math.max(since, completed);
        state.budgetStopsInARow = failed.filter((f) => f.code === 'budget' && f.startedAt > after).length;
      }
    }
    state.jiraLimit = await readJiraLimit(db, key);
    projects.push(state);
  }
  const ledger = await readLedger(db, now);
  const needed = costliestTry(config.requestPoints);
  return {
    projects,
    backgroundFreeAt: poolFreeAt(ledger, pointsPerHour, 'background', now, needed),
    hourFreeAt: poolFreeAt(ledger, pointsPerHour, 'hour', now, needed),
  };
}

/** The newest `jira-limit` stops of a project since its newest succeeded or paused run of any mode. */
async function readJiraLimit(db: Database, key: string): Promise<ProjectState['jiraLimit']> {
  const runs = await db
    .select({ status: t.syncRun.status, finishedAt: t.syncRun.finishedAt, errors: t.syncRun.errors })
    .from(t.syncRun)
    .where(and(eq(t.syncRun.source, 'jira'), sql`${t.syncRun.projectKeys} @> array[${key}]::text[]`))
    .orderBy(desc(t.syncRun.startedAt))
    .limit(LOOK_BACK);
  let found: ProjectState['jiraLimit'] = null;
  for (const run of runs) {
    if (run.status === 'succeeded' || run.status === 'paused') break;
    const last = (run.errors as { code?: string; resetAt?: string }[]).at(-1);
    if (run.status !== 'failed' || last?.code !== 'jira-limit' || !run.finishedAt) continue;
    if (found) found.inARow += 1;
    else {
      const reset = last.resetAt ? Date.parse(last.resetAt) : NaN;
      found = { finishedAt: new Date(run.finishedAt), resetAt: Number.isFinite(reset) ? new Date(reset) : null, inARow: 1 };
    }
  }
  return found;
}
