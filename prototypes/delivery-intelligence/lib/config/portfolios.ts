/**
 * The organisation tree behind the portfolio switcher, and the scope every list
 * screen follows.
 *
 * Functions and sub-functions are configuration (below). Delivery portfolios come
 * from the data (`PortfolioData.portfolios`), each naming its owning node through
 * `functionId`. A node's load state is worked out from the data, never configured:
 *   - `loaded`: all of its work is in the data, so choosing it filters the screens;
 *   - `partial`: some of its work is loaded (it filters to that part and says so);
 *   - `not-loaded`: it opens a preview with round PLACEHOLDER estate figures only.
 *     Never RAG, readiness, findings or anything that could pass as computed status.
 * So when a data source loads another function's portfolios (backlog B14), its
 * node and every node above it change state, and the notes say so, by themselves.
 * Replace names and figures after import (design section 17).
 */
import type { DeliveryPortfolio, PortfolioData } from '@/lib/types';

export type ScopeKind = 'function' | 'sub-function' | 'portfolio' | 'rollup';
export type LoadState = 'loaded' | 'partial' | 'not-loaded';

export interface PortfolioEstate {
  /** Projects on the standard templates. Placeholder. */
  projects: number;
  /** Active Epics. Placeholder. */
  activeEpics: number;
}

export interface ScopeEntry {
  id: string;
  name: string;
  description: string;
  kind: ScopeKind;
  /** Parent node; absent at the top level. */
  parentId?: string;
  /** Worked out from the data by `buildScopeTree`. */
  status: LoadState;
  /** Short reference for data portfolios, e.g. "PF-CCR". */
  ref?: string;
  /** For `partial`: what is and is not loaded, in one sentence. Worked out from the data. */
  partialNote?: string;
  /** For `not-loaded`: round placeholder figures, never computed. */
  estate?: PortfolioEstate;
}

/** A configured node: no load state, which comes from the data. */
export interface OrgNode extends Omit<ScopeEntry, 'status' | 'partialNote'> {
  /** Work under this node that the tree does not model, e.g. "trading, pricing and market-data portfolios". Keeps the node partly loaded at most. */
  others?: string;
}

/** Configured nodes, in display order. Data portfolios are inserted under their `functionId`. */
export const ORG_NODES: readonly OrgNode[] = [
  {
    id: 'markets',
    name: 'Markets Technology',
    description: 'Trading, pricing, market-data, risk and capital platforms for the markets business.',
    kind: 'function',
    others: 'trading, pricing and market-data portfolios',
  },
  {
    id: 'risk-capital',
    name: 'Risk and Capital Technology',
    description: 'Risk and capital technology portfolios: the synthetic book this prototype computes over.',
    kind: 'sub-function',
    parentId: 'markets',
  },
  {
    id: 'services',
    name: 'Services Technology',
    description: 'Payments, cash management, custody and securities services platforms.',
    kind: 'function',
    estate: { projects: 90, activeEpics: 700 },
  },
  {
    id: 'banking',
    name: 'Banking Technology',
    description: 'Corporate and investment banking, lending and client onboarding platforms.',
    kind: 'function',
    estate: { projects: 150, activeEpics: 1100 },
  },
  {
    id: 'finance',
    name: 'Finance Technology',
    description: 'General ledger, financial reporting, regulatory reporting and treasury platforms.',
    kind: 'function',
  },
  {
    id: 'treasury',
    name: 'Treasury & Liquidity Technology',
    description: 'Funding, liquidity and balance-sheet technology programmes.',
    kind: 'sub-function',
    parentId: 'finance',
    estate: { projects: 60, activeEpics: 400 },
  },
  {
    id: 'enterprise',
    name: 'Enterprise Technology',
    description: 'HR, procurement, legal, compliance and workplace systems for the whole firm.',
    kind: 'function',
    estate: { projects: 70, activeEpics: 500 },
  },
  {
    id: 'infrastructure',
    name: 'Infrastructure Technology',
    description: 'Cloud, data centres, networks, security and shared engineering platforms.',
    kind: 'function',
    estate: { projects: 110, activeEpics: 800 },
  },
  {
    id: 'shared-data',
    name: 'Shared Data & Platforms',
    description: 'Data, cloud and engineering platforms used across business lines.',
    kind: 'sub-function',
    parentId: 'infrastructure',
    estate: { projects: 80, activeEpics: 600 },
  },
  {
    id: 'all',
    name: 'All portfolios',
    description: 'Every loaded portfolio together, each programme tagged with its portfolio.',
    kind: 'rollup',
  },
];

/** What the app opens on (owner decision, 29 Nov 2026). */
export const DEFAULT_SCOPE_ID = 'risk-capital';

/** "A", "A and B", "A, B and C". */
function listOf(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The tree in display order: each node followed by its children; data portfolios come after configured children. Load states and notes come from `portfolios`. */
export function buildScopeTree(portfolios: readonly DeliveryPortfolio[]): ScopeEntry[] {
  const fromData: OrgNode[] = portfolios.map((p) => ({ id: p.id, ref: p.ref, name: p.name, description: p.description, kind: 'portfolio', parentId: p.functionId }));
  const nodes = [...ORG_NODES, ...fromData];
  const childrenOf = (id: string | undefined) => nodes.filter((x) => x.parentId === id && x.kind !== 'rollup');

  const states = new Map<string, LoadState>();
  const stateOf = (n: OrgNode): LoadState => {
    const known = states.get(n.id);
    if (known) return known;
    let state: LoadState;
    if (n.kind === 'portfolio') state = 'loaded';
    else {
      const kids = n.kind === 'rollup' ? childrenOf(undefined) : childrenOf(n.id);
      const kidStates = kids.map(stateOf);
      if (!kidStates.some((k) => k !== 'not-loaded')) state = 'not-loaded';
      else state = !n.others && kidStates.every((k) => k === 'loaded') ? 'loaded' : 'partial';
    }
    states.set(n.id, state);
    return state;
  };

  // The loaded parts below a node, at the highest level that is wholly loaded.
  const loadedParts = (n: OrgNode, bare: boolean): string[] =>
    (n.kind === 'rollup' ? childrenOf(undefined) : childrenOf(n.id)).flatMap((c) => {
      const st = stateOf(c);
      if (st === 'loaded') return [c.kind === 'portfolio' && !bare ? `the ${c.name} portfolio` : c.name];
      return st === 'partial' ? loadedParts(c, bare) : [];
    });

  const noteOf = (n: OrgNode): string | undefined => {
    if (stateOf(n) !== 'partial') return undefined;
    if (n.kind === 'rollup') return `Covers every loaded portfolio: ${listOf(loadedParts(n, true))}. The other functions are not loaded in this prototype.`;
    const loaded = loadedParts(n, false);
    const missing = [...childrenOf(n.id).filter((c) => stateOf(c) === 'not-loaded').map((c) => c.name), ...(n.others ? [n.others] : [])];
    return `Only ${listOf(loaded)} ${loaded.length > 1 ? 'are' : 'is'} loaded in this prototype; ${listOf(missing)} ${missing.length > 1 || n.others ? 'are' : 'is'} not.`;
  };

  const out: ScopeEntry[] = [];
  const visit = (parentId: string | undefined) => {
    for (const n of nodes.filter((x) => x.parentId === parentId)) {
      // Placeholder estate figures belong to the preview of a node that is not loaded, and only there.
      const { others: _others, estate, ...entry } = n;
      const status = stateOf(n);
      const partialNote = noteOf(n);
      out.push({ ...entry, status, ...(partialNote ? { partialNote } : {}), ...(status === 'not-loaded' && estate ? { estate } : {}) });
      visit(n.id);
    }
  };
  visit(undefined);
  return out;
}

export function scopeParent(tree: readonly ScopeEntry[], e: ScopeEntry): ScopeEntry | undefined {
  return e.parentId ? tree.find((x) => x.id === e.parentId) : undefined;
}

/** Depth in the tree: 0 at the top level. */
export function scopeDepth(tree: readonly ScopeEntry[], e: ScopeEntry): number {
  let depth = 0;
  for (let p = scopeParent(tree, e); p; p = scopeParent(tree, p)) depth += 1;
  return depth;
}

/** Names from the top of the tree down to the entry, e.g. ["Markets Technology", "Risk and Capital Technology"]. */
export function scopePath(tree: readonly ScopeEntry[], e: ScopeEntry): string[] {
  const names: string[] = [];
  for (let n: ScopeEntry | undefined = e; n; n = scopeParent(tree, n)) names.unshift(n.name);
  return names;
}

/** True when choosing the entry filters the screens (rather than opening a preview). */
export const isSelectable = (e: ScopeEntry): boolean => e.status !== 'not-loaded';

/** Data portfolio ids covered by a scope: the portfolio itself, or every portfolio below the node. `all` covers every one. */
export function portfoliosInScope(data: Pick<PortfolioData, 'portfolios'>, scopeId: string): Set<string> {
  if (scopeId === 'all') return new Set(data.portfolios.map((p) => p.id));
  const tree = buildScopeTree(data.portfolios);
  const below = (id: string): boolean => {
    if (id === scopeId) return true;
    const e = tree.find((x) => x.id === id);
    return e?.parentId ? below(e.parentId) : false;
  };
  return new Set(data.portfolios.filter((p) => below(p.id)).map((p) => p.id));
}

/** Deliverable ids in a scope, through each deliverable's investment request. */
export function deliverablesInScope(data: Pick<PortfolioData, 'portfolios' | 'investmentRequests' | 'deliverables'>, scopeId: string): Set<string> {
  if (scopeId === 'all') return new Set(data.deliverables.map((d) => d.id));
  const pf = portfoliosInScope(data, scopeId);
  const irs = new Set(data.investmentRequests.filter((ir) => pf.has(ir.portfolioId)).map((ir) => ir.id));
  return new Set(data.deliverables.filter((d) => d.investmentRequestId !== null && irs.has(d.investmentRequestId)).map((d) => d.id));
}

/** Where the connection plan lives. */
export const CONNECTION_PLAN_HREF = '/about/#plugging-in';
