import { describe, expect, it } from 'vitest';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { buildScopeTree, DEFAULT_SCOPE_ID, deliverablesInScope, isSelectable, ORG_NODES, portfoliosInScope, scopeDepth, scopeParent, scopePath } from './portfolios';

const data = createSyntheticPortfolio();
const tree = buildScopeTree(data.portfolios);
const entry = (id: string) => tree.find((e) => e.id === id)!;

describe('organisation tree and scope', () => {
  it('opens on Risk and Capital Technology, nested under Markets Technology', () => {
    expect(DEFAULT_SCOPE_ID).toBe('risk-capital');
    expect(scopePath(tree, entry('risk-capital'))).toEqual(['Markets Technology', 'Risk and Capital Technology']);
    expect(entry('risk-capital').status).toBe('loaded');
  });

  it('places three portfolios under Risk and Capital and the ledger under Finance Technology', () => {
    expect(data.portfolios.filter((p) => p.functionId === 'risk-capital').map((p) => p.name)).toEqual(['Counterparty & Credit Risk', 'Market Risk & Capital', 'Risk Data Platforms']);
    expect(scopeParent(tree, entry('pf-ledger'))?.id).toBe('finance');
    expect(entry('finance').status).toBe('partial');
    expect(scopeDepth(tree, entry('pf-ccr'))).toBe(2);
  });

  it('lists each child straight after its parent or a sibling', () => {
    tree.forEach((e, i) => {
      if (!e.parentId) return;
      const prev = tree[i - 1]!;
      expect(prev.id === e.parentId || prev.parentId === e.parentId || scopeParent(tree, prev)?.parentId === e.parentId, e.id).toBe(true);
    });
  });

  it('covers every deliverable exactly once across the loaded portfolios', () => {
    const seen = new Map<string, string>();
    for (const p of data.portfolios) for (const id of deliverablesInScope(data, p.id)) {
      expect(seen.has(id), id).toBe(false);
      seen.set(id, p.id);
    }
    expect(seen.size).toBe(data.deliverables.length);
  });

  it('gives each scope the right deliverables', () => {
    expect(deliverablesInScope(data, 'risk-capital').size).toBe(22);
    expect(deliverablesInScope(data, 'markets').size).toBe(22);
    expect(deliverablesInScope(data, 'finance').size).toBe(4);
    expect(deliverablesInScope(data, 'all').size).toBe(26);
    expect([...portfoliosInScope(data, 'risk-capital')].sort()).toEqual(['pf-ccr', 'pf-mrc', 'pf-rdp']);
    expect(deliverablesInScope(data, 'pf-ccr').has('td-1001')).toBe(true);
    expect(deliverablesInScope(data, 'pf-ccr').has('td-2001')).toBe(true);
    expect(deliverablesInScope(data, 'risk-capital').has('td-1012')).toBe(false);
    expect(deliverablesInScope(data, 'services').size).toBe(0);
  });

  it('only lets loaded and partly loaded nodes be chosen', () => {
    expect(isSelectable(entry('pf-mrc'))).toBe(true);
    expect(isSelectable(entry('all'))).toBe(true);
    expect(isSelectable(entry('services'))).toBe(false);
    expect(isSelectable(entry('treasury'))).toBe(false);
  });

  it('gives not-loaded nodes only round placeholder estate figures, never status', () => {
    const notLoaded = tree.filter((n) => n.status === 'not-loaded');
    expect(notLoaded.map((n) => n.id)).toEqual(['services', 'banking', 'treasury', 'enterprise', 'infrastructure', 'shared-data']);
    for (const n of notLoaded) {
      const allowed = ['id', 'name', 'description', 'kind', 'parentId', 'status', 'estate'];
      expect(Object.keys(n).filter((k) => !allowed.includes(k))).toEqual([]);
      expect(n.estate!.projects % 10).toBe(0);
      expect(n.estate!.activeEpics % 100).toBe(0);
    }
    for (const n of tree.filter((x) => x.status !== 'not-loaded')) expect(n.estate, n.id).toBeUndefined();
    for (const n of tree.filter((x) => x.status === 'partial')) expect(n.partialNote).toBeTruthy();
  });

  it('works the load states and notes out from the data, not from configuration', () => {
    expect(ORG_NODES.some((n) => 'status' in n || 'partialNote' in n)).toBe(false);
    expect(Object.fromEntries(tree.filter((e) => e.kind !== 'portfolio').map((e) => [e.id, e.status]))).toEqual({
      markets: 'partial', 'risk-capital': 'loaded', services: 'not-loaded', banking: 'not-loaded', finance: 'partial', treasury: 'not-loaded',
      enterprise: 'not-loaded', infrastructure: 'not-loaded', 'shared-data': 'not-loaded', all: 'partial',
    });
    expect(entry('markets').partialNote).toBe('Only Risk and Capital Technology is loaded in this prototype; trading, pricing and market-data portfolios are not.');
    expect(entry('finance').partialNote).toBe('Only the Finance Ledger portfolio is loaded in this prototype; Treasury & Liquidity Technology is not.');
    expect(entry('all').partialNote).toBe('Covers every loaded portfolio: Risk and Capital Technology and Finance Ledger. The other functions are not loaded in this prototype.');
  });

  it('marks Treasury & Liquidity, and Finance Technology above it, as loaded once its portfolio is in the data (B14)', () => {
    const extended = createSyntheticPortfolio(undefined, { functions: ['treasury'] });
    const t = buildScopeTree(extended.portfolios);
    const e = (id: string) => t.find((x) => x.id === id)!;
    expect(e('treasury').status).toBe('loaded');
    expect(e('treasury').estate).toBeUndefined();
    expect(isSelectable(e('treasury'))).toBe(true);
    expect(e('pf-tlq').parentId).toBe('treasury');
    expect(e('finance').status).toBe('loaded');
    expect(e('finance').partialNote).toBeUndefined();
    expect(e('markets').status).toBe('partial');
    expect(e('all').partialNote).toBe('Covers every loaded portfolio: Risk and Capital Technology and Finance Technology. The other functions are not loaded in this prototype.');
    expect(deliverablesInScope(extended, 'treasury').size).toBe(4);
    expect(deliverablesInScope(extended, 'finance').size).toBe(8);
    expect(deliverablesInScope(extended, 'all').size).toBe(30);
    expect(deliverablesInScope(extended, 'risk-capital').size).toBe(22);
  });
});
