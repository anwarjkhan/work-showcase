import { describe, expect, it } from 'vitest';
import { computeAll, forecastEnd } from './index';
import { baseline, CLOCK, change, deliverable, dependency, evidence, openStory, story } from './test-fixtures';
import type { PortfolioData } from '@/lib/types';

const withProvider = (fn: (d: PortfolioData) => void) =>
  change(baseline(), (d) => {
    d.deliverables.push(deliverable({ id: 'td-p', ref: 'TD-P', reportedRag: 'amber' }));
    fn(d);
  });

describe('R5 with no reported status (M1)', () => {
  it('flags a blocked critical dependency when nothing is reported, and the evidence is Red', () => {
    const data = withProvider((d) => {
      d.deliverables[0]!.reportedRag = null;
      d.dependencies.push(dependency('dep-1', 'td-p', 'td-1', { status: 'blocked' }));
    });
    const result = computeAll(data, CLOCK);
    const f = result.findings.find((x) => x.ruleId === 'R5')!;
    expect(f.severity).toBe('critical');
    expect(f.message).toContain('TD-1 has no reported status, but critical dependency');
    expect(f.message).not.toContain('reported Green');
    expect(result.deliverableRag['td-1']).toMatchObject({ reported: null, evidence: 'red' });
  });

  it('still ignores a reported Amber or Red', () => {
    for (const rag of ['amber', 'red'] as const) {
      const data = withProvider((d) => {
        d.deliverables[0]!.reportedRag = rag;
        d.dependencies.push(dependency('dep-1', 'td-p', 'td-1', { status: 'blocked' }));
      });
      expect(computeAll(data, CLOCK).findings.filter((f) => f.ruleId === 'R5')).toEqual([]);
    }
  });

  it('words a late dependency without a need-by date as late, with no day count', () => {
    const data = withProvider((d) => {
      d.dependencies.push(dependency('dep-1', 'td-p', 'td-1', { status: 'late', needBy: null }));
    });
    const f = computeAll(data, CLOCK).findings.find((x) => x.ruleId === 'R5')!;
    expect(f.message).toContain('is late (need-by date not recorded');
    expect(f.message).not.toMatch(/\d+ days? late/);
  });
});

describe('evidence status with open work that has no points (M2)', () => {
  it('does not treat an open item with no points as finished work past the planned end', () => {
    const data = change(baseline(), (d) => {
      d.deliverables[0]!.plannedEnd = '2027-03-01';
      d.workItems.push(openStory('S-4', 'E-1', 'oc-1', { points: null }));
    });
    const rag = computeAll(data, CLOCK).deliverableRag['td-1']!;
    expect(rag.evidence).toBe('red');
    expect(rag.reasons.map((r) => r.code)).toContain('missed-planned-end');
  });

  it('forecasts from the plan, not as complete, when an open item has no points', () => {
    const items = [story('A', 'E', null, { points: 3 }), openStory('B', 'E', null, { points: null })];
    const f = forecastEnd(items, '2027-06-30', CLOCK, '2027-01-04');
    expect(f).toMatchObject({ method: 'planned-fallback', forecastEnd: '2027-06-30' });
    expect(f.explanation).toContain('no story points');
  });
});

describe('Unknown, not Green, around dependencies and due dates (M3)', () => {
  it('names an open critical incoming dependency with no need-by date and reads Unknown', () => {
    const data = withProvider((d) => {
      d.dependencies.push(dependency('dep-1', 'td-p', 'td-1', { title: 'Feed', needBy: null }));
    });
    const rag = computeAll(data, CLOCK).deliverableRag['td-1']!;
    expect(rag.evidence).toBe('unknown');
    const reason = rag.reasons.find((r) => r.code === 'dependency-no-need-by')!;
    expect(reason.message).toContain('“Feed”');
  });

  it('stays Green when the dependency has a date, is not critical, or is delivered', () => {
    for (const p of [{}, { critical: false, needBy: null }, { needBy: null, deliveredOn: '2027-03-01', status: 'delivered' as const }]) {
      const data = withProvider((d) => d.dependencies.push(dependency('dep-1', 'td-p', 'td-1', p)));
      expect(computeAll(data, CLOCK).deliverableRag['td-1']!.evidence).toBe('green');
    }
  });

  it('says how many outcomes have no due date in the Green sentence', () => {
    const data = change(baseline(), (d) => {
      d.outcomes[0]!.dueDate = null;
      d.outcomes[1]!.dueDate = null;
    });
    const rag = computeAll(data, CLOCK).deliverableRag['td-1']!;
    expect(rag.evidence).toBe('green');
    expect(rag.reasons[0]!.message).toContain('2 outcomes have no due date');
  });

  it('leaves the Green sentence alone when every outcome is dated', () => {
    expect(computeAll(baseline(), CLOCK).deliverableRag['td-1']!.reasons[0]!.message).toBe(
      'No critical or high findings, no missed dates and the reported status is current.',
    );
  });
});

describe('incomplete-assessment needs each of its two inputs', () => {
  const codes = (data: PortfolioData) => computeAll(data, CLOCK).deliverableRag['td-1']!.reasons.map((r) => r.code);

  it('fires for a missing planned end alone', () => {
    expect(codes(change(baseline(), (d) => void (d.deliverables[0]!.plannedEnd = null)))).toContain('incomplete-assessment');
  });
  it('fires for a missing risk tier alone', () => {
    expect(codes(change(baseline(), (d) => void (d.deliverables[0]!.riskTier = null)))).toContain('incomplete-assessment');
  });
  it('does not fire when both are known', () => {
    expect(codes(baseline())).not.toContain('incomplete-assessment');
  });
});

describe('forecast throughput guard', () => {
  it('falls back when recent closed items carry no points', () => {
    const recent = Array.from({ length: 5 }, (_, i) => story(`N${i}`, 'E', null, { points: null, resolved: '2027-02-15T09:00:00.000Z' }));
    const older = Array.from({ length: 3 }, (_, i) => story(`O${i}`, 'E', null, { points: 3, resolved: '2027-01-20T09:00:00.000Z' }));
    const f = forecastEnd([...recent, ...older, openStory('C', 'E', null, { points: 10 })], '2027-06-30', CLOCK, '2027-01-04');
    expect(f).toMatchObject({ method: 'planned-fallback', forecastEnd: '2027-06-30' });
    expect(f.explanation).toContain('Too little recent throughput');
  });
});

describe('readiness with no risk tier (S8)', () => {
  it('keeps a failing test Red and Not ready when the tier is missing', () => {
    const data = change(baseline(), (d) => {
      d.deliverables[0]!.riskTier = null;
      d.evidence.find((e) => e.id === 'ev-test')!.result = 'fail';
    });
    const result = computeAll(data, CLOCK);
    expect(result.deliverables['td-1']!.readiness.state).toBe('not-ready');
    expect(result.deliverables['td-1']!.readiness.failing).toEqual(['test-result']);
    expect(result.deliverables['td-1']!.readiness.reasons.map((r) => r.code)).toContain('missing-risk-tier');
    const f = result.findings.find((x) => x.ruleId === 'R13')!;
    expect(f.severity).toBe('critical');
    expect(result.deliverableRag['td-1']!.evidence).toBe('red');
  });

  it('stays Unknown, and names no missing kind, when the tier is missing', () => {
    const data = change(baseline(), (d) => {
      d.deliverables[0]!.riskTier = null;
      d.evidence = d.evidence.filter((e) => e.kind !== 'release-checklist');
    });
    const readiness = computeAll(data, CLOCK).deliverables['td-1']!.readiness;
    expect(readiness.state).toBe('unknown');
    expect(readiness.missing).toEqual([]);
    expect(readiness.held.every((h) => h.state !== 'missing')).toBe(true);
  });

  it('checks no kind that only some tiers require', () => {
    const data = change(baseline(), (d) => {
      d.deliverables[0]!.riskTier = null;
      d.evidence.push(evidence('ev-ctl', 'td-1', 'control-assessment', { result: 'fail' }));
    });
    expect(computeAll(data, CLOCK).deliverables['td-1']!.readiness.failing).toEqual([]);
  });
});
