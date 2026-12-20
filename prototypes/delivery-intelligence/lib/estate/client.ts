/**
 * The estate scanner's own read-only Jira client (packet 08, section 2). It has its own list of allowed
 * requests, so the sync never gains these endpoints and this never gains the sync's. The address, the
 * queue, retries and limits are the shared transport's.
 *
 * A short list is never returned as a complete one: a page in an unexpected shape, or one that says more
 * follows and gives nothing, is an error.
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
const badShape = (path: string) => new JiraError(`GET ${path}: the response was not in the expected shape, so it was not used.`);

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

  /** Every page of a list. `onPage` sees the whole reply, for what comes beside the values. */
  async function all(path: string, params: Array<[string, string]>, shape: Shape, onPage?: (body: Row) => void): Promise<Row[]> {
    const out: Row[] = [];
    let startAt = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await get(path, new URLSearchParams([...params, ['startAt', String(startAt)], ['maxResults', String(PAGE_SIZE)]]));
      if (!isRow(body) || typeof body.isLast !== 'boolean') throw badShape(path);
      const values = check(path, body.values, shape);
      onPage?.(body);
      out.push(...values);
      if (body.isLast) return out;
      // Jira may give smaller pages than it was asked for, and says so in `maxResults`.
      const size = body.maxResults;
      if (values.length === 0 || typeof size !== 'number' || !Number.isSafeInteger(size) || size < values.length) {
        throw new JiraError(`GET ${path}: Jira said more follows but gave no way to read it, so the list is incomplete.`);
      }
      startAt += size;
    }
    throw new JiraError(`GET ${path} did not end after ${MAX_PAGES} pages. Stopping.`);
  }

  const naming = (projectIds: string[]) => projectIds.map((id): [string, string] => ['projectId', id]);
  const context = (fieldId: string, rest = '') => `${api}/field/${fieldId}/context${rest}`;

  return {
    projects: (key) =>
      all(
        `${api}/project/search`,
        [['status', 'live'], ['status', 'archived'], ['expand', 'insight,lead'], ['orderBy', 'key'], ...(key ? [['keys', key] as [string, string]] : [])],
        { id: isId, key: isText, name: isText },
      ),

    issueTypes: async () => check(`${api}/issuetype`, await get(`${api}/issuetype`), { id: isId, name: isText, hierarchyLevel: (v) => typeof v === 'number' }),

    async linkTypes() {
      const path = `${api}/issueLinkType`;
      const body = await get(path);
      return check(path, isRow(body) ? body.issueLinkTypes : null, { name: isText, inward: isText, outward: isText });
    },

    customFields: () => all(`${api}/field/search`, [['type', 'custom']], { id: isId, name: isText, schema: isRow }),

    async workflows() {
      const path = `${api}/workflows/search`;
      const statuses = new Map<string, { name: string; category: string }>();
      const found = await all(path, [['expand', 'values.transitions']], { id: isId, name: isText, statuses: isRowList, transitions: isRowList }, (body) => {
        for (const s of check(path, body.statuses, { statusReference: isText, name: isText, statusCategory: isText }))
          statuses.set(s.statusReference as string, { name: s.name as string, category: s.statusCategory as string });
      });
      const statusOf = (reference: unknown) => {
        const status = statuses.get(String(reference));
        if (!status) throw badShape(path);
        return status;
      };
      return found.map((w) => ({
        id: w.id,
        name: w.name,
        scope: w.scope,
        statuses: (w.statuses as Row[]).map((s) => statusOf(s.statusReference)),
        transitions: (w.transitions as Row[]).map((t) => {
          if (!['INITIAL', 'GLOBAL', 'DIRECTED'].includes(String(t.type)) || !isRowList(t.links ?? [])) throw badShape(path);
          return {
            name: t.name,
            type: t.type,
            to: statusOf(t.toStatusReference).name,
            from: ((t.links ?? []) as Row[]).filter((l) => l.fromStatusReference != null).map((l) => statusOf(l.fromStatusReference).name),
          };
        }),
      }));
    },

    issueTypeSchemesOf: (ids) => all(`${api}/issuetypescheme/project`, naming(ids), { issueTypeScheme: isRow, projectIds: isTextList }),
    screenSchemesOf: (ids) => all(`${api}/issuetypescreenscheme/project`, naming(ids), { issueTypeScreenScheme: isRow, projectIds: isTextList }),
    fieldSchemesOf: (ids) => all(`${api}/config/fieldschemes/projects`, naming(ids), { projectId: isId, schemeId: isId }),
    async workflowSchemesOf(ids) {
      const path = `${api}/workflowscheme/project`;
      const body = await get(path, new URLSearchParams(naming(ids)));
      return check(path, isRow(body) ? body.values : null, { workflowScheme: isRow, projectIds: isTextList });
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
      for (const tab of check(path, await get(path), { id: isId })) {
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
      ].join(' AND ');
      const body = await transport.request<unknown>({ method: 'POST', path, body: { jql } });
      if (!isRow(body) || typeof body.count !== 'number' || !Number.isSafeInteger(body.count) || body.count < 0)
        throw new JiraError(`POST ${path}: the response was not in the expected shape, so it was not used.`);
      return body.count;
    },

    get requestCount() {
      return transport.requestCount;
    },
  };
}
