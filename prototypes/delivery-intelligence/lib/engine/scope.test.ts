import { describe, expect, it } from 'vitest';
import { DEMO_CLOCK } from '@/lib/config/clock';
import { deliverablesInScope } from '@/lib/config/portfolios';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { computeAll } from './index';
import { scopeSnapshot } from './scope';

const data = createSyntheticPortfolio();
const full = computeAll(data, DEMO_CLOCK);
const snap = (id: string) => scopeSnapshot(data, full, deliverablesInScope(data, id), DEMO_CLOCK);

describe('scoped snapshots', () => {
  it('reproduces the full summary for All portfolios', () => {
    expect(snap('all').results.portfolio).toEqual(full.portfolio);
  });

  it('recomputes the headline figures for Risk and Capital Technology', () => {
    const p = snap('risk-capital').results.portfolio;
    expect(p.counts.deliverables).toBe(22);
    expect(p.disagreementDeliverableIds).toHaveLength(5);
    expect(p.disagreementDeliverableIds).not.toContain('td-1012');
  });

  it('adds up: portfolio totals sum to their sub-function, never averaged', () => {
    const parts = ['pf-ccr', 'pf-mrc', 'pf-rdp'].map((id) => snap(id).results.portfolio);
    const whole = snap('risk-capital').results.portfolio;
    expect(parts.reduce((n, p) => n + p.counts.deliverables, 0)).toBe(whole.counts.deliverables);
    expect(parts.reduce((n, p) => n + p.disagreementDeliverableIds.length, 0)).toBe(whole.disagreementDeliverableIds.length);
    for (const k of ['red', 'amber', 'green', 'unknown'] as const) expect(parts.reduce((n, p) => n + p.evidenceRag[k], 0)).toBe(whole.evidenceRag[k]);
    for (const k of ['ready', 'not-ready', 'unknown'] as const) expect(parts.reduce((n, p) => n + p.readiness[k], 0)).toBe(whole.readiness[k]);
  });

  it('never changes a deliverable’s own results', () => {
    const s = snap('pf-ledger');
    expect(s.results.deliverableRag).toBe(full.deliverableRag);
    expect(s.results.deliverables).toBe(full.deliverables);
  });

  it('keeps only the records that hang off the scope, and dependencies with either end in it', () => {
    const s = snap('pf-ledger');
    const ids = s.deliverableIds;
    expect(s.data.deliverables.every((d) => ids.has(d.id))).toBe(true);
    expect(s.results.findings.every((f) => f.deliverableId && ids.has(f.deliverableId))).toBe(true);
    expect(s.data.outcomes.every((o) => ids.has(o.deliverableId))).toBe(true);
    expect(s.data.dependencies.every((x) => ids.has(x.fromDeliverableId) || ids.has(x.toDeliverableId))).toBe(true);
    expect(s.data.dependencies.some((x) => !ids.has(x.fromDeliverableId) || !ids.has(x.toDeliverableId))).toBe(true);
    const epicKeys = new Set(s.data.deliverables.flatMap((d) => d.epicKeys));
    expect(s.data.workItems.filter((w) => w.type === 'epic').every((w) => epicKeys.has(w.key))).toBe(true);
    expect(s.data.portfolios.map((p) => p.id)).toEqual(['pf-ledger']);
  });
});
