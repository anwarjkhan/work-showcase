/**
 * Issues with a Jira security level (packet 13, section 6). The one place that builds a JQL query for the sync, and
 * the functions that keep a restricted issue out of what is stored.
 *
 * Rule: an issue with a security level is in no table, total, finding, log, export or error message, and nothing
 * says how many were left out.
 *
 * This module imports only `./errors`, types and `node:crypto` (test R26), so packet 15 can use it without the run or
 * the database.
 */
import { createHash } from 'node:crypto';
import { JiraError } from './errors';
import type { JiraChangelogHistory, JiraChangelogItem, JiraIssue } from './types';

const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
/** The most ids one `id in (…)` clause may hold. */
export const MAX_IDS = 100;

/** `project in ("A", "B")`. Every key must match the project key pattern. */
export function projectScope(keys: string[]): string {
  if (!keys.length || keys.some((k) => typeof k !== 'string' || !PROJECT_KEY.test(k))) throw new JiraError('Invalid project scope.');
  return `project in (${keys.map((k) => `"${k}"`).join(', ')})`;
}

/** `id in (1,2)`: safe positive whole numbers, at most `MAX_IDS`. */
export function idScope(ids: number[]): string {
  if (!ids.length || ids.length > MAX_IDS || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) throw new JiraError('Invalid id list.');
  return `id in (${ids.join(',')})`;
}

/**
 * Every query the sync sends, except the restricted query, is built here. The scope goes in brackets, because AND
 * binds tighter than OR: appending the filter to an OR of clauses would filter only the last one.
 */
export function openOnly(scope: string, order?: 'updated' | 'id' | 'key'): string {
  if (typeof scope !== 'string' || !scope.trim()) throw new JiraError('A Jira query needs a scope.');
  return `(${scope}) AND level is EMPTY` + (order ? ` ORDER BY ${order} ASC` : '');
}

/** The one query that asks for restricted issues: their ids, keys and Deliverable IDs, kept in memory only. */
export function restrictedQuery(allProjectKeys: string[]): string {
  return `${projectScope(allProjectKeys)} AND level is not EMPTY`;
}

/** The field the arrival check reads. Every search asks for it. */
export const SECURITY_FIELD = 'security';

/** Security present and not null. */
export function isRestricted(issue: { fields?: { security?: unknown; [field: string]: unknown } } | null | undefined): boolean {
  const value = issue?.fields?.security;
  return value !== undefined && value !== null;
}

/**
 * Whether a PTS target is withheld (packet 15, rule 6, P6): its text hashes to a row of `sync.withheld_ref`. It is the
 * hash of the run's step 8 (packet 13, 6.3, `refreshWithheld` in `purge.ts`) and of `withheld()` in `lib/db/upsert.ts`:
 * the lower-case hex SHA-256 of the UTF-8 text `'ref:' + ref` for a Deliverable ID and `'key:' + key` for an issue key.
 * `hashes` is what the caller read from `sync.withheld_ref.ref_hash`. Pure: it reads nothing and writes nothing.
 */
export function isWithheld(kind: 'ref' | 'key', value: string, hashes: ReadonlySet<string>): boolean {
  if (!hashes.size || typeof value !== 'string') return false;
  return hashes.has(withheldHash(kind, value));
}

/** The hash `sync.withheld_ref` holds for a Deliverable ID (`ref`) or an issue key (`key`). */
export function withheldHash(kind: 'ref' | 'key', value: string): string {
  return createHash('sha256').update(kind + ':' + value, 'utf8').digest('hex');
}

/** What the restricted query found: ids, keys (older keys included) and Deliverable IDs. Memory only. */
export interface Tokens {
  ids: Set<number>;
  keys: Set<string>;
  refs: Set<string>;
}

export function emptyTokens(): Tokens {
  return { ids: new Set(), keys: new Set(), refs: new Set() };
}

/** Logical field key to this site's field id. */
export type FieldIds = Readonly<Record<string, string>>;

/**
 * The template's fields that hold a reference to an issue. `deliverableId` is short text, `outcomeId` an issue
 * picker. Test R30 fails when the template gains another such field that is not listed here.
 */
export const REFERENCE_FIELDS = ['deliverableId', 'outcomeId'] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const idOfToken = (t: Tokens, value: unknown) => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && t.ids.has(n);
};
/** A string equal, after trimming, to a token key or Deliverable ID. */
const textIsToken = (t: Tokens, value: unknown) => typeof value === 'string' && (t.keys.has(value.trim()) || t.refs.has(value.trim()));

/** The issue at the other end of a link, or a parent: is it restricted? */
function refIsToken(t: Tokens, ref: unknown) {
  if (!isObject(ref)) return false;
  return idOfToken(t, ref.id) || (typeof ref.key === 'string' && t.keys.has(ref.key));
}

/** A parent or linked issue reduced to id, key and issue type. Its summary, status and priority are never stored. */
function reducedRef(ref: Record<string, unknown>) {
  const fields = isObject(ref.fields) ? ref.fields : undefined;
  const type = fields && isObject(fields.issuetype) && typeof fields.issuetype.name === 'string' ? fields.issuetype.name : undefined;
  return { id: ref.id, key: ref.key, ...(type === undefined ? {} : { fields: { issuetype: { name: type } } }) };
}

/** A value of a reference field: null when it names a token, an array filtered, null when nothing is left. */
function cleanReference(t: Tokens, value: unknown): unknown {
  if (Array.isArray(value)) {
    const kept = value.filter((v) => !referenceIsToken(t, v));
    return kept.length ? kept : null;
  }
  return referenceIsToken(t, value) ? null : value;
}
function referenceIsToken(t: Tokens, value: unknown) {
  if (typeof value === 'string') return textIsToken(t, value);
  if (isObject(value)) return idOfToken(t, value.id) || (typeof value.key === 'string' && textIsToken(t, value.key));
  return false;
}

/**
 * What is stored of an open issue (6.2 item 4). A parent or link to a restricted issue is removed; the others are
 * reduced to id, key and type. A reference field naming a restricted issue is cleared, and so is any other field
 * whose text is a restricted key or Deliverable ID.
 */
export function reduceIssue(issue: JiraIssue, t: Tokens, fieldIds: FieldIds): JiraIssue {
  if (!isObject(issue) || !isObject(issue.fields)) return issue;
  const fields: Record<string, unknown> = { ...issue.fields };
  if (fields.parent !== undefined && fields.parent !== null) {
    if (refIsToken(t, fields.parent)) delete fields.parent;
    else if (isObject(fields.parent)) fields.parent = reducedRef(fields.parent);
  }
  if (Array.isArray(fields.issuelinks))
    fields.issuelinks = fields.issuelinks.flatMap((link: unknown) => {
      if (!isObject(link)) return [link];
      const side = isObject(link.inwardIssue) ? 'inwardIssue' : isObject(link.outwardIssue) ? 'outwardIssue' : undefined;
      if (!side) return [link];
      const other = link[side] as Record<string, unknown>;
      if (refIsToken(t, other)) return [];
      return [{ ...link, [side]: reducedRef(other) }];
    });
  const references = new Set<string>(REFERENCE_FIELDS.map((k) => fieldIds[k] ?? k));
  for (const id of references) if (id in fields) fields[id] = cleanReference(t, fields[id]);
  for (const [id, value] of Object.entries(fields)) if (!references.has(id) && textIsToken(t, value)) fields[id] = null;
  return { ...issue, fields: fields as JiraIssue['fields'] };
}

/**
 * What is stored of a history entry (6.2 item 5): only the items the normaliser reads, `status`, the fields of the
 * field map and `Key`, and in them no value that names a restricted issue. A status id is never compared with an
 * issue id, because the two can be the same number.
 */
export function keepHistory(h: JiraChangelogHistory, t: Tokens, fieldIds: FieldIds): JiraChangelogHistory {
  if (!isObject(h)) return h;
  const read = new Set(['status', ...Object.values(fieldIds)]);
  const items = (Array.isArray(h.items) ? h.items : []).flatMap((item: JiraChangelogItem) => {
    if (!isObject(item)) return [];
    const name = item.fieldId ?? item.field;
    if (!(read.has(name) || item.field === 'Key')) return [];
    const status = name === 'status';
    const out = { ...item };
    for (const side of ['from', 'to', 'fromString', 'toString'] as const) {
      const value: unknown = out[side];
      if (textIsToken(t, value) || (!status && idOfToken(t, value))) out[side] = null;
    }
    return [out];
  });
  return { ...h, items };
}

/** A notice as the run stores it in `findings` and `errors`. */
export interface Notice {
  code: string;
  message: string;
  table?: string;
  issueKeys?: string[];
  issueIds?: number[];
  issueKey?: string;
  value?: string | null;
  dependents?: { ofId: number; ofKey: string; table: string; issueIds: number[]; issueKeys: string[] }[];
}

/** A message rebuilt from a notice's codes and the keys it still names, never by editing its text. */
export function messageFor(n: Pick<Notice, 'code' | 'table' | 'issueKeys' | 'issueKey'>): string {
  const keys = n.issueKeys ?? (n.issueKey ? [n.issueKey] : []);
  const codes = n.code + (n.table ? ', ' + n.table : '');
  return keys.length ? keys.join(', ') + ' (' + codes + ').' : '(' + codes + ').';
}

const mentions = (t: Tokens, text: unknown) =>
  typeof text === 'string' && [...t.keys, ...t.refs].some((token) => token !== '' && new RegExp(`(^|[^A-Za-z0-9-])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^0-9])`).test(text));

/**
 * Past findings and errors without the restricted issues (6.3 step 6). Token pairs leave `issueIds` and
 * `issueKeys`, and leave or remove `dependents`; an error about a restricted issue goes; a value that names one
 * becomes null. A notice that named issues and names none now goes. A changed notice gets a message from its codes.
 */
export function scrubNotices<N extends Notice>(list: N[], t: Tokens): N[] {
  if (!Array.isArray(list)) return list;
  const out: N[] = [];
  for (const given of list) {
    if (!isObject(given)) {
      out.push(given);
      continue;
    }
    const n: N = { ...given };
    let changed = false;
    let named = false;
    let left = 0;
    if (typeof n.issueKey === 'string') {
      named = true;
      if (t.keys.has(n.issueKey)) continue;
      left++;
    }
    if (Array.isArray(n.issueKeys) || Array.isArray(n.issueIds)) {
      const keys = Array.isArray(n.issueKeys) ? n.issueKeys : [];
      const ids = Array.isArray(n.issueIds) ? n.issueIds : [];
      const length = Math.max(keys.length, ids.length);
      if (length) named = true;
      const keep = [...Array(length).keys()].filter((i) => !(keys[i] !== undefined && t.keys.has(keys[i]!)) && !(ids[i] !== undefined && idOfToken(t, ids[i])));
      if (keep.length !== length) {
        changed = true;
        if (Array.isArray(n.issueKeys)) n.issueKeys = keep.flatMap((i) => (keys[i] === undefined ? [] : [keys[i]!]));
        if (Array.isArray(n.issueIds)) n.issueIds = keep.flatMap((i) => (ids[i] === undefined ? [] : [ids[i]!]));
      }
      left += keep.length;
    }
    if (Array.isArray(n.dependents)) {
      if (n.dependents.length) named = true;
      const kept = n.dependents.flatMap((d) => {
        if (!isObject(d)) return [d];
        if (idOfToken(t, d.ofId) || t.keys.has(d.ofKey)) return [];
        const ids = Array.isArray(d.issueIds) ? d.issueIds : [];
        const keys = Array.isArray(d.issueKeys) ? d.issueKeys : [];
        const keep = [...Array(Math.max(ids.length, keys.length)).keys()].filter((i) => !idOfToken(t, ids[i]) && !(keys[i] !== undefined && t.keys.has(keys[i]!)));
        if (!keep.length) return [];
        if (keep.length === Math.max(ids.length, keys.length)) return [d];
        return [{ ...d, issueIds: keep.map((i) => ids[i]!), issueKeys: keep.map((i) => keys[i]!) }];
      });
      if (JSON.stringify(kept) !== JSON.stringify(n.dependents)) changed = true;
      if (kept.length) n.dependents = kept;
      else delete n.dependents;
      left += kept.length;
    }
    if (typeof n.value === 'string' && (textIsToken(t, n.value) || mentions(t, n.value))) {
      n.value = null;
      changed = true;
    }
    if (named && !left) continue;
    if (changed || mentions(t, n.message)) n.message = messageFor(n);
    out.push(n);
  }
  return out;
}
