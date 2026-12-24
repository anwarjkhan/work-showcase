/** An issue as a finding names it. A deliverable also has its Deliverable ID. */
export interface Item {
  id: number;
  key: string;
  ref?: string;
}
/** One record the app shows now, from one guarded table, with the Jira issue behind it. */
export interface StoredRecord extends Item {
  table: string;
  /** When raw holds its issue as deleted. */
  deletedAt: string | null;
  /** The deliverables and outcomes it cannot exist without, as record ids (`jira-` and the issue id). */
  parents: string[];
  project?: string;
  payload?: unknown;
}
/** The records of one table that leave only because a record they need leaves. */
export interface Dependent {
  ofId: number;
  ofKey: string;
  table: string;
  issueIds: number[];
  issueKeys: string[];
}
export interface TableLoss {
  table: string;
  /** The live records the limit is measured against: neither deleted nor leaving with another record. */
  live: number;
  /** The records that leave on their own. Only these count towards the limit. */
  retired: Item[];
  /** The records of the table before the run: those whose issue this run deleted count, those deleted by an earlier run do not. */
  before: number;
}
/** The part of a finding that a person confirms. */
export interface Listing {
  code: string;
  project?: string;
  table?: string;
  issueIds?: number[];
  issueKeys?: string[];
  dependents?: Dependent[];
}

/** Only these are needed by other records. */
const parentTables = new Set(['deliverable', 'outcome']);

/**
 * Sorts the records that leave. A record that leaves because a deliverable or outcome it needs leaves, or was
 * deleted in Jira, is a dependent: it is named under the highest such record and does not count, on either side
 * of the limit. Every other record that leaves counts for its own table.
 *
 * `deletedNow` names the issues that this run marked deleted (a reconcile does so before classifying): they were live
 * before the run, so they count in `before`. `gone` holds the issues deleted in Jira, by record id. Without `isKept` (before anything is normalised), every
 * live record is taken to stay unless a record it needs is gone.
 */
export function classify(
  records: readonly StoredRecord[],
  gone: ReadonlyMap<string, Item>,
  isKept?: (record: StoredRecord) => boolean,
  deletedNow: ReadonlySet<number> = new Set(),
) {
  const recordId = (r: StoredRecord) => 'jira-' + r.id;
  const parents = new Map(records.filter((r) => parentTables.has(r.table)).map((r) => [recordId(r), r]));
  const deleted = (r: StoredRecord) => !!r.deletedAt || gone.has(recordId(r));
  const memo = new Map<StoredRecord, Item[]>();
  /** The highest records that leave and that this one needs. Empty when all that it needs stays. */
  function rootsOf(r: StoredRecord): Item[] {
    const known = memo.get(r);
    if (known) return known;
    const roots = new Map<number, Item>();
    for (const id of r.parents) {
      const lost = gone.get(id);
      const parent = parents.get(id);
      if (lost) roots.set(lost.id, lost);
      else if (parent && leaves(parent)) {
        const above = rootsOf(parent);
        for (const root of above.length ? above : [parent]) roots.set(root.id, root);
      }
    }
    const result = [...roots.values()].map(({ id, key, ref }) => (ref === undefined ? { id, key } : { id, key, ref }));
    memo.set(r, result);
    return result;
  }
  function leaves(r: StoredRecord) {
    return deleted(r) || (isKept ? !isKept(r) : rootsOf(r).length > 0);
  }
  const tables: TableLoss[] = [];
  const dependents: Dependent[] = [];
  for (const table of new Set(records.map((r) => r.table))) {
    let live = 0;
    const retired: Item[] = [];
    for (const r of records) {
      if (r.table !== table || deleted(r)) continue;
      const roots = leaves(r) ? rootsOf(r) : [];
      if (!leaves(r) || !roots.length) live++;
      if (leaves(r) && !roots.length) retired.push(r.ref === undefined ? { id: r.id, key: r.key } : { id: r.id, key: r.key, ref: r.ref });
      for (const root of roots) {
        let entry = dependents.find((d) => d.ofId === root.id && d.table === table);
        if (!entry) dependents.push((entry = { ofId: root.id, ofKey: root.key, table, issueIds: [], issueKeys: [] }));
        entry.issueIds.push(r.id);
        entry.issueKeys.push(r.key);
      }
    }
    tables.push({ table, live, retired, before: records.filter((r) => r.table === table && (!r.deletedAt || deletedNow.has(r.id))).length });
  }
  // Grouped by the record they go with, in table order within each.
  const order = [...new Set(records.map((r) => r.table))];
  dependents.sort((a, b) => a.ofId - b.ofId || order.indexOf(a.table) - order.indexOf(b.table));
  return { tables, dependents };
}

/** Whether the run leaves this table with no live records although it had some: a person looks, whatever the limit says. */
export const emptied = ({ live, retired, before }: TableLoss) => before > 0 && live - retired.length === 0;

/** The dependents named under these issues. */
export const dependentsOf = (dependents: readonly Dependent[], ids: readonly number[]) => dependents.filter((d) => ids.includes(d.ofId));
export const countOf = (dependents: readonly Dependent[]) => dependents.reduce((n, d) => n + d.issueIds.length, 0);

function canonical({ code, project, table, issueIds = [], issueKeys = [], dependents = [] }: Listing) {
  const pairs = (ids: number[], keys: string[]) => ids.map((id, i) => id + ':' + keys[i]);
  const named = dependents.flatMap((d) => pairs(d.issueIds, d.issueKeys).map((p) => [d.ofId, d.ofKey, d.table, p].join('/')));
  return JSON.stringify([code, project ?? null, table ?? null, pairs(issueIds, issueKeys).sort(), named.sort()]);
}
/** Whether two sets of findings list exactly the same records, no more and no less, whatever their order and words. */
export function sameListing(confirmed: readonly Listing[], current: readonly Listing[]) {
  const text = (list: readonly Listing[]) => JSON.stringify(list.map(canonical).sort());
  return text(confirmed) === text(current);
}
