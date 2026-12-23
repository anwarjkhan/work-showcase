import type { JiraIssue, JiraChangelogHistory, JiraChangelogItem } from '../types';
import { emptyRows, type NormaliserInput, type NormaliserOutput, type SyncErrorCode, type DataQualityCode, type CoreRows } from './types';
import { clean } from './clean';
import { issueTypeIds } from './issue-types';
import { blank, shown, text } from './text';

export { blank, text };

export const byKey = new Intl.Collator('en', { numeric: true }).compare;
export const byTime = (a: JiraChangelogHistory, b: JiraChangelogHistory) =>
  Date.parse(a.created) - Date.parse(b.created) || byKey(a.id, b.id);
export const idOf = (i: JiraIssue) => 'jira-' + i.id;
export const entity = (i: JiraIssue) => ({ id: idOf(i), jiraId: Number(i.id), position: 0, source: 'jira' as const });
export const iso = (s: string) => new Date(s).toISOString();
export const day = (s: string) => iso(s).slice(0, 10);
/** What a changelog item says in words. Without the property, `toString` is the function every object has, so only text counts. */
export const words = (item: JiraChangelogItem | undefined, side: 'fromString' | 'toString' = 'toString') => {
  const value: unknown = item?.[side];
  return typeof value === 'string' ? value : null;
};
export const NO_SUMMARY = '(no summary recorded in Jira)';

// The database holds years 1 to 9999.
const FIRST = Date.parse('0001-01-01T00:00:00.000Z');
const LAST = Date.parse('9999-12-31T23:59:59.999Z');
const inRange = (time: number) => time >= FIRST && time <= LAST;
export const validDay = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && inRange(Date.parse(s)) && day(s) === s;
export function validInstant(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    validDay(value.slice(0, 10)) &&
    /^.{10}T.+(?:Z|[+-]\d\d:?\d\d)$/.test(value) &&
    inRange(Date.parse(value))
  );
}

/** Enough of an issue to say what it is, where it belongs and what state it is in. */
function readable(i: JiraIssue | null | undefined): i is JiraIssue {
  const f = i?.fields;
  return (
    /^[1-9]\d*$/.test(String(i?.id)) &&
    Number.isSafeInteger(Number(i?.id)) &&
    typeof i?.key === 'string' &&
    i.key !== '' &&
    typeof f?.issuetype?.name === 'string' &&
    typeof f.status?.id === 'string' &&
    typeof f.status.name === 'string'
  );
}

export type Context = ReturnType<typeof createContext>;
export function createContext(input: NormaliserInput) {
  const rows = emptyRows();
  const out: NormaliserOutput = { rows, counts: {}, recordCount: 0, findings: [], errors: [], keyChanges: [] };
  if (input.mode === 'reconcile') out.inScopeJiraIds = [...(input.inScopeJiraIds ?? [])].sort((a, b) => a - b);

  const raw = (i: JiraIssue, k: string) => i.fields[input.fieldMap[k] ?? k];
  const get = (i: JiraIssue, k: string) => text(raw(i, k));
  const seen = new Set<string>();
  /** Ids of the issues behind reviews and work products, whose rows carry no Jira id. */
  const used = new Set<string>();
  /** One problem with one field of one issue. Says whether it is new. `about` completes the sentence that starts with the key. */
  function error(i: Pick<JiraIssue, 'id' | 'key'>, code: SyncErrorCode, field: string, value: unknown = raw(i as JiraIssue, field), about?: string) {
    const key = [i.id, i.key, code, field].join('/');
    if (seen.has(key)) return false;
    seen.add(key);
    const v = shown(value);
    out.errors.push({
      code,
      field,
      issueKey: i.key,
      value: v,
      message: i.key + ' ' + (about ?? 'has a problem with ' + field + ' (' + code + ')' + (code === 'unknown-option' ? ' for ' + v : '')) + '.',
    });
    return true;
  }
  function finding(code: DataQualityCode, keys: string[], message: string) {
    const issueKeys = [...keys].sort(byKey);
    const key = [code, ...issueKeys, message].join('/');
    if (seen.has(key)) return;
    seen.add(key);
    out.findings.push({ code, issueKeys, message: issueKeys.join(', ') + ' ' + message + '.' });
  }
  function skip(name: keyof CoreRows | 'unreadable' | 'unknownType', by = 1) {
    const k = 'skipped.' + name;
    out.counts[k] = (out.counts[k] ?? 0) + by;
  }
  function unreadable(i: Pick<JiraIssue, 'id' | 'key'>) {
    if (error(i, 'unreadable', 'issue', null, 'could not be read, so some or all of its records are missing')) skip('unreadable');
  }
  /** Rows of an issue that fails half way are taken back. People stay: another issue may already point at them. */
  const { person: _people, ...undone } = rows;
  const tables: unknown[][] = Object.values(undone);
  function attempt(i: JiraIssue, read: () => void) {
    const lengths = tables.map((table) => table.length);
    try {
      read();
    } catch {
      tables.forEach((table, n) => (table.length = lengths[n]!));
      unreadable(i);
    }
  }

  const index = new Map<string, JiraIssue>();
  /** Issues that are in the input but cannot be used. Each is reported. */
  const dropped = new Map<string, JiraIssue>();
  for (const given of input.issues) {
    const i = clean(given);
    if (!readable(i)) {
      const { id, key } = (i ?? {}) as Partial<JiraIssue>;
      unreadable({ id: String(id), key: typeof key === 'string' && key ? key : '(no key)' });
      if (i && id) dropped.set(id, i);
      continue;
    }
    const prev = index.get(i.id);
    if (
      !prev ||
      (validInstant(i.fields.updated) && !validInstant(prev.fields.updated)) ||
      Date.parse(i.fields.updated) > Date.parse(prev.fields.updated) ||
      (Date.parse(i.fields.updated) === Date.parse(prev.fields.updated) && JSON.stringify(i) > JSON.stringify(prev))
    )
      index.set(i.id, i);
  }
  function drop(i: JiraIssue) {
    index.delete(i.id);
    dropped.set(i.id, i);
  }
  const candidates = [...index.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const holders = new Map<string, JiraIssue>();
  for (const i of candidates) {
    let valid = true;
    // Invalid Jira timestamps must not cause toISOString to abort the entire book.
    for (const field of ['created', 'updated'] as const) {
      if (validInstant(i.fields[field])) continue;
      error(i, i.fields[field] ? 'invalid-date' : 'missing-required', field, i.fields[field]);
      valid = false;
    }
    if (!valid) {
      drop(i);
      continue;
    }
    // A key names one issue, and the database holds it once.
    const holder = holders.get(i.key);
    const older = holder && (Date.parse(holder.fields.updated) > Date.parse(i.fields.updated) ? i : holder);
    if (older) {
      error(older, 'duplicate-ref', 'key', older.key, 'is the key of two issues. The one updated last is used');
      drop(older);
    }
    if (older !== i) holders.set(i.key, i);
  }
  const issues = candidates.filter((i) => index.has(i.id));

  const typeId = issueTypeIds(input.config.issueTypes);
  const type = (i?: JiraIssue) => i && typeId(i.fields?.issuetype?.name);
  const parent = (i: JiraIssue) => index.get(i.fields.parent?.id ?? '');
  const change = (h: JiraChangelogHistory, k: string) => h.items.find((v) => (v?.fieldId ?? v?.field) === (input.fieldMap[k] ?? k));

  const histories = new Map<string, JiraChangelogHistory[]>();
  function history(i: JiraIssue) {
    const known = histories.get(i.id);
    if (known) return known;
    const entries = new Map<string, JiraChangelogHistory>();
    for (const given of input.changelogs.get(i.id) ?? []) {
      const h = clean(given) as JiraChangelogHistory | null | undefined;
      if (!h || !/^\d+$/.test(String(h.id))) error(i, 'unreadable', 'changelog', null, 'has a history entry that cannot be read, so it was left out');
      else if (!validInstant(h.created)) error(i, 'invalid-date', 'changelog.created', h.created);
      else entries.set(h.id, Array.isArray(h.items) ? h : { ...h, items: [] });
    }
    const list = [...entries.values()].sort(byTime);
    histories.set(i.id, list);
    return list;
  }
  /** The change that put the issue in the status it has now. None when the history ends somewhere else. */
  function decision(i: JiraIssue) {
    const last = history(i).findLast((h) => change(h, 'status'));
    return last && change(last, 'status')!.to === i.fields.status.id ? last : undefined;
  }

  function unresolved(i: JiraIssue, table: keyof CoreRows) {
    error(i, 'unresolved-deliverable', 'deliverableId');
    skip(table);
  }
  function option<const T extends string>(i: JiraIssue, k: string, allowed: readonly T[]): T | null {
    if (blank(raw(i, k))) return null;
    const value = get(i, k);
    const hit = allowed.find((a) => a === value);
    if (!hit) error(i, 'unknown-option', k);
    return hit ?? null;
  }
  function date(i: JiraIssue, k: string) {
    const given = k === 'dueDate' ? i.fields.duedate : raw(i, k);
    if (blank(given)) return null;
    const v = text(given);
    if (v && validDay(v)) return v;
    error(i, 'invalid-date', k, given);
    return null;
  }
  function resolution(i: JiraIssue) {
    const value = i.fields.resolutiondate;
    if (!value) return null;
    if (validInstant(value)) return iso(value);
    error(i, 'invalid-date', 'resolutiondate', value);
    return null;
  }
  /** The summary, which every record needs as its title. */
  function title(i: JiraIssue) {
    const value = text(i.fields.summary);
    if (!value) error(i, 'missing-required', 'summary');
    return value ?? NO_SUMMARY;
  }

  const users = new Map(input.users.map((u) => [u.accountId, u]));
  const people = new Map(input.directory.people.map((p) => [p.accountId, p.id]));
  const agents = new Map(input.directory.agentIdentities.map((a) => [a.accountId, a]));
  function person(value: unknown) {
    if (!value || typeof value !== 'object' || !('accountId' in value) || typeof value.accountId !== 'string' || !value.accountId) return null;
    const accountId = value.accountId;
    const u = users.get(accountId);
    if (('accountType' in value && value.accountType === 'app') || u?.accountType === 'app' || agents.has(accountId)) return null;
    const known = people.get(accountId);
    if (known) return known;
    const name = text(clean(u?.displayName)) ?? 'Former user';
    const parts = name.split(/\s+/).map((s) => [...s][0]!);
    const initials = (parts[0]! + (parts.length > 1 ? parts.at(-1)! : '')).toUpperCase();
    const id = 'acct-' + accountId;
    people.set(accountId, id);
    // Jira does not say where a person sits, so the hub stays empty.
    rows.person.push({ id, accountId, initials, name, roles: [], title: '', podId: null, email: null, hubId: null, position: 0, source: 'jira' });
    return id;
  }
  /** A person field that must hold a person. An app or agent account in it is reported. */
  function personIn(i: JiraIssue, k: string) {
    const value = raw(i, k);
    const id = person(value);
    if (!id && !blank(value)) error(i, 'not-a-person', k);
    return id;
  }

  const statuses = new Map(input.statusMap.map((s) => [s.workflow + '/' + s.statusId, s.mapsTo]));
  function status(i: JiraIssue, workflow: string, id: string | null = i.fields.status.id, name: string | null = i.fields.status.name) {
    const mapped = statuses.get(workflow + '/' + id);
    if (!mapped) finding('DQ3', [i.key], 'has unmapped status ' + name + ' (' + id + ')');
    return mapped;
  }

  const ends = (i: JiraIssue, name: string) =>
    (Array.isArray(i.fields.issuelinks) ? i.fields.issuelinks : [])
      .filter((l) => l?.type?.name === name)
      .map((l) => l.inwardIssue ?? l.outwardIssue)
      .filter((v) => v !== undefined && v !== null);
  const links = (i: JiraIssue, name: string) =>
    [...new Set(ends(i, name).map((e) => index.get(e.id)))].filter((v) => v !== undefined).sort((a, b) => byKey(a.key, b.key));
  /** The keys at the other end of links to issues this run did not read. */
  const outside = (i: JiraIssue, name: string) =>
    [...new Set(ends(i, name).flatMap((e) => (index.has(e.id) || dropped.has(e.id) ? [] : [e.key])))].sort(byKey);

  return {
    input,
    index,
    issues,
    dropped,
    typeId,
    type,
    parent,
    raw,
    get,
    history,
    decision,
    resolution,
    change,
    error,
    finding,
    skip,
    attempt,
    unresolved,
    option,
    date,
    title,
    agents,
    person,
    personIn,
    status,
    links,
    outside,
    used,
    rows,
    out,
  };
}
