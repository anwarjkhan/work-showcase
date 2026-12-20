import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { upsertJiraRows } from '@/lib/db/upsert';
import type { JiraClient } from './client';
import { defaultDirectory, ensureDirectory, readDirectory, type JiraDirectory } from './directory';
import { JiraError } from './errors';
import { resolveFieldMap } from './fields';
import { normaliseJira } from './normalise';
import { buildStatusMap } from './normalise/status-map';
import type { NormaliserInput } from './normalise/types';
import { loadIssues, newest, numericId, saveAccounts, saveHistories, writeLinks, writePage } from './raw';
import type { JiraIssue, JiraSprint } from './types';

interface Options {
  client: JiraClient;
  config: JiraConfig;
  mode: NormaliserInput['mode'];
  projectKeys: string[];
  boardIds: number[];
  cloudId: string;
  directory?: JiraDirectory;
  now: string | Date | (() => string | number | Date);
  confirmDeletions?: string;
  timeZone?: string;
}
interface Notice {
  code: string;
  message: string;
  project?: string;
  issueKeys?: string[];
  issueIds?: number[];
}
export interface JiraResult {
  runId: string;
  status: 'succeeded' | 'failed' | 'paused';
  counts: Record<string, number>;
  errors: Notice[];
  findings: Notice[];
}
const systemFields = [
  'summary',
  'issuetype',
  'project',
  'status',
  'description',
  'assignee',
  'reporter',
  'created',
  'updated',
  'resolutiondate',
  'labels',
  'issuelinks',
  'parent',
];
const clock = (now: Options['now']) => new Date(typeof now === 'function' ? now() : now).toISOString();
function failure(e: unknown): Notice {
  if (e instanceof JiraError) return { code: e.name, message: e.message };
  return { code: e instanceof Error ? e.constructor.name : 'Error', message: 'unexpected error' };
}

function jqlTime(instant: number, timeZone = 'UTC') {
  const parts = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).formatToParts(instant);
  const p = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

async function searchQuery(db: Database | undefined, options: Options, scope: string) {
  let query = scope;
  if (db && options.mode === 'incremental') {
    const cursors = await db.select().from(t.syncCursor).where(inArray(t.syncCursor.projectKey, options.projectKeys));
    if (cursors.length === options.projectKeys.length) {
      const since = Math.min(...cursors.map((c) => Date.parse(c.lastUpdated))) - options.config.overlapMinutes * 60000;
      query += ` AND updated >= "${jqlTime(since, options.timeZone)}"`;
    }
  }
  return query + ' ORDER BY updated ASC';
}

async function reconcile(db: Database, options: Options, scope: string, startedAt: string, result: JiraResult) {
  const { projectKeys, confirmDeletions, config } = options;
  const ids = new Set((await options.client.idsInScope(scope)).map(numericId));
  if (!ids.size) throw new JiraError('The reconcile search returned no ids. Check project access before retrying.');
  const previous = await db
    .select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key, project: t.jiraIssue.projectKey })
    .from(t.jiraIssue)
    .where(and(inArray(t.jiraIssue.projectKey, projectKeys), isNull(t.jiraIssue.deletedAt)))
    .orderBy(t.jiraIssue.jiraId);
  let approved: Notice[] = [];
  if (confirmDeletions) {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(confirmDeletions)) throw new JiraError('Expected a paused reconcile run id.');
    const [run] = await db
      .select()
      .from(t.syncRun)
      .where(
        and(
          eq(t.syncRun.id, confirmDeletions),
          eq(t.syncRun.source, 'jira'),
          eq(t.syncRun.mode, 'reconcile'),
          eq(t.syncRun.status, 'paused'),
        ),
      );
    if (!run) throw new JiraError('The confirmation does not identify a paused Jira reconcile run.');
    approved = run.findings as Notice[];
  }
  const removed: number[] = [];
  for (const project of projectKeys) {
    const live = previous.filter((v) => v.project === project);
    const missing = live.filter((v) => !ids.has(v.id));
    if (!missing.length) continue;
    const listed = approved.find((n) => n.code === 'deletions' && n.project === project);
    const approvedKeys = new Map(listed?.issueIds?.map((id, i) => [id, listed.issueKeys?.[i]]));
    if (
      confirmDeletions
        ? missing.some((v) => approvedKeys.get(v.id) !== v.key)
        : missing.length > 5 && missing.length > config.maxDeletionShare * live.length
    )
      result.status = 'paused';
    result.findings.push({
      code: 'deletions',
      project,
      issueKeys: missing.map((v) => v.key),
      issueIds: missing.map((v) => v.id),
      message: `${project} would lose ${missing.length} of ${live.length} issues.`,
    });
    removed.push(...missing.map((v) => v.id));
  }
  result.counts['raw.removed'] = removed.length;
  if (result.status === 'paused') return;
  for (let i = 0; i < removed.length; i += 500)
    await db
      .update(t.jiraIssue)
      .set({ deletedAt: startedAt })
      .where(inArray(t.jiraIssue.jiraId, removed.slice(i, i + 500)));
  const live = new Set(previous.map((v) => v.id));
  return { ids: [...ids], added: [...ids].filter((id) => !live.has(id)) };
}

function accountIds(values: unknown[]) {
  const ids = new Set<string>();
  function visit(value: unknown) {
    if (!value || typeof value !== 'object') return;
    if ('accountId' in value && typeof value.accountId === 'string' && value.accountId) ids.add(value.accountId);
    for (const nested of Object.values(value)) visit(nested);
  }
  visit(values);
  return [...ids].sort();
}

async function execute(db: Database | undefined, options: Options, startedAt: string, result: JiraResult) {
  const { config, mode, projectKeys, client, cloudId } = options;
  if (!projectKeys.length || projectKeys.some((k) => !/^[A-Z][A-Z0-9]{1,9}$/.test(k))) throw new JiraError('Invalid project scope.');
  if (options.confirmDeletions && mode !== 'reconcile') throw new JiraError('Deletion confirmation requires reconcile mode.');
  if (db) {
    // Jira numeric ids and project cursors have no site column in this schema.
    const [other] = await db
      .select({ site: t.fieldMap.site })
      .from(t.fieldMap)
      .where(sql`site <> ${cloudId}`)
      .limit(1);
    if (other) throw new JiraError('This database already contains another Jira site. Use a separate database per site.');
  }
  const fields = await client.fields();
  const { map, missing, ambiguous, absent } = resolveFieldMap(config, fields);
  for (const name of absent) result.findings.push({ code: 'field-absent', message: `Built-in field ${name} is absent.` });
  for (const name of missing) result.errors.push({ code: 'field-missing', message: `Required field ${name} is missing.` });
  for (const name of ambiguous) result.errors.push({ code: 'field-ambiguous', message: `Field ${name} is ambiguous.` });
  if (result.errors.length) {
    result.status = 'failed';
    return;
  }
  const statuses = buildStatusMap(await client.statuses());
  const scope = `project in (${projectKeys.join(', ')})`;
  const requested = [...new Set([...systemFields, ...Object.values(map)])];
  const queries: string[] = [];
  let inScopeJiraIds: number[] | undefined;
  if (mode === 'reconcile' && db) {
    const checked = await reconcile(db, options, scope, startedAt, result);
    if (!checked) return;
    inScopeJiraIds = checked.ids;
    for (let i = 0; i < checked.added.length; i += 100)
      queries.push(scope + ' AND id in (' + checked.added.slice(i, i + 100).join(',') + ')');
  } else queries.push(await searchQuery(db, options, scope));

  const previousKeys = new Map<number, string>();
  if (db) {
    const known = await db.select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key }).from(t.jiraIssue);
    for (const row of known) previousKeys.set(row.id, row.key);
    const site = cloudId;
    await db.delete(t.fieldMap).where(eq(t.fieldMap.site, site));
    await db.delete(t.statusMap).where(eq(t.statusMap.site, site));
    await db.insert(t.fieldMap).values(
      Object.entries(map).map(([logicalName, fieldId]) => ({
        site,
        logicalName,
        fieldId,
        fieldName: fields.find((f) => f.id === fieldId)!.name,
        resolvedAt: startedAt,
      })),
    );
    if (statuses.length) await db.insert(t.statusMap).values(statuses.map((s) => ({ ...s, site, resolvedAt: startedAt })));
  }
  const changed = new Set<number>();
  const fetched = new Map<string, JiraIssue>();
  for (const query of queries)
    for await (const items of client.searchAll(query, requested)) {
      const page = newest(items, projectKeys);
      if (db) await writePage(db, page, startedAt, changed);
      for (const issue of page) {
        const old = fetched.get(issue.id);
        fetched.set(issue.id, old ? newest([old, issue], projectKeys)[0]! : issue);
      }
    }
  const issues = db ? await loadIssues(db, projectKeys) : [...fetched.values()];
  if (inScopeJiraIds) {
    const loaded = new Set(issues.map((v) => Number(v.id)));
    if (loaded.size !== inScopeJiraIds.length || inScopeJiraIds.some((id) => !loaded.has(id)))
      throw new JiraError('Scope changed during reconcile. Retry the run.');
  }
  const historyTypes = new Set(['tech-deliverable', 'outcome', 'acceptance-criterion', 'pdlc-review'].map((k) => config.issueTypes[k]));
  const wanted = [...fetched.values()].filter((issue) => historyTypes.has(issue.fields.issuetype.name)).map((i) => i.id);
  const histories = await client.changelogs(wanted);
  // A missing entry can mean hidden history. Preserve the raw history and flag any regression.
  if (db && wanted.some((id) => !histories.has(id))) {
    const missing = new Set(wanted.filter((id) => !histories.has(id)));
    const known = await db.selectDistinct({ id: t.jiraChangelog.issueId }).from(t.jiraChangelog);
    if (known.some((row) => missing.has(String(row.id))))
      throw new JiraError('Previously available Jira history is missing. Check issue permissions and retry.');
  }
  const changelogs = db ? await saveHistories(db, histories, projectKeys) : histories;
  const boards = new Map<number, JiraSprint>();
  for (const boardId of options.boardIds)
    for (const sprint of await client.sprints(boardId))
      boards.set(sprint.id, { ...sprint, originBoardId: sprint.originBoardId ?? boardId });
  const sprints = [...boards.values()];
  const accounts = accountIds([issues, ...changelogs.values()]);
  const users = await client.users(accounts);
  const reference = options.directory ?? defaultDirectory(config.defaultHubId);
  if (db) {
    await writeLinks(db, issues, projectKeys);
    await saveAccounts(db, accounts, users, sprints);
    // Take the portfolio import lock before either writer can insert reference rows.
    await db.execute(sql`select pg_advisory_xact_lock(727202)`);
    await ensureDirectory(db, reference, startedAt);
  }
  const directory = db ? await readDirectory(db, reference.defaultHubId) : reference;
  const output = normaliseJira({
    mode,
    runAt: startedAt,
    config,
    fieldMap: map,
    statusMap: statuses,
    directory,
    issues,
    changelogs,
    users,
    sprints,
    previousKeys,
    inScopeJiraIds,
  });
  Object.assign(result.counts, output.counts);
  result.errors.push(...output.errors);
  result.findings.push(...output.findings);
  if (!db) return;
  const synthetic = await db
    .select({ ref: t.deliverable.ref })
    .from(t.deliverable)
    .where(and(eq(t.deliverable.source, 'synthetic'), isNull(t.deliverable.deletedAt)));
  const occupied = new Set(synthetic.map((d) => d.ref));
  if (output.rows.deliverable.some((d) => occupied.has(d.ref))) {
    throw new JiraError('A Jira deliverable ID is already in the synthetic demo. Use a separate migrated database for imports.');
  }
  result.counts['raw.changed'] = changed.size;
  result.findings.push(...(await upsertJiraRows(db, output, { now: startedAt, mode, projectKeys, runId: result.runId })));
  if (mode !== 'reconcile') {
    const latest = new Map<string, number>();
    for (const { fields: f } of fetched.values())
      latest.set(f.project.key, Math.max(latest.get(f.project.key) ?? 0, Date.parse(f.updated)));
    for (const [projectKey, ts] of latest)
      await db
        .insert(t.syncCursor)
        .values({ projectKey, lastUpdated: new Date(ts).toISOString() })
        .onConflictDoUpdate({
          target: t.syncCursor.projectKey,
          set: { lastUpdated: sql`greatest(sync_cursor.last_updated, excluded.last_updated)` },
        });
  }
}

const fresh = (): JiraResult => ({ runId: randomUUID(), status: 'succeeded', counts: {}, errors: [], findings: [] });

export async function dryRunJira(options: Omit<Options, 'mode' | 'confirmDeletions'>) {
  const result = fresh();
  try {
    await execute(undefined, { ...options, mode: 'backfill' }, clock(options.now), result);
  } catch (e) {
    if (!(e instanceof JiraError)) throw e;
    result.status = 'failed';
    result.errors.push(failure(e));
  }
  return result;
}

export async function runJiraSync(options: Options & { db: Database }): Promise<JiraResult> {
  const result = fresh(),
    startedAt = clock(options.now);
  const initialRequests = options.client.requestCount;
  let unexpected: { error: unknown } | undefined;
  await options.db.transaction(async (tx) => {
    const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(727201) as acquired`);
    if (!lock.rows[0]?.acquired) throw new JiraError('Another Jira sync is running.');
    await tx
      .update(t.syncRun)
      .set({ status: 'failed', finishedAt: startedAt, errors: [{ code: 'interrupted', message: 'The last Jira sync was interrupted.' }] })
      .where(and(eq(t.syncRun.source, 'jira'), eq(t.syncRun.status, 'running')));
    await tx.insert(t.syncRun).values({
      id: result.runId,
      system: 'work-tracker',
      source: 'jira',
      mode: options.mode,
      startedAt,
      asOf: startedAt,
      status: 'running',
    });
    // A savepoint keeps the run audit even if fetching or writing fails.
    try {
      await tx.transaction((inner) => execute(inner, options, startedAt, result));
    } catch (e) {
      result.status = 'failed';
      result.errors.push(failure(e));
      result.counts = {};
      if (!(e instanceof JiraError)) unexpected = { error: e };
    }
    result.counts['jira.requests'] = options.client.requestCount - initialRequests;
    const { counts, errors, findings, status } = result;
    const recordCount = status === 'succeeded' ? Object.entries(counts).reduce((total, [k, v]) => total + (k.includes('.') ? 0 : v), 0) : 0;
    await tx
      .update(t.syncRun)
      .set({ status, counts, errors, findings, recordCount, finishedAt: clock(options.now) })
      .where(eq(t.syncRun.id, result.runId));
  });
  if (unexpected) throw unexpected.error;
  return result;
}
