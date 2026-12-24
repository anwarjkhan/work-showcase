/**
 * The endpoints of packet 08 section 2, answered from a built site. Anything else is refused
 * loudly: an unlisted path or method, a query parameter the endpoint does not take, a list
 * written with commas, more than 50 project ids in one read, an unbounded JQL query.
 */
import { SAMPLE_ORIGIN, SILOS, type ConfigField, type SampleProject } from './model';
import { CUSTOM_FIELDS } from '@/lib/jira/template';
import { jiraTime, userObject, type ContextRow, type Json, type ProjectRow, type Site } from './build';

export class FakeJiraRefusal extends Error {
  constructor(message: string) {
    super(`Fake Jira refused the request: ${message}`);
    this.name = 'FakeJiraRefusal';
  }
}

export interface FakeRequest {
  method: string;
  /** The path with no query. */
  path: string;
  query: URLSearchParams;
  body: string | null;
}

export interface FakeReply {
  status: number;
  body: unknown;
}

export interface RouteLimits {
  /** The most items a page holds, whatever the request asks for. */
  pageCap: number;
}

export const DEFAULT_LIMITS: RouteLimits = { pageCap: 100 };

/** The field scheme reads answer 400 to a larger page. The other lists send back fewer than were asked for. */
export const FIELD_SCHEME_MAX_RESULTS = 100;

/** Reads that name projects take 50 at a time. */
export const PROJECT_ID_BATCH = 50;

interface Route {
  method: 'GET' | 'POST';
  /** Path template. `{x}` matches one segment. */
  template: string;
  /** Query parameters the endpoint takes. */
  params: readonly string[];
  /** The ones that may repeat, each value a single id. */
  arrays?: readonly string[];
  handler: (ctx: Ctx) => FakeReply;
}

interface Ctx {
  site: Site;
  req: FakeRequest;
  limits: RouteLimits;
  args: Record<string, string>;
}

const notFound = (what: string): FakeReply => ({ status: 404, body: { errorMessages: [`${what} was not found.`], errors: {} } });
const badRequest = (what: string): FakeReply => ({ status: 400, body: { errorMessages: [what], errors: {} } });
const ok = (body: unknown): FakeReply => ({ status: 200, body });

function intParam(ctx: Ctx, name: string, fallback: number): number {
  const v = ctx.req.query.get(name);
  if (v === null) return fallback;
  if (!/^\d+$/.test(v)) throw new FakeJiraRefusal(`${name} must be a whole number, got "${v}"`);
  return Number(v);
}

interface Paged<T> {
  maxResults: number;
  startAt: number;
  total: number;
  isLast: boolean;
  nextPage?: string;
  values: T[];
}

function paged<T>(ctx: Ctx, items: T[], defaultMax = 50): Paged<T> {
  const startAt = intParam(ctx, 'startAt', 0);
  const maxResults = Math.min(Math.max(intParam(ctx, 'maxResults', defaultMax), 1), ctx.limits.pageCap);
  const values = items.slice(startAt, startAt + maxResults);
  const isLast = startAt + values.length >= items.length;
  let nextPage: string | undefined;
  if (!isLast) {
    const next = new URLSearchParams(ctx.req.query);
    next.set('startAt', String(startAt + maxResults));
    next.set('maxResults', String(maxResults));
    nextPage = `${SAMPLE_ORIGIN}${ctx.req.path}?${next.toString()}`;
  }
  return { ...(nextPage ? { nextPage } : {}), maxResults, startAt, total: items.length, isLast, values };
}

/** A page of the standard Jira shape, with `self` first. */
function pagedBody<T>(ctx: Ctx, items: T[], defaultMax = 50): Json {
  const p = paged(ctx, items, defaultMax);
  return { self: `${SAMPLE_ORIGIN}${ctx.req.path}`, ...(p.nextPage ? { nextPage: p.nextPage } : {}), maxResults: p.maxResults, startAt: p.startAt, total: p.total, isLast: p.isLast, values: p.values };
}

function projectIdsParam(ctx: Ctx, name = 'projectId'): string[] {
  const ids = ctx.req.query.getAll(name);
  if (ids.length === 0) throw new FakeJiraRefusal(`${name} is required`);
  if (ids.length > PROJECT_ID_BATCH) throw new FakeJiraRefusal(`${ids.length} project ids in one read; send ${PROJECT_ID_BATCH} at a time`);
  for (const id of ids) {
    if (!ctx.site.projects.some((p) => p.id === id)) throw new FakeJiraRefusal(`project id ${id} does not exist`);
  }
  return ids;
}

const idFilter = (ctx: Ctx, name: string): string[] | null => {
  const v = ctx.req.query.getAll(name);
  return v.length ? v : null;
};

// ---------------------------------------------------------------------------
// projects

function projectRaw(site: Site, row: ProjectRow, expand: string[]): Json {
  const p: SampleProject = row.project;
  const api = `${SAMPLE_ORIGIN}/rest/api/3`;
  const silo = SILOS.find((s) => s.id === p.silo)!;
  const catId = site.categoryIds.get(silo.id)!;
  const team = p.team === true;
  const archived = p.archived === true;
  const out: Json = {
    expand: 'description,lead,issueTypes,url,projectKeys,permissions,insight',
    self: `${api}/project/${row.id}`,
    id: row.id,
    key: p.key,
    ...(expand.includes('description') ? { description: `${p.name} (invented).` } : {}),
    ...(expand.includes('lead') ? { lead: userObject(site.estate.people[p.lead]!, api, SAMPLE_ORIGIN) } : {}),
    ...(expand.includes('url') ? { url: `${SAMPLE_ORIGIN}/browse/${p.key}` } : {}),
    ...(expand.includes('projectKeys') ? { projectKeys: [p.key] } : {}),
    name: p.name,
    avatarUrls: { '48x48': `${SAMPLE_ORIGIN}/project-avatar/${row.id}.png` },
    projectTypeKey: 'software',
    simplified: team,
    style: team ? 'next-gen' : 'classic',
    isPrivate: false,
    properties: {},
    entityId: `00000000-0000-4000-9000-${row.id.padStart(12, '0')}`,
    uuid: `00000000-0000-4000-9000-${row.id.padStart(12, '0')}`,
    projectCategory: { self: `${api}/projectCategory/${catId}`, id: catId, name: silo.name, description: silo.description },
  };
  // As in Atlassian's examples, a live project carries no `archived` flag at all.
  if (site.estate.experimental.projectStatus) {
    if (archived) {
      out.archived = true;
      out.archivedDate = '2026-07-01T09:00:00.000+0000';
      out.archivedBy = userObject(site.estate.people[p.archivedBy ?? p.lead]!, api, SAMPLE_ORIGIN);
    }
  }
  if (expand.includes('insight') && site.estate.experimental.insight && !p.noInsight) {
    const total = Object.values(p.usage.issues).reduce((a, b) => a + b, 0);
    out.insight = { totalIssueCount: total, ...(p.lastUpdated && total > 0 ? { lastIssueUpdateTime: jiraTime(p.lastUpdated) } : {}) };
  }
  return out;
}

const EXPAND_PROJECT = ['description', 'projectKeys', 'lead', 'issueTypes', 'url', 'insight'];

function projectSearch(ctx: Ctx): FakeReply {
  const { site, req } = ctx;
  const expand = (req.query.get('expand') ?? '').split(',').filter(Boolean);
  for (const e of expand) if (!EXPAND_PROJECT.includes(e)) throw new FakeJiraRefusal(`expand=${e} is not an expand option of the project search`);
  const status = req.query.getAll('status');
  for (const s of status) if (!['live', 'archived', 'deleted'].includes(s)) throw new FakeJiraRefusal(`status=${s} is not live, archived or deleted`);
  const wanted = site.estate.experimental.projectStatus && status.length > 0 ? status : ['live'];
  let rows = site.projects.filter((r) => {
    const archived = r.project.archived === true;
    return (archived && wanted.includes('archived')) || (!archived && wanted.includes('live'));
  });
  const keys = req.query.getAll('keys');
  if (keys.length) rows = rows.filter((r) => keys.includes(r.project.key));
  const idList = req.query.getAll('id');
  if (idList.length) rows = rows.filter((r) => idList.includes(r.id));
  const query = req.query.get('query');
  if (query) rows = rows.filter((r) => `${r.project.name} ${r.project.key}`.toLowerCase().includes(query.toLowerCase()));
  const orderBy = req.query.get('orderBy') ?? 'key';
  const sorted = [...rows];
  if (/^[+-]?key$/.test(orderBy)) sorted.sort((a, b) => a.project.key.localeCompare(b.project.key));
  else if (/^[+-]?name$/.test(orderBy)) sorted.sort((a, b) => a.project.name.localeCompare(b.project.name));
  else throw new FakeJiraRefusal(`orderBy=${orderBy} is not implemented by the fake`);
  if (orderBy.startsWith('-')) sorted.reverse();
  const p = paged(ctx, sorted, 50);
  return ok({
    self: `${SAMPLE_ORIGIN}${req.path}`,
    ...(p.nextPage ? { nextPage: p.nextPage } : {}),
    maxResults: p.maxResults,
    startAt: p.startAt,
    total: p.total,
    isLast: p.isLast,
    values: p.values.map((r) => projectRaw(site, r, expand)),
  });
}

// ---------------------------------------------------------------------------
// counts

const parseJql = (jql: string) => {
  const parts = jql.trim().split(/\s+AND\s+/i);
  let project: string | null = null;
  let types: string[] | null = null;
  let field: { customId: number } | { name: string } | null = null;
  for (const part of parts) {
    let m: RegExpMatchArray | null;
    if ((m = part.match(/^project\s*=\s*"?([A-Za-z0-9_]+)"?$/i))) project = m[1]!;
    else if ((m = part.match(/^issuetype\s*=\s*"?([^"]+?)"?$/i))) types = [m[1]!];
    else if ((m = part.match(/^issuetype\s+in\s*\((.+)\)$/i))) types = m[1]!.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    else if ((m = part.match(/^cf\[(\d+)\]\s+is\s+not\s+EMPTY$/i))) field = { customId: Number(m[1]) };
    else if ((m = part.match(/^"([^"]+)"\s+is\s+not\s+EMPTY$/i))) field = { name: m[1]! };
    // The sample site has no issue security: every issue has no level.
    else if (/^level\s+is\s+EMPTY$/i.test(part)) continue;
    else throw new FakeJiraRefusal(`JQL clause "${part}" is not one the fake understands`);
  }
  return { project, types, field };
};

function approximateCount(ctx: Ctx): FakeReply {
  const { site, req } = ctx;
  let body: unknown;
  try {
    body = JSON.parse(req.body ?? '');
  } catch {
    throw new FakeJiraRefusal('the count body is not JSON');
  }
  const jql = (body as { jql?: unknown } | null)?.jql;
  if (typeof jql !== 'string') throw new FakeJiraRefusal('the count body has no jql string');
  const q = parseJql(jql);
  if (!q.project) return badRequest('Unbounded JQL queries are not allowed here. Please add a search restriction to your query.');
  // JQL takes a project's key or id, and an issue type's name or id.
  const row = site.projects.find((r) => r.project.key.toLowerCase() === q.project!.toLowerCase() || r.id === q.project);
  if (!row) return badRequest(`The value '${q.project}' does not exist for the field 'project'.`);
  if (row.project.unreadable?.includes('counts')) return { status: 403, body: { errorMessages: ['You do not have permission to read this.'], errors: {} } };
  const usage = site.usage.get(row.project.key)!;
  if (usage.model.hidden) return ok({ count: 0 });
  // Which template field the filter means.
  let templateKey: string | null | undefined;
  let configField: ConfigField | undefined;
  if (q.field) {
    const siteField = 'customId' in q.field ? site.siteFieldByCustomId.get(q.field.customId) : undefined;
    const byName = 'name' in q.field ? site.estate.fields.filter((f) => f.name.toLowerCase() === (q.field as { name: string }).name.toLowerCase()) : [];
    if ('customId' in q.field && !siteField) return badRequest(`Field 'cf[${q.field.customId}]' does not exist or you do not have permission to view it.`);
    if ('name' in q.field && byName.length !== 1) return badRequest(`Field '${(q.field as { name: string }).name}' does not exist or you do not have permission to view it.`);
    const f = siteField ?? byName[0]!;
    configField = (row.project.withoutFields ?? []).includes(f.key) ? undefined : row.config?.fields.find((cf) => cf.field === f.key);
    templateKey = configField ? (f.stands ?? `unrelated:${f.key}`) : null;
  }
  const typeNames = q.types?.map((t) => String(site.issueTypes.find((x) => x.id === t)?.name ?? t)) ?? Object.keys(usage.model.issues);
  let count = 0;
  for (const name of typeNames) {
    const exact = Object.keys(usage.model.issues).find((n) => n.toLowerCase() === name.toLowerCase());
    if (!exact && !site.issueTypes.some((t) => String(t.name).toLowerCase() === name.toLowerCase())) {
      return badRequest(`The issue type selected is invalid.`);
    }
    const n = exact ? (usage.model.issues[exact] ?? 0) : 0;
    if (!q.field) {
      count += n;
      continue;
    }
    if (templateKey === null || templateKey === undefined) continue;
    const typeId = usage.typeNames.get(name.toLowerCase());
    const applies = typeId !== undefined && fieldAppliesTo(configField!, templateKey, typeId);
    if (!applies) continue;
    count += usage.model.filled?.[templateKey]?.[exact ?? name] ?? n;
  }
  return ok({ count });
}

/** Nobody can fill a field on an issue type it has no context for, or that the field scheme leaves out. */
function fieldAppliesTo(field: ConfigField, templateKey: string, typeId: string): boolean {
  if (field.onlyTypes && !field.onlyTypes.includes(typeId)) return false;
  if (!field.contexts.some((c) => c.types === 'any' || c.types.includes(typeId))) return false;
  if (templateKey.startsWith('unrelated:')) return true;
  const def = CUSTOM_FIELDS.find((f) => f.key === templateKey);
  return def ? (def.on as string[]).includes(typeId) : false;
}

// ---------------------------------------------------------------------------
// the table

const PAGE = ['startAt', 'maxResults'] as const;

export const ROUTES: readonly Route[] = [
  { method: 'GET', template: '/rest/api/3/project/search', params: [...PAGE, 'orderBy', 'id', 'keys', 'query', 'typeKey', 'categoryId', 'action', 'expand', 'status'], arrays: ['id', 'keys', 'status'], handler: projectSearch },
  { method: 'GET', template: '/rest/api/3/issuetype', params: [], handler: ({ site }) => ok(site.issueTypes) },
  {
    method: 'GET',
    template: '/rest/api/3/issuetypescheme',
    params: [...PAGE, 'id', 'orderBy', 'expand', 'queryString'],
    arrays: ['id'],
    handler: (ctx) => {
      const ids = idFilter(ctx, 'id');
      const rows = ctx.site.issueTypeSchemes.filter((r) => !ids || ids.includes(String(r.raw.id)));
      return ok(pagedBody(ctx, rows.map((r) => r.raw)));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/issuetypescheme/mapping',
    params: [...PAGE, 'issueTypeSchemeId'],
    arrays: ['issueTypeSchemeId'],
    handler: (ctx) => {
      const ids = idFilter(ctx, 'issueTypeSchemeId');
      const values = ctx.site.issueTypeSchemes
        .filter((r) => !ids || ids.includes(String(r.raw.id)))
        .flatMap((r) => r.issueTypeIds.map((t) => ({ issueTypeSchemeId: String(r.raw.id), issueTypeId: t })));
      return ok(pagedBody(ctx, values));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/issuetypescheme/project',
    params: [...PAGE, 'projectId'],
    arrays: ['projectId'],
    handler: (ctx) => {
      const wanted = projectIdsParam(ctx);
      const values = ctx.site.issueTypeSchemes
        .map((r) => ({ issueTypeScheme: r.raw, projectIds: r.projectIds.filter((id) => wanted.includes(id)) }))
        .filter((r) => r.projectIds.length > 0);
      return ok(pagedBody(ctx, values));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/workflowscheme/project',
    params: ['projectId'],
    arrays: ['projectId'],
    handler: (ctx) => {
      const wanted = projectIdsParam(ctx);
      const values = ctx.site.workflowSchemes
        .map((r) => ({ projectIds: r.projectIds.filter((id) => wanted.includes(id)), workflowScheme: r.inline }))
        .filter((r) => r.projectIds.length > 0);
      return ok({ values });
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/workflowscheme/{id}',
    params: ['returnDraftIfExists'],
    handler: (ctx) => {
      const row = ctx.site.workflowSchemes.find((r) => r.id !== null && r.id === ctx.args.id);
      return row ? ok(row.full) : notFound(`Workflow scheme ${ctx.args.id}`);
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/workflows/search',
    params: [...PAGE, 'expand', 'queryString', 'projectId'],
    handler: (ctx) => {
      const expand = (ctx.req.query.get('expand') ?? '').split(',').filter(Boolean);
      for (const e of expand) if (e !== 'values.transitions') throw new FakeJiraRefusal(`expand=${e} is not an expand option of the workflow search; the statuses always come with it`);
      let values = ctx.site.workflows;
      const qs = ctx.req.query.get('queryString');
      if (qs) values = values.filter((w) => String(w.name).toLowerCase().includes(qs.toLowerCase()));
      const projectId = ctx.req.query.get('projectId');
      if (projectId) {
        const ws = ctx.site.workflowSchemes.find((r) => r.projectIds.includes(projectId));
        const names = new Set<string>(ws ? [String(ws.full.defaultWorkflow), ...Object.values(ws.full.issueTypeMappings as Record<string, string>)] : []);
        values = values.filter((w) => names.has(String(w.name)));
      }
      const p = paged(ctx, [...values]);
      const shown = p.values.map((w) => (expand.includes('values.transitions') ? w : Object.fromEntries(Object.entries(w).filter(([k]) => k !== 'transitions'))));
      const refs = new Set(p.values.flatMap((w) => (w.statuses as Array<{ statusReference: string }>).map((s) => s.statusReference)));
      return ok({
        ...(p.nextPage ? { nextPage: p.nextPage } : {}),
        maxResults: p.maxResults,
        startAt: p.startAt,
        total: p.total,
        isLast: p.isLast,
        values: shown,
        statuses: ctx.site.statuses.filter((s) => refs.has(String(s.statusReference))),
      });
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/field/search',
    params: [...PAGE, 'type', 'id', 'query', 'orderBy'],
    arrays: ['type', 'id'],
    handler: (ctx) => {
      const types = ctx.req.query.getAll('type');
      for (const t of types) if (t !== 'custom' && t !== 'system') throw new FakeJiraRefusal(`type=${t} is not custom or system`);
      const ids = idFilter(ctx, 'id');
      const query = ctx.req.query.get('query');
      const system: Json[] = [
        { id: 'summary', key: 'summary', name: 'Summary', schema: { type: 'string', system: 'summary' }, isLocked: true },
        { id: 'description', key: 'description', name: 'Description', schema: { type: 'string', system: 'description' }, isLocked: true },
        { id: 'assignee', key: 'assignee', name: 'Assignee', schema: { type: 'user', system: 'assignee' }, isLocked: true },
      ];
      let values: Json[] = [...(types.length === 0 || types.includes('custom') ? ctx.site.fields : []), ...(types.length === 0 || types.includes('system') ? system : [])];
      if (ids) values = values.filter((f) => ids.includes(String(f.id)));
      if (query) values = values.filter((f) => String(f.name).toLowerCase().includes(query.toLowerCase()));
      return ok(pagedBody(ctx, values));
    },
  },
  ...contextRoutes(),
  {
    method: 'GET',
    template: '/rest/api/3/config/fieldschemes/projects',
    params: [...PAGE, 'projectId'],
    arrays: ['projectId'],
    handler: (ctx) => {
      const wanted = projectIdsParam(ctx);
      if (intParam(ctx, 'maxResults', 50) > FIELD_SCHEME_MAX_RESULTS) return badRequest(`maxResults cannot be more than ${FIELD_SCHEME_MAX_RESULTS}.`);
      const values = wanted
        .map((id) => {
          const fs = ctx.site.fieldSchemes.find((r) => r.projectIds.includes(id));
          return fs ? { projectId: Number(id), schemeId: Number(fs.id) } : null;
        })
        .filter((v): v is { projectId: number; schemeId: number } => v !== null);
      return ok(pagedBody(ctx, values));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/config/fieldschemes/{id}/fields',
    params: [...PAGE, 'fieldId'],
    arrays: ['fieldId'],
    handler: (ctx) => {
      const fs = ctx.site.fieldSchemes.find((r) => r.id === ctx.args.id);
      if (!fs) return notFound(`Field scheme ${ctx.args.id}`);
      if (intParam(ctx, 'maxResults', 50) > FIELD_SCHEME_MAX_RESULTS) return badRequest(`maxResults cannot be more than ${FIELD_SCHEME_MAX_RESULTS}.`);
      const ids = idFilter(ctx, 'fieldId');
      const values = fs.fields
        .filter((f) => !ids || ids.includes(f.id))
        .map((f) => ({
          allowedOperations: ['REMOVE', 'CHANGE_REQUIRED', 'CHANGE_DESCRIPTION'],
          fieldId: f.id,
          parameters: { description: '', isRequired: false },
          restrictedToWorkTypes: f.onlyTypes,
          workTypeParameters: [],
        }));
      return ok(pagedBody(ctx, values));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/issuetypescreenscheme',
    params: [...PAGE, 'id', 'queryString', 'orderBy', 'expand'],
    arrays: ['id'],
    handler: (ctx) => {
      const ids = idFilter(ctx, 'id');
      const rows = ctx.site.issueTypeScreenSchemes.filter((r) => !ids || ids.includes(String(r.raw.id)));
      return ok(pagedBody(ctx, rows.map((r) => r.raw)));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/issuetypescreenscheme/mapping',
    params: [...PAGE, 'issueTypeScreenSchemeId'],
    arrays: ['issueTypeScreenSchemeId'],
    handler: (ctx) => {
      const ids = idFilter(ctx, 'issueTypeScreenSchemeId');
      const values = ctx.site.issueTypeScreenSchemes.filter((r) => !ids || ids.includes(String(r.raw.id))).flatMap((r) => r.mappings);
      return ok(pagedBody(ctx, values));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/issuetypescreenscheme/project',
    params: [...PAGE, 'projectId'],
    arrays: ['projectId'],
    handler: (ctx) => {
      const wanted = projectIdsParam(ctx);
      const values = ctx.site.issueTypeScreenSchemes
        .map((r) => ({ issueTypeScreenScheme: r.raw, projectIds: r.projectIds.filter((id) => wanted.includes(id)) }))
        .filter((r) => r.projectIds.length > 0);
      return ok(pagedBody(ctx, values));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/screenscheme',
    params: [...PAGE, 'id', 'expand', 'queryString', 'orderBy'],
    arrays: ['id'],
    handler: (ctx) => {
      const ids = idFilter(ctx, 'id');
      const values = ctx.site.screenSchemes.filter((s) => !ids || ids.includes(String(s.id)));
      return ok(pagedBody(ctx, values));
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/screens/{screenId}/tabs',
    params: [],
    handler: (ctx) => {
      const s = ctx.site.screens.find((x) => x.id === ctx.args.screenId);
      return s ? ok(s.tabs.map((t) => ({ id: Number(t.id), name: t.name }))) : notFound(`Screen ${ctx.args.screenId}`);
    },
  },
  {
    method: 'GET',
    template: '/rest/api/3/screens/{screenId}/tabs/{tabId}/fields',
    params: [],
    handler: (ctx) => {
      const s = ctx.site.screens.find((x) => x.id === ctx.args.screenId);
      const t = s?.tabs.find((x) => x.id === ctx.args.tabId);
      return t ? ok(t.fields) : notFound(`Screen tab ${ctx.args.tabId}`);
    },
  },
  { method: 'GET', template: '/rest/api/3/issueLinkType', params: [], handler: ({ site }) => ok({ issueLinkTypes: site.linkTypes }) },
  {
    method: 'GET',
    template: '/rest/agile/1.0/board',
    params: [...PAGE, 'type', 'name', 'projectKeyOrId'],
    handler: (ctx) => {
      let values = ctx.site.boards;
      const type = ctx.req.query.get('type');
      if (type) values = values.filter((b) => b.type === type);
      const name = ctx.req.query.get('name');
      if (name) values = values.filter((b) => String(b.name).toLowerCase().includes(name.toLowerCase()));
      const p = paged(ctx, [...values]);
      return ok({ maxResults: p.maxResults, startAt: p.startAt, total: p.total, isLast: p.isLast, values: p.values });
    },
  },
  { method: 'POST', template: '/rest/api/3/search/approximate-count', params: [], handler: approximateCount },
];

function contextRoutes(): Route[] {
  const forField = (ctx: Ctx): { fieldId: string; contexts: ContextRow[] } | null => {
    const fieldId = ctx.args.fieldId!;
    if (!ctx.site.fields.some((f) => f.id === fieldId)) return null;
    return { fieldId, contexts: ctx.site.contexts.filter((c) => c.fieldId === fieldId) };
  };
  const filtered = (ctx: Ctx, rows: ContextRow[]) => {
    const ids = idFilter(ctx, 'contextId');
    return rows.filter((c) => !ids || ids.includes(c.id));
  };
  return [
    {
      method: 'GET',
      template: '/rest/api/3/field/{fieldId}/context',
      params: [...PAGE, 'isAnyIssueType', 'isGlobalContext', 'contextId'],
      arrays: ['contextId'],
      handler: (ctx) => {
        const f = forField(ctx);
        if (!f) return notFound(`Field ${ctx.args.fieldId}`);
        const values = filtered(ctx, f.contexts).map((c) => ({ id: c.id, name: c.name, description: c.description, isGlobalContext: c.isGlobalContext, isAnyIssueType: c.isAnyIssueType }));
        return ok(pagedBody(ctx, values));
      },
    },
    {
      method: 'GET',
      template: '/rest/api/3/field/{fieldId}/context/issuetypemapping',
      params: [...PAGE, 'contextId'],
      arrays: ['contextId'],
      handler: (ctx) => {
        const f = forField(ctx);
        if (!f) return notFound(`Field ${ctx.args.fieldId}`);
        const values: Json[] = filtered(ctx, f.contexts).flatMap((c): Json[] => (c.isAnyIssueType ? [{ contextId: c.id, isAnyIssueType: true }] : c.issueTypeIds.map((t) => ({ contextId: c.id, issueTypeId: t }))));
        return ok(pagedBody(ctx, values));
      },
    },
    {
      method: 'GET',
      template: '/rest/api/3/field/{fieldId}/context/projectmapping',
      params: [...PAGE, 'contextId'],
      arrays: ['contextId'],
      handler: (ctx) => {
        const f = forField(ctx);
        if (!f) return notFound(`Field ${ctx.args.fieldId}`);
        const values: Json[] = filtered(ctx, f.contexts).flatMap((c): Json[] => (c.isGlobalContext ? [{ contextId: c.id, isGlobalContext: true }] : c.projectIds.map((p) => ({ contextId: c.id, projectId: p }))));
        return ok(pagedBody(ctx, values));
      },
    },
    {
      method: 'GET',
      template: '/rest/api/3/field/{fieldId}/context/{contextId}/option',
      params: [...PAGE, 'optionId', 'query', 'onlyOptions'],
      handler: (ctx) => {
        const f = forField(ctx);
        const c = f?.contexts.find((x) => x.id === ctx.args.contextId);
        if (!c) return notFound(`Context ${ctx.args.contextId}`);
        return ok(pagedBody(ctx, c.options.map((o) => ({ id: o.id, value: o.value, disabled: false }))));
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// matching

function match(template: string, path: string): Record<string, string> | null {
  const t = template.split('/');
  const p = path.split('/');
  if (t.length !== p.length) return null;
  const args: Record<string, string> = {};
  for (let i = 0; i < t.length; i++) {
    const seg = t[i]!;
    if (seg.startsWith('{')) {
      if (!p[i]) return null;
      args[seg.slice(1, -1)] = decodeURIComponent(p[i]!);
    } else if (seg !== p[i]) return null;
  }
  return args;
}

/** The method and path of every request the scanner may send. */
export const ALLOWED_REQUESTS: ReadonlyArray<{ method: string; template: string }> = ROUTES.map((r) => ({ method: r.method, template: r.template }));

export function answer(site: Site, req: FakeRequest, limits: RouteLimits = DEFAULT_LIMITS): FakeReply {
  let sawPath = false;
  for (const route of ROUTES) {
    const args = match(route.template, req.path);
    if (!args) continue;
    sawPath = true;
    if (route.method !== req.method) continue;
    for (const name of new Set(req.query.keys())) {
      if (!route.params.includes(name)) throw new FakeJiraRefusal(`${route.template} does not take the parameter "${name}"`);
      const values = req.query.getAll(name);
      if (route.arrays?.includes(name)) {
        for (const v of values) if (v.includes(',')) throw new FakeJiraRefusal(`"${name}" is repeated, not written with commas: ${v}`);
      } else if (values.length > 1) throw new FakeJiraRefusal(`"${name}" is sent more than once`);
    }
    return route.handler({ site, req, limits, args });
  }
  throw new FakeJiraRefusal(sawPath ? `${req.method} ${req.path} is not an allowed method` : `${req.method} ${req.path} is not in section 2 of packet 08`);
}
