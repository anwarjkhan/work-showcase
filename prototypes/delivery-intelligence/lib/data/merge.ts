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

type Collections = Record<Collection, object[]>;
const REFERENCE_COLLECTIONS: readonly Collection[] = ['hubs', 'pods', 'people', 'agentIdentities', 'sprints'];

/** Every string value in a record, with how often each occurs. */
function stringCounts(record: unknown, into: Map<string, number>, sign = 1): void {
  if (typeof record === 'string') into.set(record, (into.get(record) ?? 0) + sign);
  else if (Array.isArray(record)) for (const v of record) stringCounts(v, into, sign);
  else if (record && typeof record === 'object') for (const v of Object.values(record)) stringCounts(v, into, sign);
}
const stringSet = (records: Iterable<unknown>): Set<string> => {
  const m = new Map<string, number>();
  for (const r of records) stringCounts(r, m);
  return new Set(m.keys());
};

/**
 * The inverse of `portfolioDifference` for held-back functions: splits `full` into
 * the book without `functionIds` and one slice per function.
 *
 * Membership cascades from the portfolios whose `functionId` is listed: their
 * investment requests, PM nodes and deliverables, then everything that hangs off
 * those deliverables (outcomes, criteria, work items by deliverable, Epic key or
 * outcome, evidence, RAID, dependencies at either end, milestones, PDLC runs).
 * A reference record (hub, pod, person, agent identity, sprint) goes with a
 * function only when nothing outside that function's records refers to its id.
 * A record two functions both own goes with the first listed. Array order is kept.
 *
 * A dependency whose two ends are both held-back deliverables goes with the
 * function that owns its `from` end. A dependency from a base deliverable to a
 * held-back one stays in the base; its reference dangles until the function
 * loads, as R14-style references already may.
 *
 * Each slice has `full`'s meta, as `portfolioDifference` gives. The base has
 * `full`'s meta with each freshness `recordCount` reduced by the records removed
 * from that system (portfolio-system: deliverables, PM nodes, requests;
 * work-tracker: work items and RAID; every other system: its evidence).
 */
export function splitFunctions(full: PortfolioData, functionIds: readonly string[]): { base: PortfolioData; slices: Record<string, PortfolioData> } {
  const src = full as unknown as Collections;
  const owner = new Map<object, string>(); // record -> function id
  const claim = (records: object[], f: string, test: (r: never) => boolean) => {
    for (const r of records) if (!owner.has(r) && test(r as never)) owner.set(r, f);
  };

  for (const f of functionIds) {
    const portfolios = new Set(full.portfolios.filter((p) => p.functionId === f).map((p) => p.id));
    claim(src.portfolios, f, (r: { id: string }) => portfolios.has(r.id));
    const requests = new Set(full.investmentRequests.filter((r) => portfolios.has(r.portfolioId)).map((r) => r.id));
    claim(src.investmentRequests, f, (r: { id: string }) => requests.has(r.id));
    claim(src.pmNodes, f, (r: { investmentRequestId: string }) => requests.has(r.investmentRequestId));
    claim(src.deliverables, f, (r: { investmentRequestId: string }) => requests.has(r.investmentRequestId));
    const mine = full.deliverables.filter((d) => owner.get(d) === f);
    const deliverables = new Set(mine.map((d) => d.id));
    const epics = new Set(mine.flatMap((d) => d.epicKeys));
    claim(src.outcomes, f, (r: { deliverableId: string }) => deliverables.has(r.deliverableId));
    const outcomes = new Set(full.outcomes.filter((o) => owner.get(o) === f).map((o) => o.id));
    claim(src.criteria, f, (r: { outcomeId: string }) => outcomes.has(r.outcomeId));
    claim(src.workItems, f, (r: { key: string; deliverableId: string | null; epicKey: string | null; outcomeId: string | null }) =>
      (r.deliverableId !== null && deliverables.has(r.deliverableId)) || epics.has(r.key) || (r.epicKey !== null && epics.has(r.epicKey)) || (r.outcomeId !== null && outcomes.has(r.outcomeId)));
    claim(src.evidence, f, (r: { deliverableId: string }) => deliverables.has(r.deliverableId));
    claim(src.raid, f, (r: { deliverableId: string }) => deliverables.has(r.deliverableId));
    claim(src.milestones, f, (r: { deliverableId: string }) => deliverables.has(r.deliverableId));
    claim(src.pdlcRuns, f, (r: { deliverableId: string }) => deliverables.has(r.deliverableId));
  }

  // A dependency goes with a function only when both its ends are held-back
  // deliverables (the one at its `from` end owns it). One that reaches from the
  // base into a held-back deliverable stays in the base, and its reference dangles
  // until the function loads, as R14-style references already may.
  const deliverableOwner = new Map(full.deliverables.filter((d) => owner.has(d)).map((d) => [d.id, owner.get(d)!]));
  for (const d of full.dependencies) {
    const from = deliverableOwner.get(d.fromDeliverableId);
    if (from !== undefined && deliverableOwner.has(d.toDeliverableId)) owner.set(d, from);
  }

  // Reference records: with a function only when no record outside it refers to them.
  const isReference = (c: Collection) => REFERENCE_COLLECTIONS.includes(c);
  const strings = new Map<string, Set<string>>(functionIds.map((f) => [f, stringSet(COLLECTIONS.filter((c) => !isReference(c)).flatMap((c) => src[c]).filter((r) => owner.get(r) === f))]));
  const candidate = new Map<object, string>();
  for (const c of REFERENCE_COLLECTIONS) {
    for (const r of src[c]) {
      const id = idOf(r);
      const using = functionIds.filter((f) => strings.get(f)!.has(id));
      if (using.length === 1) candidate.set(r, using[0]!);
    }
  }
  // Everything that stays in the base counts as a reference to what it names.
  const pool = new Map<string, number>();
  for (const c of COLLECTIONS) for (const r of src[c]) if (!owner.has(r) && !candidate.has(r)) stringCounts(r, pool);
  for (let changed = true; changed; ) {
    changed = false;
    for (const [r] of candidate) {
      if ((pool.get(idOf(r)) ?? 0) > 0) {
        candidate.delete(r);
        stringCounts(r, pool);
        changed = true;
      }
    }
  }
  for (const [r, f] of candidate) owner.set(r, f);

  const base = { meta: full.meta } as PortfolioData;
  const slices: Record<string, PortfolioData> = Object.fromEntries(functionIds.map((f) => [f, { meta: full.meta } as PortfolioData]));
  const removed = new Map<string, number>();
  const bump = (system: string, n = 1) => removed.set(system, (removed.get(system) ?? 0) + n);
  for (const c of COLLECTIONS) {
    (base as unknown as Collections)[c] = src[c].filter((r) => !owner.has(r));
    for (const f of functionIds) (slices[f] as unknown as Collections)[c] = src[c].filter((r) => owner.get(r) === f);
    const gone = src[c].filter((r) => owner.has(r));
    if (c === 'deliverables' || c === 'pmNodes' || c === 'investmentRequests') bump('portfolio-system', gone.length);
    if (c === 'workItems' || c === 'raid') bump('work-tracker', gone.length);
    if (c === 'evidence') for (const e of gone as Array<{ source: string }>) bump(e.source);
  }
  // Follows the synthetic generator's counting rule (lib/data/synthetic/index.ts); see the docstring.
  base.meta = { ...full.meta, freshness: full.meta.freshness.map((s) => ({ ...s, recordCount: Math.max(0, s.recordCount - (removed.get(s.system) ?? 0)) })) };
  return { base, slices };
}
