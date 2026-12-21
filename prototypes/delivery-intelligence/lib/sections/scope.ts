/**
 * Pure helpers that join the visibility rule to the book (work packet 32, sections 4 and 6).
 *
 * Nothing here is React. The hooks, the store and `npm run slides` all use these,
 * so every place that asks "what may this show?" asks the same way.
 *
 * Hiding is not access control: hidden code and data still ship in the files.
 */
import type { SwitchTable } from '@/lib/config/section-switches';
import type { SectionId } from '@/lib/config/sections';
import { deliverablesInScope, portfoliosInScope } from '@/lib/config/portfolios';
import type { PortfolioData } from '@/lib/types';
import { evaluateSection, type SectionView, type Viewer } from './evaluate';

/** What the build decided: the switches and who is looking. */
export interface SectionsConfig {
  switches: SwitchTable;
  viewer: Viewer;
}

type BookShape = Pick<PortfolioData, 'portfolios' | 'investmentRequests' | 'deliverables'>;

export interface ScopeFacts {
  portfolios: string[];
  hasUnassigned: boolean;
}

const ownerCache = new WeakMap<object, Map<string, string | null>>();

/** Deliverable id -> delivery portfolio id (null when it belongs to no portfolio). Cached per book. */
export function deliverablePortfolios(data: Pick<PortfolioData, 'investmentRequests' | 'deliverables'>): ReadonlyMap<string, string | null> {
  const hit = ownerCache.get(data.deliverables);
  if (hit) return hit;
  const byIr = new Map(data.investmentRequests.map((ir) => [ir.id, ir.portfolioId]));
  const map = new Map<string, string | null>(data.deliverables.map((d) => [d.id, d.investmentRequestId ? (byIr.get(d.investmentRequestId) ?? null) : null]));
  ownerCache.set(data.deliverables, map);
  return map;
}

/** The delivery portfolio a deliverable belongs to, or null. Unknown ids give null too. */
export function portfolioOfDeliverable(data: Pick<PortfolioData, 'investmentRequests' | 'deliverables'>, deliverableId: string): string | null {
  return deliverablePortfolios(data).get(deliverableId) ?? null;
}

/** Portfolios (sorted) and the unassigned flag of a scope. Unassigned deliverables are only ever in the scope `all`. */
export function scopeFacts(data: BookShape, scopeId: string): ScopeFacts {
  const portfolios = [...portfoliosInScope(data, scopeId)].sort();
  const owners = deliverablePortfolios(data);
  const hasUnassigned = scopeId === 'all' && [...owners.values()].some((p) => p === null);
  return { portfolios, hasUnassigned };
}

/** The whole loaded book as one scope. */
export const bookFacts = (data: BookShape): ScopeFacts => scopeFacts(data, 'all');

/** The facts for one deliverable: its own portfolio, or none (then it counts as unassigned). */
export function deliverableFacts(data: BookShape, deliverableId: string): ScopeFacts {
  const pf = portfolioOfDeliverable(data, deliverableId);
  return pf ? { portfolios: [pf], hasUnassigned: false } : { portfolios: [], hasUnassigned: true };
}

const viewCache = new WeakMap<SwitchTable, Map<string, SectionView>>();

/** `evaluateSection` with a cache, so the same question is answered once. */
export function evaluateFacts(id: SectionId, config: SectionsConfig, facts: ScopeFacts): SectionView {
  let byKey = viewCache.get(config.switches);
  if (!byKey) viewCache.set(config.switches, (byKey = new Map()));
  const key = `${id}|${config.viewer.previews ? 1 : 0}|${facts.hasUnassigned ? 1 : 0}|${facts.portfolios.join(',')}`;
  let view = byKey.get(key);
  if (!view) byKey.set(key, (view = evaluateSection(id, config.switches, config.viewer, facts.portfolios, facts.hasUnassigned)));
  return view;
}

export const evaluateInScope = (id: SectionId, config: SectionsConfig, data: BookShape, scopeId: string): SectionView => evaluateFacts(id, config, scopeFacts(data, scopeId));
export const evaluateForBook = (id: SectionId, config: SectionsConfig, data: BookShape): SectionView => evaluateFacts(id, config, bookFacts(data));
export const evaluateForDeliverable = (id: SectionId, config: SectionsConfig, data: BookShape, deliverableId: string): SectionView => evaluateFacts(id, config, deliverableFacts(data, deliverableId));

/** True when the deliverable may be shown by the section (its portfolio is included, or it has none and unassigned are included). */
export function deliverableIncluded(data: BookShape, view: SectionView, deliverableId: string): boolean {
  if (!view.visible) return false;
  const pf = portfolioOfDeliverable(data, deliverableId);
  return pf ? view.included.has(pf) : view.includesUnassigned;
}

/**
 * Deliverable ids a scope covers, narrowed to what the section includes. With nothing left out
 * this is exactly `deliverablesInScope` (the same set, so nothing changes with every switch on).
 */
export function deliverableIdsFor(data: BookShape, scopeId: string, view: SectionView | null): ReadonlySet<string> {
  const base = deliverablesInScope(data, scopeId);
  if (!view) return base;
  if (!view.visible) return new Set();
  if (view.leftOut.size === 0 && (view.includesUnassigned || !scopeFacts(data, scopeId).hasUnassigned)) return base;
  return new Set([...base].filter((id) => deliverableIncluded(data, view, id)));
}

/** The deliverables of the whole book that every one of the entries includes. */
export function bookIdsFor(data: BookShape, config: SectionsConfig, ids: readonly SectionId[]): ReadonlySet<string> {
  const views = ids.map((id) => evaluateForBook(id, config, data));
  return new Set(data.deliverables.filter((d) => views.every((v) => deliverableIncluded(data, v, d.id))).map((d) => d.id));
}

/** A stable key for a view: what it includes, so cached snapshots never collide. */
export function viewKey(view: SectionView | null): string {
  if (!view) return '';
  return `${view.visible ? 1 : 0}:${[...view.included].sort().join(',')}:${view.includesUnassigned ? 1 : 0}`;
}

/** Names for the "Leaves out" note: portfolio names, then "deliverables in no portfolio" when those are left out. */
export function leftOutNames(data: Pick<PortfolioData, 'portfolios'>, view: SectionView, scopeHasUnassigned: boolean): string[] {
  const names = data.portfolios.filter((p) => view.leftOut.has(p.id)).map((p) => p.name);
  if (scopeHasUnassigned && !view.includesUnassigned) names.push('deliverables in no portfolio');
  return names;
}
