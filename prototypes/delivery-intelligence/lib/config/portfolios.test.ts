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
    const notLoaded = ORG_NODES.filter((n) => n.status === 'not-loaded');
    expect(notLoaded.length).toBeGreaterThanOrEqual(4);
    for (const n of notLoaded) {
      const allowed = ['id', 'name', 'description', 'kind', 'parentId', 'status', 'estate'];
      expect(Object.keys(n).filter((k) => !allowed.includes(k))).toEqual([]);
      expect(n.estate!.projects % 10).toBe(0);
      expect(n.estate!.activeEpics % 100).toBe(0);
    }
    for (const n of ORG_NODES.filter((x) => x.status === 'partial')) expect(n.partialNote).toBeTruthy();
  });
});
