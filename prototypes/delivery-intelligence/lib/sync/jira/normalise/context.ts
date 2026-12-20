import type { JiraAdfNode, JiraIssue, JiraChangelogHistory } from '../types';
import { emptyRows, type NormaliserInput, type NormaliserOutput, type SyncErrorCode, type DataQualityCode, type CoreRows } from './types';

export const byKey = new Intl.Collator('en', { numeric: true }).compare;
export const byTime = (a: JiraChangelogHistory, b: JiraChangelogHistory) =>
  Date.parse(a.created) - Date.parse(b.created) || byKey(a.id, b.id);
export const idOf = (i: JiraIssue) => 'jira-' + i.id;
export const entity = (i: JiraIssue) => ({ id: idOf(i), jiraId: Number(i.id), position: 0, source: 'jira' as const });
export const iso = (s: string) => new Date(s).toISOString();
export const day = (s: string) => iso(s).slice(0, 10);
export const validDay = (s: string) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && day(s) === s;

function plain(n: JiraAdfNode): string {
  if (n.type === 'hardBreak') return '\n';
  if (n.text) return n.text;
  const children = (n.content ?? []).map(plain);
  if (n.type === 'bulletList' || n.type === 'orderedList') return children.map((t) => '- ' + t).join('\n');
  return children.join(n.type === 'doc' ? '\n\n' : '');
}
export function text(value: unknown): string | null {
  if (value && typeof value === 'object') {
    if ('value' in value) return text(value.value);
    if ('type' in value && value.type === 'doc') return plain(value as JiraAdfNode).trim() || null;
  }
  return typeof value === 'string' ? value.trim() || null : null;
}

export function validInstant(value: string) {
  return (
    typeof value === 'string' &&
    validDay(value.slice(0, 10)) &&
    /^.{10}T.+(?:Z|[+-]\d\d:?\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

export type Context = ReturnType<typeof createContext>;
export function createContext(input: NormaliserInput) {
  const rows = emptyRows();
  const out: NormaliserOutput = { rows, counts: {}, findings: [], errors: [], keyChanges: [] };
  if (input.mode === 'reconcile') out.inScopeJiraIds = [...(input.inScopeJiraIds ?? [])].sort((a, b) => a - b);
  const index = new Map<string, JiraIssue>();
  for (const i of input.issues) {
    const prev = index.get(i.id);
    if (
      !prev ||
      (validInstant(i.fields.updated) && !validInstant(prev.fields.updated)) ||
      Date.parse(i.fields.updated) > Date.parse(prev.fields.updated) ||
      (Date.parse(i.fields.updated) === Date.parse(prev.fields.updated) && JSON.stringify(i) > JSON.stringify(prev))
    )
      index.set(i.id, i);
  }
  const types = new Map(Object.entries(input.config.issueTypes).map(([id, name]) => [name, id]));
  const type = (i?: JiraIssue) => i && types.get(i.fields.issuetype.name);
  const candidates = [...index.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const parent = (i: JiraIssue) => index.get(i.fields.parent?.id ?? '');
  const raw = (i: JiraIssue, k: string) => i.fields[input.fieldMap[k] ?? k];
  const get = (i: JiraIssue, k: string) => text(raw(i, k));
  const history = (i: JiraIssue) =>
    (input.changelogs.get(i.id) ?? [])
      .filter((h) => {
        if (validInstant(h.created)) return true;
        error(i, 'invalid-date', 'changelog.created', h.created);
        return false;
      })
      .sort(byTime);
  const change = (h: JiraChangelogHistory, k: string) => h.items.find((v) => (v.fieldId ?? v.field) === (input.fieldMap[k] ?? k));
  const seen = new Set<string>();
  function error(i: JiraIssue, code: SyncErrorCode, field: string, value: unknown = raw(i, field)) {
    const key = [i.id, code, field].join('/');
    if (seen.has(key)) return;
    seen.add(key);
    const v = value == null ? null : (text(value) ?? (typeof value === 'object' ? JSON.stringify(value) : String(value))).slice(0, 200);
    out.errors.push({
      code,
      field,
      issueKey: i.key,
      value: v,
      message: i.key + ' has a problem with ' + field + ' (' + code + ')' + (code === 'unknown-option' ? ' for ' + v : '') + '.',
    });
  }
  function finding(code: DataQualityCode, keys: string[], message: string) {
    const issueKeys = [...keys].sort(byKey);
    const key = [code, ...issueKeys, message].join('/');
    if (seen.has(key)) return;
    seen.add(key);
    out.findings.push({ code, issueKeys, message: issueKeys.join(', ') + ' ' + message + '.' });
  }
  function skip(table: keyof CoreRows) {
    const k = 'skipped.' + table;
    out.counts[k] = (out.counts[k] ?? 0) + 1;
  }
  function unresolved(i: JiraIssue, table: keyof CoreRows) {
    error(i, 'unresolved-deliverable', 'deliverableId');
    skip(table);
  }
  function option<const T extends string>(i: JiraIssue, k: string, allowed: readonly T[]): T | null {
    const value = get(i, k);
    if (!value) return null;
    const hit = allowed.find((a) => a === value);
    if (!hit) error(i, 'unknown-option', k);
    return hit ?? null;
  }
  function date(i: JiraIssue, k: string) {
    const v = k === 'dueDate' ? i.fields.duedate : get(i, k);
    if (!v || validDay(v)) return v || null;
    error(i, 'invalid-date', k, v);
    return null;
  }
  // Invalid Jira timestamps must not cause toISOString to abort the entire book.
  const issues = candidates.filter((i) => {
    let valid = true;
    for (const field of ['created', 'updated'] as const) {
      if (validInstant(i.fields[field])) continue;
      error(i, i.fields[field] ? 'invalid-date' : 'missing-required', field, i.fields[field]);
      valid = false;
    }
    if (!valid) index.delete(i.id);
    return valid;
  });
  function resolution(i: JiraIssue) {
    const value = i.fields.resolutiondate;
    if (!value) return null;
    if (validInstant(value)) return iso(value);
    error(i, 'invalid-date', 'resolutiondate', value);
    return null;
  }
  const users = new Map(input.users.map((u) => [u.accountId, u]));
  const people = new Map(input.directory.people.map((p) => [p.accountId, p.id]));
  const agents = new Map(input.directory.agentIdentities.map((a) => [a.accountId, a]));
  function person(value: unknown) {
    if (!value || typeof value !== 'object' || !('accountId' in value) || typeof value.accountId !== 'string') return null;
    const accountId = value.accountId;
    const u = users.get(accountId);
    if (('accountType' in value && value.accountType === 'app') || u?.accountType === 'app' || agents.has(accountId)) return null;
    const known = people.get(accountId);
    if (known) return known;
    const name = u?.displayName.trim() || 'Former user';
    const words = name.split(/\s+/);
    const initials = (words[0]![0]! + (words.length > 1 ? words.at(-1)![0] : '')).toUpperCase();
    const id = 'acct-' + accountId;
    people.set(accountId, id);
    rows.person.push({
      id,
      accountId,
      initials,
      name,
      roles: [],
      title: '',
      podId: null,
      email: null,
      hubId: input.directory.defaultHubId,
      position: 0,
      source: 'jira',
    });
    return id;
  }
  const statuses = new Map(input.statusMap.map((s) => [s.workflow + '/' + s.statusId, s.mapsTo]));
  function status(i: JiraIssue, workflow: string, id: string | null = i.fields.status.id, name: string | null = i.fields.status.name) {
    const mapped = statuses.get(workflow + '/' + id);
    if (!mapped) finding('DQ3', [i.key], 'has unmapped status ' + name + ' (' + id + ')');
    return mapped;
  }
  const links = (i: JiraIssue, name: string) =>
    [
      ...new Set(
        (i.fields.issuelinks ?? [])
          .filter((l) => l.type.name === name)
          .map((l) => index.get((l.inwardIssue ?? l.outwardIssue)?.id ?? ''))
          .filter((v) => v !== undefined),
      ),
    ].sort((a, b) => byKey(a.key, b.key));
  return {
    input,
    index,
    issues,
    type,
    parent,
    raw,
    get,
    history,
    resolution,
    change,
    error,
    finding,
    skip,
    unresolved,
    option,
    date,
    agents,
    person,
    status,
    links,
    rows,
    out,
  };
}
