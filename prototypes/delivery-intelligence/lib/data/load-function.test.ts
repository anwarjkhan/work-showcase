import { describe, expect, it } from 'vitest';
import { DEMO_CLOCK } from '@/lib/config/clock';
import { computeAll } from '@/lib/engine';
import { createDemoActions } from '@/lib/store/actions';
import { createDemoStore } from '@/lib/store/store';
import type { PortfolioData } from '@/lib/types';
import { COLLECTIONS, idOf, mergePortfolio, portfolioDifference } from './merge';
import { deliverableStaticParams } from './bundle';
import { syntheticBundle } from './bundle-synthetic';
import { createSyntheticPortfolio, SYNTHETIC_LOADABLE_FUNCTIONS } from './synthetic';

// Backlog B14: a function the default book leaves out, loaded through the data source.
const base = createSyntheticPortfolio();
const wider = createSyntheticPortfolio(undefined, { functions: ['treasury'] });
const ids = (rows: readonly object[]) => rows.map(idOf);

describe('the synthetic source can add Treasury & Liquidity on request', () => {
  it('offers Treasury & Liquidity and leaves it out of the default book', () => {
    expect(SYNTHETIC_LOADABLE_FUNCTIONS).toEqual(['treasury']);
    expect(base.portfolios.some((p) => p.functionId === 'treasury')).toBe(false);
    expect(wider.portfolios.filter((p) => p.functionId === 'treasury').map((p) => p.ref)).toEqual(['PF-TLQ']);
  });

  it('leaves every default record exactly as it is when the function is included', () => {
    for (const c of COLLECTIONS) {
      const byId = new Map((wider[c] as object[]).map((r) => [idOf(r), r]));
      for (const r of base[c] as object[]) expect(byId.get(idOf(r)), `${c} ${idOf(r)}`).toEqual(r);
    }
  });

  it('gives Treasury a complete slice: portfolio, request, programme, four deliverables and their records', () => {
    const slice = syntheticBundle().loadFunction!('treasury');
    expect(ids(slice.deliverables)).toEqual(['td-3001', 'td-3002', 'td-3003', 'td-3004']);
    expect(ids(slice.investmentRequests)).toEqual(['ir-tlq']);
    expect(slice.pmNodes.map((n) => n.ref)).toEqual(['PG-TLQ', 'PJ-TLQ-01', 'PJ-TLQ-02']);
    for (const c of ['outcomes', 'criteria', 'workItems', 'evidence', 'raid', 'milestones', 'pdlcRuns'] as const) expect(slice[c].length, c).toBeGreaterThan(0);
    // It brings no people, pods or hubs of its own, and no dependency on the default book.
    for (const c of ['hubs', 'pods', 'people', 'agentIdentities', 'sprints', 'dependencies'] as const) expect(slice[c], c).toEqual([]);
    // Every record points inside the slice or at shared reference data.
    const deliverables = new Set(ids(slice.deliverables));
    for (const c of ['outcomes', 'raid', 'milestones', 'pdlcRuns'] as const) for (const r of slice[c]) expect(deliverables.has(r.deliverableId), `${c} ${r.id}`).toBe(true);
  });

  it('keeps the default deliverables’ own results unchanged once Treasury is in the book', () => {
    const before = computeAll(base, DEMO_CLOCK);
    const after = computeAll(wider, DEMO_CLOCK);
    for (const d of base.deliverables) {
      expect(after.deliverables[d.id], d.id).toEqual(before.deliverables[d.id]);
      expect(after.deliverableRag[d.id], d.id).toEqual(before.deliverableRag[d.id]);
    }
    for (const d of ['td-3001', 'td-3002', 'td-3003', 'td-3004']) expect(after.deliverables[d], d).toBeDefined();
  });

  it('builds a page for every deliverable a function could add', () => {
    const params = deliverableStaticParams().map((p) => p.id);
    expect(params).toEqual(expect.arrayContaining(['td-1001', 'td-3001', 'td-3004']));
    expect(new Set(params).size).toBe(params.length);
  });
});

describe('merging a slice', () => {
  it('rebuilds the wider book from the default one plus the difference', () => {
    const merged = mergePortfolio(base, portfolioDifference(wider, base));
    for (const c of COLLECTIONS) expect(ids(merged[c] as object[]).sort(), c).toEqual(ids(wider[c] as object[]).sort());
  });

  it('keeps a loaded record as loaded, demo changes included, and returns the book itself when nothing is new', () => {
    const edited: PortfolioData = { ...base, deliverables: base.deliverables.map((d, i) => (i === 0 ? { ...d, title: 'Changed in the demo' } : d)) };
    const merged = mergePortfolio(edited, wider);
    expect(merged.deliverables[0]!.title).toBe('Changed in the demo');
    expect(mergePortfolio(wider, base)).toBe(wider);
  });
});

describe('loading a function in the demo store', () => {
  it('adds Treasury, shows it, and Reset demo unloads it', () => {
    const store = createDemoStore(syntheticBundle());
    const actions = createDemoActions(store);
    expect(store.canLoadFunction('treasury')).toBe(true);
    expect(store.unloadedFunctionOf('td-3002')).toEqual({ functionId: 'treasury', ref: 'TD-3002' });
    expect(store.unloadedFunctionOf('td-1001')).toBeNull();
    expect(actions.setScope('treasury').ok).toBe(false);

    expect(actions.loadFunction('treasury')).toEqual({ ok: true, value: undefined });
    const s = store.getState();
    expect(s.scopeId).toBe('treasury');
    expect(s.data.deliverables).toHaveLength(30);
    expect(s.results.deliverables['td-3001']).toBeDefined();
    expect(store.canLoadFunction('treasury')).toBe(false);
    expect(store.unloadedFunctionOf('td-3002')).toBeNull();
    expect(actions.loadFunction('treasury').ok).toBe(false);

    store.reset();
    expect(store.getState().data.deliverables).toHaveLength(26);
    expect(store.getState().scopeId).toBe('risk-capital');
    expect(store.canLoadFunction('treasury')).toBe(true);
  });

  it('refuses a function the source does not hold, or one already loaded', () => {
    const actions = createDemoActions(createDemoStore(syntheticBundle()));
    expect(actions.loadFunction('services')).toEqual({ ok: false, reason: 'The data source cannot load Services Technology.' });
    expect(actions.loadFunction('finance')).toEqual({ ok: false, reason: 'Finance Technology is already loaded.' });
    expect(actions.loadFunction('nowhere').ok).toBe(false);
  });
});
