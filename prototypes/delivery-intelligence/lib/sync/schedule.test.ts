/** Task 12.2: the pure schedule (packet 12-13, 4.1 and 4.5). No database. */
import { describe, expect, it } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { readJiraEnv } from './jira/env';
import { dueRuns, nightKey, readTimeZone, scheduleConfig, type ProjectState, type ScheduleState } from './schedule';

const config = scheduleConfig(JIRA_CONFIG, 'Europe/London');
const T = new Date('2026-12-10T12:00:00Z');
const ago = (minutes: number, from = T) => new Date(from.getTime() - minutes * 60000);
const project = (over: Partial<ProjectState> = {}): ProjectState => ({
  key: 'DEMO',
  lastIncrementalStart: ago(1),
  lastReconcileStart: ago(1),
  backfill: 'complete',
  backfillPausedRunId: null,
  cursor: ago(30),
  lastFailure: null,
  lastSyncFailureAt: null,
  lastReconcileFailureAt: null,
  failuresInARow: 0,
  budgetStopsInARow: 0,
  reconcileFailuresTonight: 0,
  jiraLimit: null,
  ...over,
});
const state = (projects: ProjectState[], over: Partial<ScheduleState> = {}): ScheduleState => ({ projects, backgroundFreeAt: null, hourFreeAt: null, ...over });
const modes = (now: Date, s: ScheduleState, c = config) => dueRuns(now, s, c).runs.map((r) => r.mode);

describe('due runs', () => {
  it('B01 an incremental is not due 9:59 after the last start, and is due at 10:00', () => {
    const last = new Date('2026-12-10T12:00:00Z');
    const s = state([project({ lastIncrementalStart: last })]);
    expect(modes(new Date(last.getTime() + 599000), s)).toEqual([]);
    expect(modes(new Date(last.getTime() + 600000), s)).toEqual(['incremental']);
  });

  it('B02 local 01:59 not due, 02:00 due, 02:00 with tonight done not due', () => {
    const yesterday = new Date('2026-12-09T02:30:00Z');
    const at = (time: string, last: Date) => modes(new Date('2026-12-10T' + time + 'Z'), state([project({ lastReconcileStart: last, lastIncrementalStart: new Date('2026-12-10T' + time + 'Z') })]));
    expect(at('01:59:00', yesterday)).toEqual([]);
    expect(at('02:00:00', yesterday)).toEqual(['reconcile']);
    expect(at('02:00:00', new Date('2026-12-10T02:00:00Z'))).toEqual([]);
  });

  it.each([
    ['Europe/London', '2027-03-27', '2027-03-31'],
    ['Europe/London', '2026-10-24', '2026-10-28'],
    ['America/New_York', '2027-03-13', '2027-03-17'],
    ['America/New_York', '2026-10-31', '2026-11-04'],
  ])('B03 the nights the clocks change in %s from %s: exactly one reconcile each night', (timeZone, from, to) => {
    const c = { ...config, timeZone };
    let last = new Date(from + 'T12:00:00Z');
    const nights = new Set<string>();
    let count = 0;
    for (let t = last.getTime(); t < Date.parse(to + 'T12:00:00Z'); t += 60000) {
      const now = new Date(t);
      if (!modes(now, state([project({ lastReconcileStart: last, lastIncrementalStart: now })]), c).includes('reconcile')) continue;
      last = now;
      count += 1;
      nights.add(nightKey(now, timeZone));
    }
    expect([count, nights.size]).toEqual([4, 4]);
  });

  it('B04 down from 01:00 to 09:00: one reconcile, then one incremental', () => {
    const s = state([project({ lastReconcileStart: new Date('2026-12-09T02:00:00Z'), lastIncrementalStart: new Date('2026-12-10T01:00:00Z') })]);
    expect(modes(new Date('2026-12-10T09:00:00Z'), s)).toEqual(['reconcile', 'incremental']);
  });

  it('orders reconciles, then backfills, then incrementals, each by key', () => {
    const s = state([
      project({ key: 'CCC', lastIncrementalStart: null }),
      project({ key: 'BBB', backfill: 'none' }),
      project({ key: 'AAA', lastReconcileStart: null }),
    ]);
    expect(dueRuns(T, s, config).runs.map((r) => r.project + ' ' + r.mode)).toEqual(['AAA reconcile', 'BBB backfill', 'CCC incremental']);
  });

  it('B05 failures in a row retry at 1, 2, 4, 8, 10 and 10 minutes after each finish', () => {
    [1, 2, 4, 8, 10, 10].forEach((minutes, i) => {
      const failed = ago(0);
      const s = state([project({ lastSyncFailureAt: failed, failuresInARow: i + 1, lastIncrementalStart: ago(60) })]);
      expect(modes(new Date(failed.getTime() + minutes * 60000 - 1), s), String(i)).toEqual([]);
      expect(modes(new Date(failed.getTime() + minutes * 60000), s), String(i)).toEqual(['incremental']);
    });
  });

  it.each(['401', '403'])('B06 a JiraAuthError from a %s: nothing for any project for an hour', () => {
    const failed = { finishedAt: T, code: 'JiraAuthError', mode: 'reconcile' };
    const s = state([project({ key: 'AAA', lastFailure: failed }), project({ key: 'BBB', lastIncrementalStart: null, lastReconcileStart: null })]);
    expect(dueRuns(new Date(T.getTime() + 3599999), s, config).runs).toEqual([]);
    expect(dueRuns(new Date(T.getTime() + 3599999), s, config).waitUntil).toEqual(new Date(T.getTime() + 3600000));
    expect(modes(new Date(T.getTime() + 3600000), s).length).toBeGreaterThan(0);
  });

  it('B17 a refused run leaves no record, so it is planned again at the next tick with no backoff', () => {
    const s = state([project({ lastIncrementalStart: ago(11) })]);
    expect(modes(T, s)).toEqual(['incremental']);
    expect(modes(new Date(T.getTime() + 60000), s)).toEqual(['incremental']);
  });

  it('B20 after a budget stop nothing in that pool is planned before the pool is free', () => {
    const free = new Date(T.getTime() + 600000);
    const s = state([project({ lastIncrementalStart: ago(30) })], { hourFreeAt: free });
    expect(modes(T, s)).toEqual([]);
    expect(dueRuns(T, s, config).waitUntil).toEqual(free);
    expect(modes(free, s)).toEqual(['incremental']);
  });

  it('B31 the background share is full but the hour has room: incrementals run, the background waits for backgroundFreeAt', () => {
    const free = new Date(T.getTime() + 600000);
    const s = state([project({ lastIncrementalStart: ago(30), lastReconcileStart: ago(24 * 60) })], { backgroundFreeAt: free });
    expect(modes(T, s)).toEqual(['incremental']);
    expect(modes(free, s)).toContain('reconcile');
  });

  it('B34 a reconcile failing for a lasting reason is retried at 1, 2, 4 and 8 minutes, then waits for the next night', () => {
    const s = (failures: number) =>
      state([project({ lastReconcileStart: ago(24 * 60), lastIncrementalStart: T, lastReconcileFailureAt: T, reconcileFailuresTonight: failures })]);
    [1, 2, 4, 8].forEach((minutes, i) => {
      expect(modes(new Date(T.getTime() + minutes * 60000 - 1), s(i + 1))).toEqual([]);
      expect(modes(new Date(T.getTime() + minutes * 60000), s(i + 1))).toContain('reconcile');
    });
    expect(modes(new Date(T.getTime() + 9 * 60000), s(5))).not.toContain('reconcile');
    // Not all day either: hours later, the same night, it still waits.
    expect(modes(new Date(T.getTime() + 6 * 3600000), s(5))).not.toContain('reconcile');
  });

  it('plans nothing at all for a project whose core step paused', () => {
    const s = state([project({ backfill: 'unfinished', backfillPausedRunId: 'x', lastIncrementalStart: null, lastReconcileStart: null })]);
    expect(dueRuns(T, s, config).runs).toEqual([]);
  });

  it('plans only the backfill while one is unfinished', () => {
    const s = state([project({ backfill: 'unfinished', lastIncrementalStart: null, lastReconcileStart: null })]);
    expect(modes(T, s)).toEqual(['backfill']);
  });

  it('plans a catch-up from the cursor after two budget stops, and an incremental after one', () => {
    const one = state([project({ budgetStopsInARow: 1, lastIncrementalStart: ago(30) })]);
    expect(modes(T, one)).toEqual(['incremental']);
    const [run] = dueRuns(T, state([project({ budgetStopsInARow: 2, cursor: ago(30) })]), config).runs;
    expect(run).toMatchObject({ mode: 'backfill', catchUpFrom: ago(35) });
  });

  it('M1 a stop by the Jira rate-limit header: nothing for any project until its reset, or the 1, 2, 4, 8 and 10 minute steps without one', () => {
    const other = project({ key: 'XYZ', lastIncrementalStart: ago(30), lastReconcileStart: ago(1) });
    const limited = (jiraLimit: ProjectState['jiraLimit']) => state([project({ lastIncrementalStart: ago(30), jiraLimit }), other]);
    // With a reset time: nothing before it, for either project, and the tick is told when to look again.
    const reset = new Date(T.getTime() + 25 * 60000);
    const withReset = limited({ finishedAt: T, resetAt: reset, inARow: 1 });
    expect(dueRuns(new Date(reset.getTime() - 1), withReset, config)).toEqual({ runs: [], waitUntil: reset });
    expect(modes(reset, withReset)).toEqual(['incremental', 'incremental']);
    // A reset further off than Jira's hour is not waited for beyond the hour.
    const far = limited({ finishedAt: T, resetAt: new Date(T.getTime() + 5 * 3600000), inARow: 1 });
    expect(dueRuns(new Date(T.getTime() + 3600000), far, config).runs).toHaveLength(2);
    // Without one: the retry steps, by the stops in a row.
    [1, 2, 4, 8, 10, 10].forEach((minutes, i) => {
      const s = limited({ finishedAt: T, resetAt: null, inARow: i + 1 });
      expect(modes(new Date(T.getTime() + minutes * 60000 - 1), s)).toEqual([]);
      expect(modes(new Date(T.getTime() + minutes * 60000), s)).toEqual(['incremental', 'incremental']);
    });
  });

  it('never plans a confirmation', () => {
    const runs = dueRuns(T, state([project({ lastIncrementalStart: null, lastReconcileStart: null })]), config).runs;
    for (const run of runs) expect(Object.keys(run)).not.toContain('confirmDeletions');
  });
});

describe('the settings', () => {
  it('B24 SYNC_TIME_ZONE has no default and must be an IANA name', () => {
    expect(() => readTimeZone({})).toThrow(/SYNC_TIME_ZONE is missing/);
    expect(() => readTimeZone({ SYNC_TIME_ZONE: 'Mars/Base' })).toThrow(/SYNC_TIME_ZONE is not valid/);
    expect(readTimeZone({ SYNC_TIME_ZONE: 'Europe/London' })).toBe('Europe/London');
  });

  const env = {
    JIRA_CLOUD_ID: '00000000-0000-0000-0000-000000000001',
    JIRA_PROJECT_KEYS: 'PAY,CARD',
    JIRA_BOARD_IDS: '12,13,20',
    JIRA_EMAIL: 'test@example.com',
    JIRA_API_TOKEN: 'example-only',
  };
  it('B33 JIRA_BOARD_PROJECTS maps each board; unset is every board for every project', () => {
    expect(readJiraEnv(env).boardProjects).toBeUndefined();
    expect([...readJiraEnv({ ...env, JIRA_BOARD_PROJECTS: '12:PAY,13:PAY,20:CARD' }).boardProjects!]).toEqual([[12, ['PAY']], [13, ['PAY']], [20, ['CARD']]]);
  });
  it.each([
    ['a board that is not in JIRA_BOARD_IDS', '12:PAY,13:PAY,20:CARD,99:PAY', /not in JIRA_BOARD_IDS/],
    ['an unknown project', '12:PAY,13:PAY,20:NOPE', /not in JIRA_PROJECT_KEYS/],
    ['a configured board left out', '12:PAY,13:PAY', /does not name every board/],
    ['a bad pair', '12-PAY', /JIRA_BOARD_PROJECTS is not valid/],
  ])('B33 refuses %s', (_name, value, message) => {
    expect(() => readJiraEnv({ ...env, JIRA_BOARD_PROJECTS: value })).toThrow(message);
  });
});
