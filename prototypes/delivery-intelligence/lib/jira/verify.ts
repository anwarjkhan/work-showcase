/**
 * Phase 0 gate: compares a Jira sandbox's exported configuration with the
 * template. Pure functions over parsed JSON; `scripts/jira-template.mjs` does
 * the file reading. Nothing here calls Jira: the admin exports the JSON from
 * the browser (see the build guide), so the repository stays offline and holds
 * no credentials.
 *
 * Exports read (all optional except where noted):
 *   issuetypes.json  GET /rest/api/3/issuetype                      (required)
 *   fields.json      GET /rest/api/3/field                          (required)
 *   statuses.json    GET /rest/api/3/status                         (required)
 *   linktypes.json   GET /rest/api/3/issueLinkType                  (required)
 *   workflows.json   GET /rest/api/3/workflows/search?expand=values.transitions
 */
import type { StatusCategory } from '@/lib/types';
import { CUSTOM_FIELDS, FIELD_KIND_SCHEMA, ISSUE_TYPES, LINK_TYPES, WORKFLOWS, type WorkflowDefinition } from './template';

export type CheckStatus = 'pass' | 'fail' | 'warn';

export interface CheckResult {
  area: 'issue types' | 'fields' | 'statuses' | 'link types' | 'workflows' | 'exports';
  subject: string;
  status: CheckStatus;
  detail: string;
}

export interface JiraExports {
  issuetypes?: unknown;
  fields?: unknown;
  statuses?: unknown;
  linktypes?: unknown;
  workflows?: unknown;
}

const CATEGORY_KEY: Record<StatusCategory, string> = { 'to-do': 'new', 'in-progress': 'indeterminate', done: 'done' };

const norm = (s: string) => s.trim().toLowerCase();

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const arr = (v: unknown): unknown[] | null => (Array.isArray(v) ? v : null);

function byName<T extends { name: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = norm(item.name);
    map.set(key, [...(map.get(key) ?? []), item]);
  }
  return map;
}

// ---------------------------------------------------------------------------

function checkIssueTypes(raw: unknown, out: CheckResult[]): void {
  const list = arr(raw);
  if (!list) {
    out.push({ area: 'exports', subject: 'issuetypes.json', status: 'fail', detail: 'Missing or not a JSON array (expected the response of GET /rest/api/3/issuetype).' });
    return;
  }
  const types = list.filter(isObj).map((t) => ({ name: str(t.name) ?? '', level: typeof t.hierarchyLevel === 'number' ? t.hierarchyLevel : null, scoped: isObj(t.scope) }));
  const index = byName(types.filter((t) => !t.scoped));
  const scopedIndex = byName(types.filter((t) => t.scoped));
  for (const def of ISSUE_TYPES) {
    const found = index.get(norm(def.name));
    if (!found) {
      const teamManaged = scopedIndex.has(norm(def.name));
      out.push({
        area: 'issue types',
        subject: def.name,
        status: 'fail',
        detail: teamManaged ? 'Only found as a team-managed (project-scoped) type. The template needs company-managed types.' : 'Not found.',
      });
      continue;
    }
    if (found.length > 1) {
      out.push({ area: 'issue types', subject: def.name, status: 'fail', detail: `${found.length} company-managed types share this name. The sync matches on name, so keep one.` });
      continue;
    }
    const level = found[0]!.level;
    if (level === null) out.push({ area: 'issue types', subject: def.name, status: 'warn', detail: 'Export has no hierarchyLevel; check the level by hand.' });
    else if (level !== def.level) out.push({ area: 'issue types', subject: def.name, status: 'fail', detail: `At hierarchy level ${level}; the template needs ${def.level}.` });
    else out.push({ area: 'issue types', subject: def.name, status: 'pass', detail: `Level ${level}.` });
  }
}

function checkFields(raw: unknown, out: CheckResult[]): void {
  const list = arr(raw);
  if (!list) {
    out.push({ area: 'exports', subject: 'fields.json', status: 'fail', detail: 'Missing or not a JSON array (expected the response of GET /rest/api/3/field).' });
    return;
  }
  const fields = list.filter(isObj).map((f) => ({
    id: str(f.id) ?? '',
    name: str(f.name) ?? '',
    custom: f.custom === true,
    schemaCustom: isObj(f.schema) ? str(f.schema.custom) : null,
  }));
  const index = byName(fields.filter((f) => f.custom));
  for (const def of CUSTOM_FIELDS) {
    const found = index.get(norm(def.name));
    if (!found) {
      out.push({ area: 'fields', subject: def.name, status: 'fail', detail: 'Not found.' });
      continue;
    }
    if (found.length > 1) {
      out.push({ area: 'fields', subject: def.name, status: 'fail', detail: `${found.length} custom fields share this name (${found.map((f) => f.id).join(', ')}). The sync resolves fields by name, so keep one.` });
      continue;
    }
    const field = found[0]!;
    const accepted = FIELD_KIND_SCHEMA[def.kind];
    if (field.schemaCustom && !accepted.includes(field.schemaCustom)) {
      out.push({ area: 'fields', subject: def.name, status: 'fail', detail: `Type ${field.schemaCustom.split(':').pop()}; the template needs ${accepted.map((a) => a.split(':').pop()).join(' or ')}.` });
    } else {
      out.push({ area: 'fields', subject: def.name, status: 'pass', detail: field.id });
    }
  }
}

function checkStatuses(raw: unknown, out: CheckResult[]): Map<string, string> {
  const idToName = new Map<string, string>();
  const list = arr(raw);
  if (!list) {
    out.push({ area: 'exports', subject: 'statuses.json', status: 'fail', detail: 'Missing or not a JSON array (expected the response of GET /rest/api/3/status).' });
    return idToName;
  }
  const statuses = list.filter(isObj).map((s) => ({
    id: str(s.id) ?? '',
    name: str(s.name) ?? '',
    category: isObj(s.statusCategory) ? str(s.statusCategory.key) : null,
  }));
  for (const s of statuses) idToName.set(s.id, s.name);
  const index = byName(statuses);

  // A status name is shared across workflows, so each name must have one category everywhere.
  const wanted = new Map<string, { name: string; category: StatusCategory; workflows: string[] }>();
  for (const wf of WORKFLOWS) {
    for (const st of wf.statuses) {
      const key = norm(st.name);
      const prev = wanted.get(key);
      if (prev) prev.workflows.push(wf.name);
      else wanted.set(key, { name: st.name, category: st.category, workflows: [wf.name] });
    }
  }
  for (const [key, want] of wanted) {
    const found = index.get(key);
    if (!found) {
      out.push({ area: 'statuses', subject: want.name, status: 'fail', detail: `Not found (used by ${want.workflows.join(', ')}).` });
      continue;
    }
    const categories = new Set(found.map((f) => f.category));
    if (!categories.has(CATEGORY_KEY[want.category])) {
      out.push({ area: 'statuses', subject: want.name, status: 'fail', detail: `Category ${[...categories].join('/')}; the template needs ${CATEGORY_KEY[want.category]}. The sync reads categories, so this changes progress figures.` });
    } else {
      out.push({ area: 'statuses', subject: want.name, status: 'pass', detail: CATEGORY_KEY[want.category] });
    }
  }
  return idToName;
}

function checkLinkTypes(raw: unknown, out: CheckResult[]): void {
  const list = isObj(raw) ? arr(raw.issueLinkTypes) : arr(raw);
  if (!list) {
    out.push({ area: 'exports', subject: 'linktypes.json', status: 'fail', detail: 'Missing or unreadable (expected the response of GET /rest/api/3/issueLinkType).' });
    return;
  }
  const links = list.filter(isObj).map((l) => ({ name: str(l.name) ?? '', inward: str(l.inward) ?? '', outward: str(l.outward) ?? '' }));
  const index = byName(links);
  for (const def of LINK_TYPES) {
    const found = index.get(norm(def.name))?.[0];
    if (!found) out.push({ area: 'link types', subject: def.name, status: 'fail', detail: 'Not found.' });
    else if (norm(found.outward) !== norm(def.outward) || norm(found.inward) !== norm(def.inward))
      out.push({ area: 'link types', subject: def.name, status: 'fail', detail: `Reads "${found.outward}" / "${found.inward}"; the template needs "${def.outward}" / "${def.inward}". The sync reads direction from these.` });
    else out.push({ area: 'link types', subject: def.name, status: 'pass', detail: `${def.outward} / ${def.inward}` });
  }
}

// ---------------------------------------------------------------------------
// Workflows (GET /rest/api/3/workflows/search?expand=values.transitions)
// ---------------------------------------------------------------------------

interface ReadTransition {
  name: string;
  to: string | null;
  from: string[];
  global: boolean;
}

function readWorkflows(raw: unknown, statusIdToName: Map<string, string>): Map<string, ReadTransition[]> | null {
  if (!isObj(raw)) return null;
  const values = arr(raw.values);
  if (!values) return null;
  // The search response lists statuses once at the top, keyed by statusReference.
  const refToName = new Map(statusIdToName);
  for (const s of arr(raw.statuses) ?? []) {
    if (!isObj(s)) continue;
    const name = str(s.name);
    const ref = str(s.statusReference) ?? str(s.id);
    if (name && ref) refToName.set(ref, name);
  }
  const nameOf = (ref: unknown) => {
    const r = str(ref);
    return r ? (refToName.get(r) ?? r) : null;
  };
  const result = new Map<string, ReadTransition[]>();
  for (const wf of values) {
    if (!isObj(wf)) continue;
    const name = str(wf.name) ?? (isObj(wf.id) ? str(wf.id.name) : null);
    if (!name) continue;
    const transitions: ReadTransition[] = [];
    for (const t of arr(wf.transitions) ?? []) {
      if (!isObj(t)) continue;
      const to = nameOf(t.toStatusReference) ?? (isObj(t.to) ? nameOf(t.to.statusReference) : null);
      const links = (arr(t.links) ?? []).filter(isObj);
      const from = links.map((l) => nameOf(l.fromStatusReference)).filter((n): n is string => !!n);
      const type = str(t.type);
      transitions.push({ name: str(t.name) ?? '', to, from, global: type === 'GLOBAL' || (type !== 'INITIAL' && from.length === 0) });
    }
    result.set(norm(name), transitions);
  }
  return result;
}

function checkWorkflow(def: WorkflowDefinition, actual: ReadTransition[], out: CheckResult[]): void {
  const subject = `${def.name} workflow`;
  const problems: string[] = [];
  for (const t of def.transitions) {
    const hit = actual.some((a) => a.to && norm(a.to) === norm(t.to) && a.from.some((f) => norm(f) === norm(t.from)));
    if (!hit) problems.push(`missing ${t.from} → ${t.to}`);
  }
  const allowed = new Set(def.transitions.map((t) => `${norm(t.from)}→${norm(t.to)}`));
  if (def.noGlobalTransitions) {
    for (const a of actual) {
      if (a.global) problems.push(`global transition "${a.name}" to ${a.to ?? '?'} (the template allows none)`);
      else for (const f of a.from) if (a.to && !allowed.has(`${norm(f)}→${norm(a.to)}`)) problems.push(`extra ${f} → ${a.to}`);
    }
  }
  out.push({ area: 'workflows', subject, status: problems.length ? 'fail' : 'pass', detail: problems.length ? problems.join('; ') : `${def.transitions.length} transitions as designed.` });
}

function checkWorkflows(raw: unknown, statusIdToName: Map<string, string>, out: CheckResult[]): void {
  if (raw === undefined) {
    out.push({ area: 'exports', subject: 'workflows.json', status: 'warn', detail: 'Not supplied. Transitions are not checked; walk the sandbox tests by hand.' });
    return;
  }
  const read = readWorkflows(raw, statusIdToName);
  if (!read) {
    out.push({ area: 'exports', subject: 'workflows.json', status: 'fail', detail: 'Unreadable. Expected the response of GET /rest/api/3/workflows/search?expand=values.transitions.' });
    return;
  }
  for (const def of WORKFLOWS) {
    const actual = read.get(norm(def.name));
    if (!actual) out.push({ area: 'workflows', subject: `${def.name} workflow`, status: 'fail', detail: 'Not found by name.' });
    else checkWorkflow(def, actual, out);
  }
}

// ---------------------------------------------------------------------------

export function verifyExports(exports: JiraExports): CheckResult[] {
  const out: CheckResult[] = [];
  checkIssueTypes(exports.issuetypes, out);
  checkFields(exports.fields, out);
  const statusIdToName = checkStatuses(exports.statuses, out);
  checkLinkTypes(exports.linktypes, out);
  checkWorkflows(exports.workflows, statusIdToName, out);
  return out;
}

export function summarize(results: CheckResult[]): { pass: number; warn: number; fail: number; ok: boolean } {
  const count = (s: CheckStatus) => results.filter((r) => r.status === s).length;
  const fail = count('fail');
  return { pass: count('pass'), warn: count('warn'), fail, ok: fail === 0 };
}
