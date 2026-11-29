/**
 * The organisation tree behind the portfolio switcher, and the scope every list
 * screen follows.
 *
 * Functions and sub-functions are configuration (below). Delivery portfolios come
 * from the data (`PortfolioData.portfolios`), each naming its owning node through
 * `functionId`. A node is:
 *   - `loaded`: all of its work is in the data, so choosing it filters the screens;
 *   - `partial`: some of its work is loaded (it filters to that part and says so);
 *   - `not-loaded`: it opens a preview with round PLACEHOLDER estate figures only.
 *     Never RAG, readiness, findings or anything that could pass as computed status.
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
  status: LoadState;
  /** Short reference for data portfolios, e.g. "PF-CCR". */
  ref?: string;
  /** For `partial`: what is and is not loaded, in one sentence. */
  partialNote?: string;
  /** For `not-loaded`: round placeholder figures, never computed. */
  estate?: PortfolioEstate;
}

/** Configured nodes, in display order. Data portfolios are inserted under their `functionId`. */
export const ORG_NODES: readonly ScopeEntry[] = [
  {
    id: 'markets',
    name: 'Markets Technology',
    description: 'Trading, pricing, market-data, risk and capital platforms for the markets business.',
    kind: 'function',
    status: 'partial',
    partialNote: 'Only Risk and Capital Technology is loaded in this prototype; trading, pricing and market-data portfolios are not.',
  },
  {
    id: 'risk-capital',
    name: 'Risk and Capital Technology',
    description: 'Risk and capital technology portfolios: the synthetic book this prototype computes over.',
    kind: 'sub-function',
    parentId: 'markets',
    status: 'loaded',
  },
  {
    id: 'services',
    name: 'Services Technology',
    description: 'Payments, cash management, custody and securities services platforms.',
    kind: 'function',
    status: 'not-loaded',
    estate: { projects: 90, activeEpics: 700 },
  },
  {
    id: 'banking',
    name: 'Banking Technology',
    description: 'Corporate and investment banking, lending and client onboarding platforms.',
    kind: 'function',
    status: 'not-loaded',
    estate: { projects: 150, activeEpics: 1100 },
  },
  {
    id: 'finance',
    name: 'Finance Technology',
    description: 'General ledger, financial reporting, regulatory reporting and treasury platforms.',
    kind: 'function',
    status: 'partial',
    partialNote: 'Only the Finance Ledger portfolio is loaded in this prototype; Treasury & Liquidity Technology is not.',
  },
  {
    id: 'treasury',
    name: 'Treasury & Liquidity Technology',
    description: 'Funding, liquidity and balance-sheet technology programmes.',
    kind: 'sub-function',
    parentId: 'finance',
    status: 'not-loaded',
    estate: { projects: 60, activeEpics: 400 },
  },
  {
    id: 'enterprise',
    name: 'Enterprise Technology',
    description: 'HR, procurement, legal, compliance and workplace systems for the whole firm.',
    kind: 'function',
    status: 'not-loaded',
    estate: { projects: 70, activeEpics: 500 },
  },
  {
    id: 'infrastructure',
    name: 'Infrastructure Technology',
    description: 'Cloud, data centres, networks, security and shared engineering platforms.',
    kind: 'function',
    status: 'not-loaded',
    estate: { projects: 110, activeEpics: 800 },
  },
  {
    id: 'shared-data',
    name: 'Shared Data & Platforms',
    description: 'Data, cloud and engineering platforms used across business lines.',
    kind: 'sub-function',
    parentId: 'infrastructure',
    status: 'not-loaded',
    estate: { projects: 80, activeEpics: 600 },
  },
  {
    id: 'all',
    name: 'All portfolios',
    description: 'Every loaded portfolio together, each programme tagged with its portfolio.',
    kind: 'rollup',
    status: 'partial',
    partialNote: 'Covers every loaded portfolio: Risk and Capital Technology and Finance Ledger. The other functions are not loaded in this prototype.',
  },
];

/** What the app opens on (owner decision, 29 Nov 2026). */
export const DEFAULT_SCOPE_ID = 'risk-capital';

/** The tree in display order: each node followed by its children; data portfolios come after configured children. */
export function buildScopeTree(portfolios: readonly DeliveryPortfolio[]): ScopeEntry[] {
  const fromData: ScopeEntry[] = portfolios.map((p) => ({ id: p.id, ref: p.ref, name: p.name, description: p.description, kind: 'portfolio', parentId: p.functionId, status: 'loaded' }));
  const all = [...ORG_NODES, ...fromData];
  const out: ScopeEntry[] = [];
  const visit = (parentId: string | undefined) => {
    for (const n of all.filter((x) => x.parentId === parentId)) {
      out.push(n);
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
  const pf = portfoliosInScope(data, scopeId);
  const irs = new Set(data.investmentRequests.filter((ir) => pf.has(ir.portfolioId)).map((ir) => ir.id));
  return new Set(data.deliverables.filter((d) => irs.has(d.investmentRequestId)).map((d) => d.id));
}

/** Where the connection plan lives. */
export const CONNECTION_PLAN_HREF = '/about/#plugging-in';
