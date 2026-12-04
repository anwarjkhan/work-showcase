import { describe, expect, it } from 'vitest';
import {
  anythingMeasured,
  measureState,
  PILOT_MEASUREMENTS,
  PILOT_MEASURES,
  PILOT_WEEKS,
  pilotProblems,
  pilotWeekPhase,
  weeklySeries,
  type PilotMeasurements,
} from './pilot';

const empty: PilotMeasurements = {
  source: null,
  measuredTo: null,
  effort: { status: { baseline: null, assisted: null }, pack: { baseline: null, assisted: null } },
  exceptions: [],
  accepted: [],
  users: [],
};

const withValues = (patch: Partial<PilotMeasurements>): PilotMeasurements => ({ ...empty, source: 'Pilot time log', measuredTo: '2027-05-07', ...patch });

describe('pilot measurements', () => {
  it('as committed, are fit to show', () => {
    expect(pilotProblems(PILOT_MEASUREMENTS)).toEqual([]);
  });

  it('start empty, so every chart is a frame with no invented figure', () => {
    for (const d of PILOT_MEASURES) expect(measureState(d.id, empty), d.id).toBe('not-measured');
    expect(anythingMeasured(empty)).toBe(false);
    for (const id of ['exceptions', 'accepted', 'users'] as const) expect(weeklySeries(id, empty)).toEqual(PILOT_WEEKS.map(() => null));
  });

  it('pad a partly measured series to eight weeks, leaving the rest empty rather than zero', () => {
    const m = withValues({ users: [2, 3, null, 4] });
    expect(weeklySeries('users', m)).toEqual([2, 3, null, 4, null, null, null, null]);
    expect(measureState('users', m)).toBe('partly-measured');
    expect(measureState('users', withValues({ users: [1, 2, 3, 4, 5, 5, 4, 5] }))).toBe('measured');
    expect(anythingMeasured(m)).toBe(true);
  });

  it('treat effort as measured only when both reports have both sides', () => {
    expect(measureState('effort', withValues({ effort: { status: { baseline: 90, assisted: null }, pack: { baseline: null, assisted: null } } }))).toBe('partly-measured');
    expect(measureState('effort', withValues({ effort: { status: { baseline: 90, assisted: 40 }, pack: { baseline: 200, assisted: 150 } } }))).toBe('measured');
  });

  it('reject values the charts cannot show honestly', () => {
    expect(pilotProblems(withValues({ users: [-1] }))).toEqual(['users W1 must be a non-negative number.']);
    expect(pilotProblems(withValues({ accepted: [120] }))).toEqual(["accepted W1 is 120, above the chart's 100."]);
    expect(pilotProblems(withValues({ exceptions: [2.5] }))).toEqual(['exceptions W1 must be a whole number.']);
    expect(pilotProblems(withValues({ users: [1, 1, 1, 1, 1, 1, 1, 1, 1] }))[0]).toMatch(/9 weeks/);
    expect(pilotProblems(withValues({ effort: { status: { baseline: null, assisted: 30 }, pack: { baseline: null, assisted: null } } }))).toEqual(['effort.status: an assisted figure needs its baseline first.']);
  });

  it('require a source and an end date once anything is filled', () => {
    const problems = pilotProblems({ ...empty, users: [3] });
    expect(problems).toEqual(expect.arrayContaining([expect.stringMatching(/^source is required/), expect.stringMatching(/^measuredTo is required/)]));
  });

  it('describe the eight-week shape', () => {
    expect(PILOT_WEEKS.map((_, i) => pilotWeekPhase(i))).toEqual(['connect', 'connect', 'assisted', 'assisted', 'assisted', 'assisted', 'assisted', 'review']);
  });
});
