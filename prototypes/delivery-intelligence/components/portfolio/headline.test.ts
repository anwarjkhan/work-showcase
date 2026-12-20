import { describe, expect, it } from 'vitest';
import { computeAll } from '@/lib/engine';
import { sparseBook } from '@/lib/engine/sparse-fixture';
import { baseline, change, CLOCK, deliverable } from '@/lib/engine/test-fixtures';
import { buildPortfolioView } from './model';

/** Every report present, but the second deliverable has no work or evidence, so its evidence is Unknown. */
function allReportedOneUnknown() {
  return change(baseline(), (d) => {
    d.deliverables.push(deliverable({ id: 'td-2', ref: 'TD-2', epicKeys: [] }));
  });
}

describe('portfolio headline', () => {
  it('keeps the original wording when every reported status is present, even if evidence is unknown', () => {
    const data = allReportedOneUnknown();
    const result = computeAll(data, CLOCK);
    expect(result.deliverableRag['td-2']!.evidence).toBe('unknown');
    expect(buildPortfolioView(data, result).headline).toBe('Reported and evidence-based status agree on all 2 deliverables.');
  });

  it('keeps the original disagreement wording when every report is present and some evidence is unknown', () => {
    const data = allReportedOneUnknown();
    data.evidence.find((e) => e.id === 'ev-test')!.result = 'fail';
    expect(buildPortfolioView(data, computeAll(data, CLOCK)).headline).toBe('1 of 2 deliverables are reported Green where the evidence says otherwise.');
  });

  it('uses the comparison wording only when a reported status is missing', () => {
    const data = allReportedOneUnknown();
    data.deliverables[1]!.reportedRag = null;
    const view = buildPortfolioView(data, computeAll(data, CLOCK));
    expect(view.headline).toBe('Of 2 deliverables, 1 can be compared. 0 show a disagreement.');
  });

  it('says nothing can be compared when no report is present', () => {
    const data = sparseBook();
    expect(buildPortfolioView(data, computeAll(data, CLOCK)).headline).toBe('No deliverables have both a reported status and enough evidence for comparison.');
  });
});
