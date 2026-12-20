import { describe, expect, it } from 'vitest';
import { computeAll, computePlanExtras, planWindow } from '@/lib/engine';
import { baseline, change, CLOCK, dependency, deliverable } from '@/lib/engine/test-fixtures';
import { buildPlanIndex, windowSummary } from './layout';

describe('windowSummary and undated late dependencies (S5)', () => {
  it('counts a late dependency with no need-by date, separately from the dated ones', () => {
    const data = change(baseline(), (d) => {
      d.deliverables.push(deliverable({ id: 'td-2', ref: 'TD-2' }));
      d.dependencies.push(
        dependency('dep-undated', 'td-2', 'td-1', { status: 'blocked', needBy: null }),
        dependency('dep-dated', 'td-2', 'td-1', { status: 'late', needBy: '2027-03-01', committed: '2027-03-20' }),
      );
    });
    const result = computeAll(data, CLOCK);
    const { forecasts, knockOn } = computePlanExtras(data, CLOCK);
    const index = buildPlanIndex({ data, result, forecasts, knockOn, clock: CLOCK });
    const window = planWindow('quarter', CLOCK, data.sprints);
    const summary = windowSummary(index, window, new Set(index.deliverables.keys()), CLOCK);
    expect(summary.lateDependencies).toEqual(['dep-dated']);
    expect(summary.undatedLateDependencies).toEqual(['dep-undated']);
  });
});
