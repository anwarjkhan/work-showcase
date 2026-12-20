import { describe, expect, it } from 'vitest';
import { deliverablesInScope } from '@/lib/config/portfolios';
import { computeAll, computeHierarchyRollups, computePlanExtras, scopeSnapshot } from './index';
import { baseline, CLOCK, dependency, openStory } from './test-fixtures';
import { sparseBook } from './sparse-fixture';

describe('missing import fields', () => {
  it('keeps recorded work and acceptance independent from unknown readiness', () => {
    const data = sparseBook();
    const results = computeAll(data, CLOCK);
    const td = results.deliverables['td-1']!;
    expect(td.workCompletion).toMatchObject({ computable: true, value: { percent: 100 } });
    expect(td.acceptedOutcomes).toMatchObject({ computable: true, value: { acceptedCount: 2 } });
    expect(td.readiness).toMatchObject({ state: 'unknown', riskTier: null, requiredEvidence: [] });
    expect(td.readiness.reasons.map((r) => r.code)).toContain('missing-risk-tier');
    expect(results.portfolio.reportedRag).toEqual({ green: 0, red: 0, amber: 0, unknown: 1 });
    expect(results.portfolio.disagreementDeliverableIds).toEqual([]);
    expect(results.plan.spans).toEqual([]);
    expect(computePlanExtras(data, CLOCK).forecasts.size).toBe(0);
    expect(results.findings.map((f) => f.ruleId)).not.toContain('R6');
    expect(results.findings.map((f) => f.ruleId)).not.toContain('R8');
    expect(JSON.stringify(results)).not.toMatch(/NaN|undefined|Invalid Date/);
    expect(computeHierarchyRollups(data, results).investmentRequests['ir-1']?.rag.reported).toBeNull();
    expect(computeAll(data, CLOCK)).toEqual(results);
  });

  it('retains unassigned work only in the overall scope, with its actual programme', () => {
    const data = sparseBook();
    expect(deliverablesInScope(data, 'pf-1').size).toBe(0);
    const all = deliverablesInScope(data, 'all');
    expect([...all]).toEqual(['td-1']);
    const scoped = scopeSnapshot(data, computeAll(data, CLOCK), all, CLOCK);
    expect(scoped.data.pmNodes.map((n) => n.id)).toEqual(['pm-1']);
    expect(scoped.results.portfolio.counts.deliverables).toBe(1);
  });

  it('does not infer a stale report or a disagreement from a missing report', () => {
    const data = baseline();
    Object.assign(data.deliverables[0]!, { reportedRag: null, reportedAt: '2025-01-01' });
    const rag = computeAll(data, CLOCK).deliverableRag['td-1']!;
    expect(rag).toMatchObject({ reported: null, evidence: 'green', disagrees: false });
    expect(rag.reasons[0]?.message).not.toContain('is current');
  });

  it('uses the planned end as a labelled fallback when closed work has no resolution date', () => {
    const data = baseline();
    for (const item of data.workItems) item.resolved = null;
    const forecast = computePlanExtras(data, CLOCK).forecasts.get('td-1');
    expect(forecast).toMatchObject({ method: 'planned-fallback', forecastEnd: data.deliverables[0]!.plannedEnd });
    expect(forecast?.explanation).toContain('resolution date is not recorded');
  });

  it('keeps dated children visible when the parent has no dates', () => {
    const data = baseline();
    data.pmNodes[0]!.plannedEnd = null;
    const spans = computeAll(data, CLOCK).plan.spans;
    expect(spans.find((s) => s.entity.id === 'td-1')?.parentId).toBe('ir-1');
    expect(spans.some((s) => s.entity.id === 'pm-1')).toBe(false);
  });

  it('includes the dependency in parent totals across an undated initiative', () => {
    const data = baseline();
    data.pmNodes.push({ ...data.pmNodes[0]!, id: 'pm-2', level: 'initiative', parentId: 'pm-1', plannedStart: null });
    data.deliverables[0]!.pmNodeId = 'pm-2';
    data.dependencies = [dependency('dep-1', 'td-2', 'td-1', { status: 'late', needBy: null })];
    const spans = computeAll(data, CLOCK).plan.spans;
    expect(spans.find((s) => s.entity.id === 'td-1')?.parentId).toBe('pm-1');
    for (const id of ['pm-1', 'ir-1']) expect(spans.find((s) => s.entity.id === id)?.lateDependencyIds).toContain('dep-1');
  });

  it('keeps known blockers and overdue commitments even without a tier or a report', () => {
    const data = sparseBook();
    data.dependencies = [dependency('dep-1', 'td-2', 'td-1', { status: 'blocked', needBy: null })];
    data.deliverables[0]!.plannedEnd = '2027-01-01';
    data.workItems.push(openStory('S-9', 'E-1', null));
    const result = computeAll(data, CLOCK);
    expect(result.deliverables['td-1']!.readiness.state).toBe('not-ready');
    expect(result.deliverableRag['td-1']).toMatchObject({ evidence: 'red', disagrees: false });
    expect(result.plan.lateDependencyIds).toContain('dep-1');
    expect(computePlanExtras(data, CLOCK).knockOn).toEqual([]);
  });
});
