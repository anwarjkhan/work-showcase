/** The seven values the Jira sync may leave empty never read as good news. */
import { describe, expect, it } from 'vitest';
import { byDate } from '@/lib/recorded';
import type { PortfolioData } from '@/lib/types';
import { computeAll, computeHierarchyRollups, computePlanExtras, countsAsPass, latestRecord } from './index';
import { emptyValuesBook } from './sparse-fixture';
import { baseline, change, CLOCK, deliverable, dependency, evidence, milestone, openStory, outcome } from './test-fixtures';

const run = (fn: (d: PortfolioData) => void) => {
  const data = change(baseline(), fn);
  return { data, result: computeAll(data, CLOCK) };
};
const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code);

describe('an outcome with no weight', () => {
  it('makes weighted acceptance not computable, and says how many have none', () => {
    const { data, result } = run((d) => void (d.outcomes[0]!.weight = null));
    const own = result.deliverables['td-1']!.acceptedOutcomes;
    expect(own).toEqual({ computable: false, reason: 'missing-weight', detail: '1 outcome has no weight.', missing: 1 });
    expect(result.portfolio.acceptedOutcomes).toEqual(own);
    expect(computeHierarchyRollups(data, result).pmNodes['pm-1']!.acceptedOutcomes).toEqual(own);
    expect(computeHierarchyRollups(data, result).investmentRequests['ir-1']!.acceptedOutcomes).toEqual(own);
  });

  it('counts every such outcome, over every deliverable', () => {
    const { result } = run((d) => {
      for (const o of d.outcomes) o.weight = null;
      d.deliverables.push(deliverable({ id: 'td-2' }));
      d.outcomes.push(outcome('oc-9', 'td-2', { weight: null }), outcome('oc-8', 'td-2'));
    });
    expect(result.portfolio.acceptedOutcomes).toMatchObject({ computable: false, detail: '3 outcomes have no weight.' });
  });

  it('keeps a weight of 0 as a weight', () => {
    const { result } = run((d) => void (d.outcomes[1]!.weight = 0));
    expect(result.deliverables['td-1']!.acceptedOutcomes).toMatchObject({ computable: true, value: { acceptedCount: 2, totalWeight: 2 } });
  });
});

describe('an outcome with no reported status', () => {
  it('is never accepted, and says why', () => {
    const { result } = run((d) => void (d.outcomes[0]!.reportedStatus = null));
    const acceptance = result.outcomes['oc-1']!.acceptance;
    expect(acceptance.accepted).toBe(false);
    expect(codes(acceptance)).toEqual(['status-not-recorded']);
    const total = result.deliverables['td-1']!.acceptedOutcomes;
    expect(total).toMatchObject({ computable: true, value: { acceptedCount: 1, totalCount: 2 } });
  });

  it('is named beside a Green judgement', () => {
    const { result } = run((d) => void (d.outcomes[0]!.reportedStatus = null));
    const rag = result.deliverableRag['td-1']!;
    expect(rag.evidence).toBe('green');
    expect(rag.reasons[0]!.message).toContain('1 outcome has no reported status');
  });
});

describe('evidence with no date', () => {
  it('does not accept an outcome', () => {
    const { result } = run((d) => void (d.evidence.find((e) => e.id === 'ev-ba-1')!.observedAt = null));
    const acceptance = result.outcomes['oc-1']!.acceptance;
    expect(acceptance.accepted).toBe(false);
    expect(acceptance.reasons[0]!.message).toContain('has no date, so it does not count as passing');
  });

  it.each<[string, string | null, boolean]>([
    ['later than the pass', '2027-03-06T10:00:00.000Z', false],
    ['with no date', null, false],
    ['earlier than the pass', '2027-03-01T10:00:00.000Z', true],
  ])('a failing business acceptance %s decides whether the outcome is accepted', (_name, observedAt, accepted) => {
    const { result } = run((d) => void d.evidence.push(evidence('ev-ba-fail', 'td-1', 'business-acceptance', { outcomeId: 'oc-1', result: 'fail', observedAt })));
    const acceptance = result.outcomes['oc-1']!.acceptance;
    expect(acceptance.accepted).toBe(accepted);
    expect(codes(acceptance)).toEqual(accepted ? [] : ['business-acceptance-failed']);
    expect(result.outcomes['oc-2']!.acceptance.accepted).toBe(true);
  });

  it('a later failing business acceptance on an outcome reported complete is named in R11', () => {
    const { result } = run((d) => {
      d.outcomes[0]!.reportedStatus = 'complete';
      d.evidence.push(evidence('ev-ba-fail', 'td-1', 'business-acceptance', { outcomeId: 'oc-1', result: 'fail', observedAt: '2027-03-06T10:00:00.000Z' }));
    });
    const r11 = result.findings.find((f) => f.ruleId === 'R11' && f.subject.id === 'oc-1')!;
    expect(r11.message).toContain('with a failing acceptance record: its latest business acceptance record is a failure.');
    expect(r11.message).not.toMatch(/: \.|no acceptance recorded/);
  });

  it('is held but neither passing nor stale, so readiness is unknown', () => {
    const { result } = run((d) => void (d.evidence.find((e) => e.id === 'ev-test')!.observedAt = null));
    const readiness = result.deliverables['td-1']!.readiness;
    expect(readiness.state).toBe('unknown');
    expect(readiness.held.find((h) => h.kind === 'test-result')).toMatchObject({ state: 'undated', evidenceId: 'ev-test', observedAt: null });
    expect(codes(readiness)).toEqual(['evidence-undated']);
  });

  it('still fails when its result is a failure, even beside a dated pass', () => {
    const { result } = run((d) => void d.evidence.push(evidence('ev-old', 'td-1', 'test-result', { result: 'fail', observedAt: null })));
    expect(result.deliverables['td-1']!.readiness).toMatchObject({ state: 'not-ready', failing: ['test-result'] });
    expect(result.findings.filter((f) => f.ruleId === 'R13').map((f) => f.subject.id)).toEqual(['ev-old']);
    expect(result.findings.find((f) => f.ruleId === 'R13')!.message).toContain('date not recorded');
  });

  it('is not hidden by a dated pass of the same story or of the whole deliverable', () => {
    for (const [kind, scope] of [['test-result', { workItemKey: 'S-2' }], ['release-checklist', {}]] as const) {
      const { result } = run((d) => void d.evidence.push(evidence('ev-old', 'td-1', kind, { ...scope, result: 'fail', observedAt: null })));
      expect(result.deliverables['td-1']!.readiness, kind).toMatchObject({ state: 'not-ready', failing: [kind] });
    }
  });

  it('is named before a pending record of the same kind', () => {
    const { result } = run((d) => {
      d.evidence.find((e) => e.id === 'ev-test')!.result = 'pending';
      d.evidence.push(evidence('ev-old', 'td-1', 'test-result', { workItemKey: 'S-1', observedAt: null }));
    });
    expect(result.deliverables['td-1']!.readiness.held.find((h) => h.kind === 'test-result')!.state).toBe('undated');
  });

  it('does not replace or hide a dated record', () => {
    const { result } = run((d) => void d.evidence.push(evidence('zz-new', 'td-1', 'test-result', { workItemKey: 'S-2', observedAt: null })));
    expect(result.deliverables['td-1']!.readiness.held.find((h) => h.kind === 'test-result')).toMatchObject({ state: 'passing', evidenceId: 'ev-test' });
  });

  it('does not clear an earlier dated failure', () => {
    const { result } = run((d) => {
      d.evidence.find((e) => e.id === 'ev-test')!.result = 'fail';
      d.evidence.push(evidence('zz-new', 'td-1', 'test-result', { observedAt: null }));
    });
    expect(result.deliverables['td-1']!.readiness.state).toBe('not-ready');
  });

  it('leaves status unknown when no record has a date', () => {
    const { result } = run((d) => {
      for (const e of d.evidence) e.observedAt = null;
      for (const o of d.outcomes) o.reportedStatus = 'at-risk';
    });
    const rag = result.deliverableRag['td-1']!;
    expect(rag.evidence).toBe('unknown');
    expect(codes(rag)).toContain('no-dated-evidence');
  });

  it('ranks behind every dated record, except a failure, which comes first', () => {
    const at = (id: string, result: 'pass' | 'fail', observedAt: string | null) => evidence(id, 'td-1', 'test-result', { result, observedAt });
    expect(latestRecord([at('a', 'pass', null), at('b', 'fail', '2027-01-01T00:00:00.000Z')])?.id).toBe('b');
    expect(latestRecord([at('b', 'pass', '2027-01-01T00:00:00.000Z'), at('a', 'fail', null)])?.id).toBe('a');
    expect(latestRecord([at('a', 'pass', null), at('b', 'pass', null)])?.id).toBe('b');
    expect(latestRecord([])).toBeNull();
    expect(countsAsPass(at('a', 'pass', null))).toBe(false);
    expect(countsAsPass(at('a', 'pass', '2027-01-01T00:00:00.000Z'))).toBe(true);
  });
});

describe('a milestone with no date', () => {
  it('that was missed still turns status Red', () => {
    const { result } = run((d) => void (d.milestones = [milestone('ms-1', 'td-1', { date: null, status: 'missed' })]));
    const rag = result.deliverableRag['td-1']!;
    expect(rag.evidence).toBe('red');
    expect(rag.reasons.find((r) => r.code === 'missed-milestone')!.message).toBe('Milestone “Milestone ms-1” was missed; its date is not recorded.');
  });

  it('that is planned never reads Green or overdue', () => {
    const { data, result } = run((d) => void (d.milestones = [milestone('ms-1', 'td-1', { date: null })]));
    const rag = result.deliverableRag['td-1']!;
    expect(rag.evidence).toBe('unknown');
    expect(codes(rag)).toContain('milestone-no-date');
    expect(result.findings.map((f) => f.ruleId)).not.toContain('R1');
    expect(computePlanExtras(data, CLOCK).knockOn).toEqual([]);
  });

  it('that was met changes nothing', () => {
    const { result } = run((d) => void (d.milestones = [milestone('ms-1', 'td-1', { date: null, status: 'met' })]));
    expect(result.deliverableRag['td-1']!.evidence).toBe('green');
  });

  it('is not moved by a late dependency', () => {
    const { data } = run((d) => {
      d.workItems.push(openStory('S-9', 'E-1', 'oc-1'));
      d.deliverables.push(deliverable({ id: 'td-2' }));
      d.dependencies = [dependency('dep-1', 'td-2', 'td-1', { status: 'late', needBy: '2027-03-01' })];
      d.milestones = [milestone('ms-1', 'td-1', { date: null }), milestone('ms-2', 'td-1')];
    });
    expect(computePlanExtras(data, CLOCK).knockOn.flatMap((k) => k.affectedMilestones.map((m) => m.milestoneId))).toEqual(['ms-2']);
  });

  it('sorts after every dated one', () => {
    expect(['2027-02-01', null, '2027-01-01'].sort(byDate)).toEqual(['2027-01-01', '2027-02-01', null]);
  });
});

it('computes the whole book with no invented value', () => {
  const data = emptyValuesBook();
  const result = computeAll(data, CLOCK);
  expect(JSON.stringify([result, computePlanExtras(data, CLOCK)])).not.toMatch(/NaN|undefined|Invalid Date|1970/);
  expect(JSON.stringify(result)).not.toMatch(/\bnull\b(?=[^,\]}])/);
  expect(computeAll(data, CLOCK)).toEqual(result);
});
