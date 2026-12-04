/**
 * Adding one function's records to a loaded book (backlog B14). A source hands
 * over only the records the book does not have; merging appends them, so every
 * record already loaded, demo changes included, stays exactly as it is.
 */
import type { PortfolioData } from '@/lib/types';

type Collection = Exclude<keyof PortfolioData, 'meta'>;

export const COLLECTIONS: readonly Collection[] = [
  'portfolios', 'investmentRequests', 'pmNodes', 'deliverables', 'outcomes', 'criteria', 'workItems', 'evidence',
  'raid', 'dependencies', 'milestones', 'hubs', 'pods', 'people', 'agentIdentities', 'sprints', 'pdlcRuns',
];

/** A record's identity: its id, or its key for work items (which the trackers identify by key). Exported for tests. */
export const idOf = (record: object): string => {
  const r = record as { id?: string; key?: string };
  const id = r.id ?? r.key;
  if (!id) throw new Error('A record has neither an id nor a key.');
  return id;
};

/** The records `wider` has and `base` does not, by id, with `wider`'s meta. */
export function portfolioDifference(wider: PortfolioData, base: PortfolioData): PortfolioData {
  const out = { meta: wider.meta } as PortfolioData;
  for (const c of COLLECTIONS) {
    const have = new Set((base[c] as object[]).map(idOf));
    (out as unknown as Record<Collection, object[]>)[c] = (wider[c] as object[]).filter((r) => !have.has(idOf(r)));
  }
  return out;
}

/** `base` with `extra`'s new records appended; a record whose id is already loaded is kept as loaded. Returns `base` itself when nothing is new. */
export function mergePortfolio(base: PortfolioData, extra: PortfolioData): PortfolioData {
  let changed = false;
  const out = { ...base, meta: { ...base.meta, freshness: extra.meta.freshness } } as PortfolioData;
  for (const c of COLLECTIONS) {
    const have = new Set((base[c] as object[]).map(idOf));
    const added = (extra[c] as object[]).filter((r) => !have.has(idOf(r)));
    if (added.length > 0) changed = true;
    (out as unknown as Record<Collection, object[]>)[c] = added.length > 0 ? [...(base[c] as object[]), ...added] : (base[c] as object[]);
  }
  return changed ? out : base;
}
