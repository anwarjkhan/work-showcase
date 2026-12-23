/**
 * Builders for the normaliser tests (tasks 09.7 and 09.8). They turn the fixture book
 * into a `NormaliserInput`, and let one test cut it down to the issues it needs or
 * change a copy of an issue, so that each case stands alone.
 *
 * Nothing here computes what the normaliser computes: field ids come from the real
 * `resolveFieldMap`, and the status map from `buildStatusMap` (tested on its own).
 */
import { JIRA_CONFIG } from '@/lib/config/jira';
import * as fx from '../fixtures';
import { resolveFieldMap } from '../fields';
import type {
  JiraAdfDocument,
  JiraChangelogHistory,
  JiraFieldDefinition,
  JiraIssue,
  JiraIssueLink,
  JiraIssueStatus,
  JiraParentRef,
  JiraSprint,
  JiraUser,
} from '../types';
import { buildStatusMap } from './status-map';
import type { NormaliserDirectory, NormaliserInput } from './types';

/** The run date of every test unless it says otherwise: after the data, before any Need By date in the book. */
export const RUN_AT = '2026-11-20T12:00:00.000Z';

/** Account ids of the fixture users, by who they are. */
export const ACCT = {
  ada: '5b10ac8d82e05b22cc7d4e01',
  ben: '5b10ac8d82e05b22cc7d4e02',
  cleo: '5b10ac8d82e05b22cc7d4e03',
  dev: '5b10ac8d82e05b22cc7d4e04',
  eli: '5b10ac8d82e05b22cc7d4e05',
  fay: '5b10ac8d82e05b22cc7d4e06',
  /** Atlassian user who is not in the directory. */
  gus: '5b10ac8d82e05b22cc7d4e07',
  /** App account registered as the agent identity `code-assist`. */
  codeAssist: '5b10ac8d82e05b22cc7d4ea1',
  /** The automation account: an app account that is not in the agent register. */
  automation: '5b10ac8d82e05b22cc7d4ea2',
  /** Another app account that is not in the register. */
  helper: '5b10ac8d82e05b22cc7d4ea3',
  /** Deleted user: `/user/bulk` does not return it. */
  former: '5b10ac8d82e05b22cc7d4ef1',
} as const;

function resolve(fields: JiraFieldDefinition[]): Record<string, string> {
  const r = resolveFieldMap(JIRA_CONFIG, fields);
  if (r.missing.length > 0 || r.ambiguous.length > 0) {
    throw new Error(`Fixture field list does not resolve: missing ${r.missing.join(', ')}; ambiguous ${r.ambiguous.join(', ')}`);
  }
  return r.map;
}

/** Site A has both story point fields. Site B has `Story Points` only (N07). */
export const FIELD_MAP_A: Readonly<Record<string, string>> = resolve(fx.fields);
export const FIELD_MAP_B: Readonly<Record<string, string>> = resolve(fx.fieldsSiteB);

export const USERS: readonly JiraUser[] = fx.users.response.values;

export const DIRECTORY: NormaliserDirectory = {
  people: fx.directory.people,
  pods: fx.directory.pods,
  agentIdentities: fx.directory.agentIdentities,
};

export const SPRINTS: readonly JiraSprint[] = fx.sprints.values;

const CONFIG = { issueTypes: JIRA_CONFIG.issueTypes, themeLevel: JIRA_CONFIG.themeLevel };

// ---------------------------------------------------------------------------
// Fixture access (always copies, so a test may change what it gets)
// ---------------------------------------------------------------------------

/** Every issue of the book as the search returned it: page 1, then page 2 (so DEMO-36 appears twice). */
export function allFixtureIssues(): JiraIssue[] {
  return structuredClone([...fx.searchPage1.issues, ...fx.searchPage2.issues]);
}

/** One issue of the book. `DEMO-36` has two copies: `'newer'` is on page 1, `'older'` on page 2. */
export function fixtureIssue(key: string, which: 'newer' | 'older' = 'newer'): JiraIssue {
  const list = which === 'newer' ? [...fx.searchPage1.issues, ...fx.searchPage2.issues] : [...fx.searchPage2.issues, ...fx.searchPage1.issues];
  const found = list.find((i) => i.key === key);
  if (!found) throw new Error(`No fixture issue ${key}`);
  return structuredClone(found);
}

/** Every history in `changelogs.json`, joined by issue id as the client would. */
export function fixtureChangelogs(): Map<string, JiraChangelogHistory[]> {
  const map = new Map<string, JiraChangelogHistory[]>();
  for (const page of fx.changelogs.pages) {
    for (const entry of page.issueChangeLogs) {
      const list = map.get(entry.issueId) ?? [];
      list.push(...structuredClone(entry.changeHistories));
      map.set(entry.issueId, list);
    }
  }
  return map;
}

/** Fixture histories picked by id, in the order given. */
export function fixtureHistories(...ids: string[]): JiraChangelogHistory[] {
  const all = [...fixtureChangelogs().values()].flat();
  return ids.map((id) => {
    const found = all.find((h) => h.id === id);
    if (!found) throw new Error(`No fixture history ${id}`);
    return found;
  });
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

/** The whole book: every issue (DEMO-36 twice), every history, sprint, user and the directory. */
export function bookInput(over: Partial<NormaliserInput> = {}): NormaliserInput {
  return {
    mode: 'backfill',
    runAt: RUN_AT,
    config: CONFIG,
    fieldMap: FIELD_MAP_A,
    statusMap: buildStatusMap(fx.statuses),
    directory: DIRECTORY,
    issues: allFixtureIssues(),
    changelogs: fixtureChangelogs(),
    sprints: SPRINTS,
    users: USERS,
    previousKeys: new Map(),
    ...over,
  };
}

/** Outcomes of the book, which a cut-down input may leave out. */
const OUTCOME_IDS = new Map([...fx.searchPage1.issues, ...fx.searchPage2.issues].filter((i) => i.fields.issuetype.name === 'Outcome').map((i) => [i.key, i.id]));

/**
 * A cut-down input: only the issues named (by key, from the book) or given (already
 * changed). It has no histories unless `over.changelogs` says so, and links to issues
 * that were cut are dropped, so what is left is consistent. DEMO-3 carries Governance Mode
 * Advice with no history naming who gave it, which C16 reports as an error; the advice is
 * cleared here so that other cases stand alone, unless `keepAdvice` is set (C16's own test).
 * An Outcome ID that names an Outcome of the book that was cut is cleared too.
 */
export function inputFor(issues: ReadonlyArray<string | JiraIssue>, over: Partial<NormaliserInput> = {}, keepAdvice = false): NormaliserInput {
  const list = issues.map((i) => (typeof i === 'string' ? fixtureIssue(i) : i));
  const ids = new Set(list.map((i) => i.id));
  for (const issue of list) {
    if (!keepAdvice && FIELD_MAP_A.governanceModeAdvice! in issue.fields) issue.fields[FIELD_MAP_A.governanceModeAdvice!] = null;
    if (Array.isArray(issue.fields.issuelinks))
      issue.fields.issuelinks = issue.fields.issuelinks.filter((l) => !l.type || ids.has((l.inwardIssue ?? l.outwardIssue)!.id));
    const outcomeId = issue.fields[FIELD_MAP_A.outcomeId!];
    const outcomeIssue = typeof outcomeId === 'string' ? OUTCOME_IDS.get(outcomeId) : undefined;
    if (outcomeIssue && !ids.has(outcomeIssue)) issue.fields[FIELD_MAP_A.outcomeId!] = null;
  }
  return bookInput({ issues: list, changelogs: new Map(), ...over });
}

/** A changelog map from `{ issueId: histories }`. */
export function changelogsOf(entries: Record<string, JiraChangelogHistory[]>): Map<string, JiraChangelogHistory[]> {
  return new Map(Object.entries(entries));
}

// ---------------------------------------------------------------------------
// Changing a copy of an issue
// ---------------------------------------------------------------------------

/** A status as an issue carries it, by name, with its category from `statuses.json`. */
export function statusOf(name: string): JiraIssueStatus {
  const found = fx.statuses.find((s) => s.name === name);
  if (!found) throw new Error(`No fixture status ${name}`);
  return { id: found.id, name: found.name, statusCategory: structuredClone(found.statusCategory) };
}

/** The parent reference Jira sends for `issue`. */
export function parentRefOf(issue: JiraIssue): JiraParentRef {
  return {
    id: issue.id,
    key: issue.key,
    fields: { summary: issue.fields.summary, status: structuredClone(issue.fields.status), issuetype: structuredClone(issue.fields.issuetype) },
  };
}

export function userOf(accountId: string): JiraUser {
  const found = USERS.find((u) => u.accountId === accountId);
  if (found) return structuredClone(found);
  // The deleted user: Jira still names the account on the issue.
  return { accountId, accountType: 'atlassian', displayName: 'Former user', active: false };
}

/** A select value as Jira sends it. */
export function option(value: string): { value: string; id: string } {
  return { value, id: '19999' };
}

/** Atlassian Document Format: a string is a paragraph, `{ list }` is a bullet list. */
export function adf(...blocks: Array<string | { list: string[] }>): JiraAdfDocument {
  return {
    type: 'doc',
    version: 1,
    content: blocks.map((b) =>
      typeof b === 'string'
        ? { type: 'paragraph', content: [{ type: 'text', text: b }] }
        : { type: 'bulletList', content: b.list.map((t) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] })) },
    ),
  };
}

/** Issue fields that are not custom fields: set by their own property name. */
const NATIVE_FIELDS = new Set(['summary', 'labels', 'duedate', 'description', 'resolutiondate', 'created', 'updated', 'issuelinks']);

/** A full issue has `created`; a parent reference does not. */
function isIssue(p: JiraIssue | JiraParentRef): p is JiraIssue {
  return p.fields !== undefined && 'created' in p.fields;
}

export interface IssueEdit {
  key?: string;
  id?: string;
  /** Status name (from `statuses.json`). */
  status?: string;
  /** Account id of the assignee, or null for unassigned. */
  assignee?: string | null;
  /** The parent issue, or null for none. */
  parent?: JiraIssue | JiraParentRef | null;
  /** Field values by logical key (`riskTier`, `points`, `core.tech-lead`, `sprint`, ...) or native name (`summary`, `labels`, `duedate`). */
  fields?: Record<string, unknown>;
  /** Drop every link (a copy shares link ids with its original). */
  noLinks?: boolean;
}

/** A changed copy of `issue`. */
export function edit(issue: JiraIssue, e: IssueEdit): JiraIssue {
  const copy = structuredClone(issue);
  if (e.key !== undefined) {
    copy.key = e.key;
    copy.fields.project = { ...copy.fields.project, key: e.key.split('-')[0]! };
  }
  if (e.id !== undefined) copy.id = e.id;
  if (e.status !== undefined) copy.fields.status = statusOf(e.status);
  if (e.assignee !== undefined) copy.fields.assignee = e.assignee === null ? null : userOf(e.assignee);
  if (e.parent !== undefined) {
    if (e.parent === null) delete copy.fields.parent;
    else copy.fields.parent = isIssue(e.parent) ? parentRefOf(e.parent) : structuredClone(e.parent);
  }
  if (e.noLinks) copy.fields.issuelinks = [];
  for (const [name, value] of Object.entries(e.fields ?? {})) {
    if (NATIVE_FIELDS.has(name)) {
      copy.fields[name] = value;
      continue;
    }
    const id = FIELD_MAP_A[name];
    if (!id) throw new Error(`No field id for ${name}`);
    copy.fields[id] = value;
  }
  return copy;
}

/** A Jira Work Product under TD-1001. The test may override the site fields with edit(). */
export function productIssue(label = 'Test results', status = 'Complete', key = 'DEMO-501') {
  const product = edit(fixtureIssue('DEMO-20'), {
    id: String(30000 + Number(key.split('-')[1])), key, status, assignee: ACCT.ada, parent: fixtureIssue('DEMO-3'), noLinks: true,
    fields: { summary: label, workProductType: option(label), documentLink: 'https://docs.example.com/' + key },
  });
  product.fields.issuetype = { ...product.fields.issuetype, id: '10401', name: 'Work Product' };
  return product;
}

/** The value of a field on an issue by logical key (for building expected-to-differ copies). */
export function fieldOf(issue: JiraIssue, name: string): unknown {
  if (NATIVE_FIELDS.has(name)) return issue.fields[name];
  return issue.fields[FIELD_MAP_A[name]!];
}

/** A link entry on `issue` pointing at `other` as the outward (`this ... other`) end, with a key of its own choosing. */
export function outwardLink(typeName: string, linkId: string, other: { id: string; key: string }): JiraIssueLink {
  const type = [...fx.searchPage1.issues, ...fx.searchPage2.issues].flatMap((i) => i.fields.issuelinks).find((l) => l.type.name === typeName)?.type;
  if (!type) throw new Error(`No fixture link type ${typeName}`);
  return { id: linkId, type: structuredClone(type), outwardIssue: { id: other.id, key: other.key } };
}

/** The other end, for the issue that is linked to. */
export function inwardLink(typeName: string, linkId: string, other: { id: string; key: string }): JiraIssueLink {
  const l = outwardLink(typeName, linkId, other);
  return { id: l.id, type: l.type, inwardIssue: l.outwardIssue };
}

// ---------------------------------------------------------------------------
// Histories
// ---------------------------------------------------------------------------

/** A status change as one history entry, with a Return Reason in the same entry when `reason` is a string. */
export function move(id: string, created: string, authorAccountId: string, fromStatus: string, toStatus: string, reason?: string): JiraChangelogHistory {
  const from = statusOf(fromStatus);
  const to = statusOf(toStatus);
  const author = userOf(authorAccountId);
  const items: JiraChangelogHistory['items'] = [{ field: 'status', fieldId: 'status', fieldtype: 'jira', from: from.id, fromString: from.name, to: to.id, toString: to.name }];
  if (reason !== undefined) {
    items.push({ field: 'Return Reason', fieldId: FIELD_MAP_A.returnReason, fieldtype: 'custom', from: null, fromString: null, to: null, toString: reason });
  }
  return { id, author: { accountId: author.accountId, accountType: author.accountType, displayName: author.displayName, active: author.active }, created, items };
}

/** A `+0000` timestamp as Jira writes it. */
export function jiraTime(isoZ: string): string {
  return isoZ.replace('Z', '+0000');
}

// ---------------------------------------------------------------------------
// Sprints
// ---------------------------------------------------------------------------

export function sprintValue(id: number, state: 'future' | 'active' | 'closed'): Record<string, unknown> {
  return { id, name: `Sprint ${id}`, state, boardId: 42 };
}

/** A copy whose only links go out to `others`. */
export function linked(issue: JiraIssue, typeName: string, ...others: Array<{ id: string; key: string }>): JiraIssue {
  const copy = edit(issue, { noLinks: true });
  copy.fields.issuelinks = others.map((o, n) => outwardLink(typeName, String(59200 + n), o));
  return copy;
}

/** `inputFor`, but the issues given keep their links to issues that are not in the input. */
export function withLinks(issues: ReadonlyArray<string | JiraIssue>, over: Partial<NormaliserInput> = {}): NormaliserInput {
  const links = new Map(issues.flatMap((i) => (typeof i === 'string' ? [] : [[i.id, i.fields.issuelinks] as const])));
  const input = inputFor(issues, over);
  for (const i of input.issues) if (links.has(i.id)) i.fields.issuelinks = links.get(i.id)!;
  return input;
}
