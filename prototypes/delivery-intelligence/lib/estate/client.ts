/**
 * The estate scanner's own read-only Jira client (packet 08, section 2). It has its own list of allowed
 * requests, so the sync never gains these endpoints and this never gains the sync's. The address, the
 * queue, retries and limits are the shared transport's.
 *
 * A short list is never returned as a complete one: a page in an unexpected shape, one that says more
 * follows and gives nothing, or one that gives fewer than its `total`, is an error. One item in an
 * unexpected shape is not: it comes back marked with `ODD` and the reason, and the scan decides what it
 * means (packet 08, section 8). Items that belong to one team-managed project are dropped before any check.
 *
 * The paths, their page limits and scopes were checked on 20 December 2026 against Atlassian's published
 * API description, https://developer.atlassian.com/cloud/jira/platform/swagger-v3.v3.json, and for
 * boards https://developer.atlassian.com/cloud/jira/software/swagger.v3.json.
 */
import { JiraError } from '@/lib/sync/jira/errors';
import { createJiraTransport, type AllowedRequest, type JiraTransportOptions } from '@/lib/sync/jira/transport';

type Row = Record<string, unknown>;

interface Endpoint extends AllowedRequest {
  /** The granular scopes Atlassian lists for it. */
  scopes: readonly string[];
}

const ID = '[1-9]\\d*';
const endpoint = (method: 'GET' | 'POST', label: string, scopes: string[]): Endpoint => ({
  method,
  label,
  pattern: new RegExp(`^${label.replace(/[.]/g, '\\.').replace('{fieldId}', `customfield_${ID}`).replace(/\{\w+\}/g, ID)}$`),
  scopes: scopes.map((s) => (s.includes('software') ? s : `${s}:jira`)),
});

const PEOPLE_SCOPES = ['read:application-role', 'read:avatar', 'read:group', 'read:project-category', 'read:project', 'read:user', 'read:issue-type'];

/** Every request the scanner may send. Read only: the one POST is a count, which changes nothing. */
export const ESTATE_REQUESTS: readonly Endpoint[] = [
  endpoint('GET', '/rest/api/3/project/search', [...PEOPLE_SCOPES, 'read:project.property', 'read:issue-type-hierarchy', 'read:project-version', 'read:project.component']),
  endpoint('GET', '/rest/api/3/issuetype', ['read:issue-type', 'read:avatar', 'read:project-category', 'read:project']),
  endpoint('GET', '/rest/api/3/issuetypescheme/mapping', ['read:issue-type-scheme']),
  endpoint('GET', '/rest/api/3/issuetypescheme/project', ['read:issue-type-scheme']),
  endpoint('GET', '/rest/api/3/workflowscheme/project', ['read:workflow-scheme', 'read:workflow', ...PEOPLE_SCOPES]),
  endpoint('GET', '/rest/api/3/workflowscheme/{id}', ['read:workflow-scheme', ...PEOPLE_SCOPES]),
  endpoint('GET', '/rest/api/3/workflows/search', ['read:workflow']),
  endpoint('GET', '/rest/api/3/field/search', ['read:field', 'read:field-configuration']),
  endpoint('GET', '/rest/api/3/field/{fieldId}/context', ['read:field', 'read:custom-field-contextual-configuration']),
  endpoint('GET', '/rest/api/3/field/{fieldId}/context/issuetypemapping', ['read:field']),
  endpoint('GET', '/rest/api/3/field/{fieldId}/context/projectmapping', ['read:field']),
  endpoint('GET', '/rest/api/3/field/{fieldId}/context/{contextId}/option', ['read:field.option']),
  endpoint('GET', '/rest/api/3/config/fieldschemes/projects', ['read:field-configuration-scheme']),
  endpoint('GET', '/rest/api/3/config/fieldschemes/{id}/fields', ['read:field-configuration']),
  endpoint('GET', '/rest/api/3/issuetypescreenscheme/mapping', ['read:issue-type-screen-scheme']),
  endpoint('GET', '/rest/api/3/issuetypescreenscheme/project', ['read:issue-type-screen-scheme']),
  endpoint('GET', '/rest/api/3/screenscheme', ['read:screen-scheme', 'read:issue-type-screen-scheme']),
  endpoint('GET', '/rest/api/3/screens/{screenId}/tabs', ['read:screen-tab']),
  endpoint('GET', '/rest/api/3/screens/{screenId}/tabs/{tabId}/fields', ['read:screenable-field']),
  endpoint('GET', '/rest/api/3/issueLinkType', ['read:issue-link-type']),
  endpoint('GET', '/rest/agile/1.0/board', ['read:board-scope:jira-software', 'read:project', 'read:issue-details']),
  endpoint('POST', '/rest/api/3/search/approximate-count', ['read:issue-details', 'read:field.default-value', 'read:field.option', 'read:field', 'read:group']),
];

/** All the scopes a scan uses, sorted. Every one only reads. */
export const ESTATE_SCOPES: readonly string[] = [...new Set(ESTATE_REQUESTS.flatMap((r) => r.scopes))].sort();

const PAGE_SIZE = 100;
/** Reads that name projects take this many at a time. */
export const PROJECT_BATCH = 50;
/** A page that never says it is the last cannot run for ever. */
const MAX_PAGES = 10_000;

const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown) => (typeof value === 'string' && value !== '') || (typeof value === 'number' && Number.isSafeInteger(value));
const isText = (value: unknown) => typeof value === 'string';
const isTextList = (value: unknown) => Array.isArray(value) && value.every(isText);
const isRowList = (value: unknown) => Array.isArray(value) && value.every(isRow);

type Shape = Record<string, (value: unknown) => boolean>;
/** An answer that cannot be used: in another shape, cut short, or empty where Jira always has something. */
export class OddAnswer extends JiraError {}
const badShape = (path: string) => new OddAnswer(`GET ${path}: the response was not in the expected shape, so it was not used.`);

/** The key under which an item of a list that is not in the expected shape carries why. Only the names of its keys are said, never a value. */
export const ODD: unique symbol = Symbol('odd item');
type Marked = Row & { [ODD]?: string };
/** Why an item of a list is not in the expected shape, or null when it is. */
export const oddOf = (row: Row): string | null => (row as Marked)[ODD] ?? null;
const markOdd = (row: Row, why: string): Row => Object.assign({ ...row }, { [ODD]: why });
/** A type or workflow of one team-managed project. Its shape is no concern of the scan. */
const isProjectScoped = (row: Row) => isRow(row.scope) && row.scope.type === 'PROJECT';
const isLevel = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value);

/** Each item on its own: one that is not in the shape is marked, not thrown. Items `keep` refuses are dropped first. */
function sift(path: string, rows: unknown, shape: Shape, keep: (row: Row) => boolean = () => true): Row[] {
  if (!Array.isArray(rows)) throw badShape(path);
  const out: Row[] = [];
  for (const row of rows as unknown[]) {
    if (!isRow(row)) {
      out.push(markOdd({}, 'an item was not an object'));
      continue;
    }
    if (!keep(row)) continue;
    const wrong = Object.keys(shape).filter((key) => !shape[key]!(row[key]));
    out.push(wrong.length === 0 ? row : markOdd(row, `${wrong.join(', ')} not in the expected form`));
  }
  return out;
}

interface ListOptions {
  /** Check each item on its own (see `sift`). Otherwise one odd item makes the whole list an error. */
  each?: boolean;
  keep?: (row: Row) => boolean;
  /** The list must hold exactly its `total`, and say it. */
  whole?: boolean;
  /** Sees the whole reply of each page, for what comes beside the values. */
  onPage?: (body: Row) => void;
}

export interface EstateClient {
  /** Live and archived. Each with `key`, `name`, `simplified`, `lead`, and, when Jira sends them, `archived` and `insight`. */
  projects(key?: string): Promise<Row[]>;
  issueTypes(): Promise<Row[]>;
  linkTypes(): Promise<Row[]>;
  customFields(): Promise<Row[]>;
  /** Every workflow on the site, each with its statuses by name and category in place of references. */
  workflows(): Promise<Row[]>;
  issueTypeSchemesOf(projectIds: string[]): Promise<Row[]>;
  workflowSchemesOf(projectIds: string[]): Promise<Row[]>;
  fieldSchemesOf(projectIds: string[]): Promise<Row[]>;
  screenSchemesOf(projectIds: string[]): Promise<Row[]>;
  /** The ids of its issue types. */
  issueTypeScheme(id: string): Promise<string[]>;
  workflowScheme(id: string): Promise<Row>;
  fieldScheme(id: string): Promise<Row[]>;
  issueTypeScreenScheme(id: string): Promise<Row[]>;
  /** Null when Jira has no such screen scheme. */
  screenScheme(id: string): Promise<Row | null>;
  /** The ids of the fields on any of its tabs. */
  screen(id: string): Promise<string[]>;
  contexts(fieldId: string): Promise<Row[]>;
  contextIssueTypes(fieldId: string): Promise<Row[]>;
  contextProjects(fieldId: string): Promise<Row[]>;
  options(fieldId: string, contextId: string): Promise<Row[]>;
  /** How many boards each project has, by project id. Names and owners are never kept. */
  boardCounts(): Promise<Map<string, number>>;
  count(query: { projectId: string; issueTypeIds?: string[]; filledFieldId?: number }): Promise<number>;
  /** Requests sent to Jira, retries included. */
  readonly requestCount: number;
}

export function createEstateClient(options: JiraTransportOptions): EstateClient {
  const transport = createJiraTransport(options, ESTATE_REQUESTS);
  const api = '/rest/api/3';

  const get = (path: string, query?: URLSearchParams) => transport.request<unknown>({ method: 'GET', path, query });

  function check(path: string, rows: unknown, shape: Shape): Row[] {
    if (!isRowList(rows)) throw badShape(path);
    for (const row of rows as Row[]) for (const [key, valid] of Object.entries(shape)) if (!valid(row[key])) throw badShape(path);
    return rows as Row[];
  }

  /** Every page of a list. */
  async function all(path: string, params: Array<[string, string]>, shape: Shape, list: ListOptions = {}): Promise<Row[]> {
    const out: Row[] = [];
    let startAt = 0;
    let read = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await get(path, new URLSearchParams([...params, ['startAt', String(startAt)], ['maxResults', String(PAGE_SIZE)]]));
      if (!isRow(body) || typeof body.isLast !== 'boolean' || !Array.isArray(body.values)) throw badShape(path);
      const given = body.values.length;
      const values = list.each ? sift(path, body.values, shape, list.keep) : check(path, body.values, shape);
      list.onPage?.(body);
      out.push(...values);
      read += given;
      const total = body.total;
      // A total below what was read, or a whole list that holds less than it says, is cut short.
      if (typeof total === 'number' && total < read) throw incomplete(path);
      if (body.isLast) {
        if (list.whole && (typeof total !== 'number' || total !== read)) throw incomplete(path);
        return out;
      }
      // Jira may give smaller pages than it was asked for, and says so in `maxResults`.
      const size = body.maxResults;
      if (given === 0 || typeof size !== 'number' || !Number.isSafeInteger(size) || size < given) {
        throw new OddAnswer(`GET ${path}: Jira said more follows but gave no way to read it, so the list is incomplete.`);
      }
      startAt += size;
    }
    throw new OddAnswer(`GET ${path} did not end after ${MAX_PAGES} pages. Stopping.`);
  }
  const incomplete = (path: string) => new OddAnswer(`GET ${path}: Jira gave fewer items than its total, so the list is incomplete.`);

  const naming = (projectIds: string[]) => projectIds.map((id): [string, string] => ['projectId', id]);
  const context = (fieldId: string, rest = '') => `${api}/field/${fieldId}/context${rest}`;

  return {
    projects: (key) =>
      all(
        `${api}/project/search`,
        [['status', 'live'], ['status', 'archived'], ['expand', 'insight,lead'], ['orderBy', 'key'], ...(key ? [['keys', key] as [string, string]] : [])],
        { id: isId, key: isText, name: isText },
        { whole: true },
      ),

    issueTypes: async () => sift(`${api}/issuetype`, await get(`${api}/issuetype`), { id: isId, name: isText, hierarchyLevel: isLevel }, (x) => !isProjectScoped(x)),

    async linkTypes() {
      const path = `${api}/issueLinkType`;
      const body = await get(path);
      return sift(path, isRow(body) ? body.issueLinkTypes : null, { name: isText, inward: isText, outward: isText });
    },

    customFields: () => all(`${api}/field/search`, [['type', 'custom']], { id: isId, name: isText, schema: isRow }, { each: true }),

    async workflows() {
      const path = `${api}/workflows/search`;
      const statuses = new Map<string, { name: string; category: string }>();
      const found = await all(
        path,
        [['expand', 'values.transitions']],
        { id: isId, name: isText, statuses: isRowList, transitions: isRowList },
        {
          each: true,
          keep: (w) => !isProjectScoped(w),
          onPage: (body) => {
            // A status in another shape is left out. A workflow that uses it then cannot be read.
            for (const s of sift(path, body.statuses, { statusReference: isText, name: isText, statusCategory: isText }))
              if (oddOf(s) === null) statuses.set(s.statusReference as string, { name: s.name as string, category: s.statusCategory as string });
          },
        },
      );
      return found.map((w) => {
        if (oddOf(w) !== null) return w;
        const why = unreadableWorkflow(w, statuses);
        return typeof why === 'string' ? markOdd({ id: w.id, name: w.name }, why) : why;
      });
    },

    issueTypeSchemesOf: (ids) => all(`${api}/issuetypescheme/project`, naming(ids), { issueTypeScheme: isRow, projectIds: isTextList }, { each: true }),
    screenSchemesOf: (ids) => all(`${api}/issuetypescreenscheme/project`, naming(ids), { issueTypeScreenScheme: isRow, projectIds: isTextList }, { each: true }),
    fieldSchemesOf: (ids) => all(`${api}/config/fieldschemes/projects`, naming(ids), { projectId: isId, schemeId: isId }, { each: true }),
    async workflowSchemesOf(ids) {
      const path = `${api}/workflowscheme/project`;
      const body = await get(path, new URLSearchParams(naming(ids)));
      return sift(path, isRow(body) ? body.values : null, { workflowScheme: isRow, projectIds: isTextList });
    },

    issueTypeScheme: async (id) => (await all(`${api}/issuetypescheme/mapping`, [['issueTypeSchemeId', id]], { issueTypeId: isId })).map((m) => String(m.issueTypeId)),
    async workflowScheme(id) {
      const path = `${api}/workflowscheme/${id}`;
      return check(path, [await get(path)], { defaultWorkflow: isText })[0]!;
    },
    fieldScheme: (id) => all(`${api}/config/fieldschemes/${id}/fields`, [], { fieldId: isText }),
    issueTypeScreenScheme: (id) => all(`${api}/issuetypescreenscheme/mapping`, [['issueTypeScreenSchemeId', id]], { issueTypeId: isId, screenSchemeId: isId }),
    screenScheme: async (id) => (await all(`${api}/screenscheme`, [['id', id]], { id: isId, screens: isRow })).find((s) => String(s.id) === id) ?? null,
    async screen(id) {
      const path = `${api}/screens/${id}/tabs`;
      const fields = new Set<string>();
      const tabs = check(path, await get(path), { id: isId });
      // Jira gives every screen a tab. None means the answer cannot be trusted, not that the screen shows nothing.
      if (tabs.length === 0) throw new OddAnswer(`GET ${path}: Jira gave the screen no tabs, so it was not used.`);
      for (const tab of tabs) {
        const tabPath = `${path}/${tab.id}/fields`;
        for (const field of check(tabPath, await get(tabPath), { id: isText })) fields.add(field.id as string);
      }
      return [...fields].sort();
    },

    contexts: (fieldId) => all(context(fieldId), [], { id: isId, isGlobalContext: (v) => typeof v === 'boolean' }),
    contextIssueTypes: (fieldId) => all(context(fieldId, '/issuetypemapping'), [], { contextId: isId }),
    contextProjects: (fieldId) => all(context(fieldId, '/projectmapping'), [], { contextId: isId }),
    options: (fieldId, contextId) => all(context(fieldId, `/${contextId}/option`), [], { id: isId, value: isText }),

    async boardCounts() {
      const counts = new Map<string, number>();
      for (const board of await all('/rest/agile/1.0/board', [], { id: isId })) {
        const projectId = isRow(board.location) ? board.location.projectId : undefined;
        if (isId(projectId)) counts.set(String(projectId), (counts.get(String(projectId)) ?? 0) + 1);
      }
      return counts;
    },

    async count({ projectId, issueTypeIds, filledFieldId }) {
      const path = `${api}/search/approximate-count`;
      // Ids only. Nothing a person typed goes into the query.
      for (const id of [projectId, ...(issueTypeIds ?? []), ...(filledFieldId === undefined ? [] : [String(filledFieldId)])])
        if (!new RegExp(`^${ID}$`).test(id)) throw new JiraError(`POST ${path}: an id in the query was not a number.`);
      if (issueTypeIds?.length === 0) return 0;
      const jql = [
        `project = ${projectId}`,
        ...(issueTypeIds ? [`issuetype in (${issueTypeIds.join(', ')})`] : []),
        ...(filledFieldId === undefined ? [] : [`cf[${filledFieldId}] is not EMPTY`]),
        // Issues with a security level are not counted either (packet 13, 6.2; review 13.1, S7).
        'level is EMPTY',
      ].join(' AND ');
      const body = await transport.request<unknown>({ method: 'POST', path, body: { jql } });
      if (!isRow(body) || typeof body.count !== 'number' || !Number.isSafeInteger(body.count) || body.count < 0)
        throw new OddAnswer(`POST ${path}: the response was not in the expected shape, so it was not used.`);
      return body.count;
    },

    get requestCount() {
      return transport.requestCount;
    },
  };
}

/**
 * A workflow with its statuses by name and category, or why it cannot be read. A transition with no
 * `toStatusReference` (Atlassian marks it optional) loops: it goes back to the status it came from, and a
 * global one goes from any status back to itself. Its `to` is then null.
 */
function unreadableWorkflow(w: Row, statuses: Map<string, { name: string; category: string }>): Row | string {
  const unknown = 'it names a status the reply does not list';
  const statusOf = (reference: unknown) => statuses.get(String(reference)) ?? null;
  const own = (w.statuses as Row[]).map((s) => statusOf(s.statusReference));
  if (own.length === 0) return 'it has no statuses';
  if (own.some((s) => s === null)) return unknown;
  const transitions: Row[] = [];
  for (const t of w.transitions as Row[]) {
    if (!['INITIAL', 'GLOBAL', 'DIRECTED'].includes(String(t.type)) || !isRowList(t.links ?? [])) return 'a transition is of no known type';
    const to = t.toStatusReference == null ? null : statusOf(t.toStatusReference);
    const from = ((t.links ?? []) as Row[]).filter((l) => l.fromStatusReference != null).map((l) => statusOf(l.fromStatusReference));
    if ((t.toStatusReference != null && to === null) || from.some((s) => s === null)) return unknown;
    transitions.push({ name: t.name, type: t.type, to: to?.name ?? null, from: from.map((s) => s!.name) });
  }
  return { id: w.id, name: w.name, statuses: own, transitions };
}
