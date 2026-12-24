/**
 * One tick of the schedule (packet 12-13, 4.1): the planned runs, one project each, one after another, sharing the
 * tick's cache. It passes no `confirmDeletions`, ever. A log line holds counts and error codes, never a title, a
 * value or a message from Jira.
 */
import type { Pool } from 'pg';
import type { JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import type { JiraClient } from './jira/client';
import type { JiraDirectory } from './jira/directory';
import { runJiraSync, type JiraResult } from './jira/run';
import { dueRuns, readScheduleState, scheduleConfig, type PlannedRun } from './schedule';
import { createTickCache } from './tick-cache';

export interface TickDeps {
  db: Database;
  pool: Pool;
  client: JiraClient;
  config: JiraConfig;
  cloudId: string;
  projectKeys: string[];
  boardIds: number[];
  boardProjects?: ReadonlyMap<number, string[]>;
  directory?: JiraDirectory;
  pointsPerHour: number;
  timeZone: string;
  now(): Date;
  log(line: string): void;
  /** For tests. */
  run?: typeof runJiraSync;
}

export const BOARD_WARNING = "JIRA_BOARD_PROJECTS is not set, so every run reads every board's sprints.";

export function logLine(at: Date, run: PlannedRun, result: Pick<JiraResult, 'status' | 'counts' | 'errors'>) {
  const codes: Record<string, number> = {};
  for (const e of result.errors) codes[e.code] = (codes[e.code] ?? 0) + 1;
  return `${at.toISOString()} ${run.project} ${run.mode}${run.catchUpFrom ? ' (catch-up)' : ''} ${result.status} counts=${JSON.stringify(result.counts)} errors=${JSON.stringify(codes)}`;
}

export async function runTick(deps: TickDeps): Promise<PlannedRun[]> {
  const now = deps.now();
  const state = await readScheduleState(deps.db, deps.projectKeys, {
    now,
    pointsPerHour: deps.pointsPerHour,
    config: deps.config,
    timeZone: deps.timeZone,
  });
  const { runs } = dueRuns(now, state, scheduleConfig(deps.config, deps.timeZone));
  const tick = createTickCache();
  for (const planned of runs) {
    try {
      const result = await (deps.run ?? runJiraSync)({
        client: deps.client,
        pool: deps.pool,
        config: deps.config,
        cloudId: deps.cloudId,
        mode: planned.mode,
        catchUpFrom: planned.catchUpFrom,
        projectKeys: [planned.project],
        allProjectKeys: deps.projectKeys,
        boardIds: deps.boardIds,
        boardProjects: deps.boardProjects,
        directory: deps.directory,
        pointsPerHour: deps.pointsPerHour,
        tick,
        now: () => deps.now(),
      });
      // Refused: another run holds the project. It is planned again at the next tick.
      deps.log(logLine(deps.now(), planned, result));
    } catch (e) {
      // The run has written its record. Its message is not logged: it may quote Jira or the database.
      deps.log(logLine(deps.now(), planned, { status: 'failed', counts: {}, errors: [{ code: e instanceof Error ? e.constructor.name : 'Error', message: '' }] }));
    }
  }
  return runs;
}

/**
 * On `SIGINT` or `SIGTERM` the process ends at once with code 130. Its connections close without a commit, so the
 * server rolls back: the same as a crash. The record stays `running` and the reservation still counts.
 */
export function installInterrupt(exit: (code: number) => void = (code) => process.exit(code)) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => exit(130));
}
