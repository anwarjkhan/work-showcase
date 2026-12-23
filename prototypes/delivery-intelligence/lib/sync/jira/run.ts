import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Pool } from 'pg';
import type { JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { plannedRetirements, upsertJiraRows } from '@/lib/db/upsert';
import { openRunConnections, readDbConnection } from '../connections';
import { assertProjectLocks, takeWriterLock, tryProjectLock, unlockAll } from '../locks';
import type { JiraClient } from './client';
import { defaultDirectory, ensureDirectory, readDirectory, refreshPeople, type JiraDirectory } from './directory';
import { JiraError } from './errors';
import { resolveFieldMap } from './fields';
import { normaliseJira } from './normalise';
import { clean } from './normalise/clean';
import { issueTypeIds } from './normalise/issue-types';
import { storedPdlcIssues, type PdlcIssues } from './pdlc-issues';
import { countOf, dependentsOf, emptied, sameListing, type Dependent, type Item } from './retirements';
import { buildStatusMap, missingStatuses } from './normalise/status-map';
import type { NormaliserInput, NormaliserOutput } from './normalise/types';
import {
  findReusedKeys,
  loadIssues,
  markReplaced,
  newest,
  numericId,
  previewHistories,
  saveAccounts,
  saveHistories,
  saveMaps,
  usableUsers,
  storedSprints,
  storedUsers,
  writeLinks,
  writePage,
} from './raw';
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
  /** The id of a paused run of the same mode. Exactly the records it lists may go. */
  confirmDeletions?: string;
}
interface Notice {
  code: string;
  message: string;
  project?: string;
  table?: string;
  issueKeys?: string[];
  issueIds?: number[];
  /** The records that leave only because a record listed above leaves, named under it. They do not count. */
  dependents?: Dependent[];
}
export interface JiraResult {
  runId: string;
  /** `refused` is returned, never stored: another run holds a project of this one, so nothing ran and nothing was written. */
  status: 'succeeded' | 'failed' | 'paused' | 'refused';
  /** Only for `refused`. */
  reason?: 'locked' | 'backfill-unfinished';
  /** Only for `refused`: the project whose lock another run holds. */
  project?: string;
  counts: Record<string, number>;
  /** Jira issues that gave at least one record. */
  recordCount: number;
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
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const clock = (now: Options['now']) => new Date(typeof now === 'function' ? now() : now).toISOString();
function failure(e: unknown): Notice {
  if (e instanceof JiraError) return { code: e.name, message: e.message };
  return { code: e instanceof Error ? e.constructor.name : 'Error', message: 'unexpected error' };
}

/** Ends a run that must wait for a person: the savepoint rolls back and the record says `paused`. */
class Paused extends Error {}

/** The minutes back from the start of the run that reach the cursor, plus the overlap. Never zero or negative. */
function minutesBack(cursor: string, startedAt: string, overlap: number) {
  const gap = Math.ceil((Date.parse(startedAt) - Date.parse(cursor)) / 60000);
  return Math.max(1, Math.max(0, gap) + overlap);
}

/**
 * One clause for each project, from its own cursor. A project without a cursor is read in full.
 * The date is relative, so the time zone of the Jira account does not matter. Jira counts it from the
 * moment it runs the search: `answerBy` is the latest moment at which it still reaches every cursor.
 */
async function searchQuery(db: Database | undefined, options: Options, scope: string, startedAt: string) {
  const order = ' ORDER BY updated ASC';
  let answerBy = Infinity;
  const cursors = new Map<string, string>();
  if (db && options.mode === 'incremental')
    for (const c of await db.select().from(t.syncCursor).where(inArray(t.syncCursor.projectKey, options.projectKeys)))
      cursors.set(c.projectKey, c.lastUpdated);
  if (!cursors.size) return { jql: scope + order, answerBy };
  const clauses = options.projectKeys.map((key) => {
    const cursor = cursors.get(key);
    if (!cursor) return `(project = "${key}")`;
    const minutes = minutesBack(cursor, startedAt, options.config.overlapMinutes);
    answerBy = Math.min(answerBy, Date.parse(cursor) + minutes * 60000);
    return `(project = "${key}" AND updated >= "-${minutes}m")`;
  });
  return { jql: clauses.join(' OR ') + order, answerBy };
}

/** The findings of the paused run a person confirms. They are the only records the new run may remove. */
async function readApproval(db: Database, { confirmDeletions: id, mode }: Options): Promise<Notice[] | undefined> {
  if (!id) return undefined;
  const [run] = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
    ? await db
        .select()
        .from(t.syncRun)
        .where(and(eq(t.syncRun.id, id), eq(t.syncRun.source, 'jira'), eq(t.syncRun.mode, mode), eq(t.syncRun.status, 'paused')))
    : [];
  if (!run) throw new JiraError(`The confirmation does not identify a paused Jira ${mode} run.`);
  return run.findings as Notice[];
}

const list = (issues: Item[]) => ({ issueKeys: issues.map((v) => v.key), issueIds: issues.map((v) => v.id) });
/** The issues, and the records that go with them when there are any. */
function listWith(issues: Item[], dependents: Dependent[]) {
  const under = dependentsOf(
    dependents,
    issues.map((v) => v.id),
  );
  return { ...list(issues), ...(under.length ? { dependents: under } : {}) };
}
const withThem = (dependents: Dependent[] | undefined, what: string) => {
  const n = countOf(dependents ?? []);
  return n ? ` With ${what} go ${n} records that cannot exist without ${what}, although their issues are still in Jira.` : '';
};
const differs = (): Notice => ({
  code: 'confirmation-differs',
  message: 'What this run would remove differs from the list that was confirmed. Review the new list.',
});
const isLarge = (lost: number, live: number, share: number) => lost > 5 && lost > share * live;

/**
 * Marks the issues that Jira no longer has as deleted. Whether that may happen is decided once the run knows every
 * record that goes with them, after normalising: the savepoint rolls this back when the run pauses.
 */
async function reconcile(db: Database, options: Options, scope: string, startedAt: string, result: JiraResult) {
  const { projectKeys, config } = options;
  const ids = new Set((await options.client.idsInScope(scope)).map(numericId));
  if (!ids.size) throw new JiraError('The reconcile search returned no ids. Check project access before retrying.');
  const previous = await db
    .select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key, project: t.jiraIssue.projectKey })
    .from(t.jiraIssue)
    .where(and(inArray(t.jiraIssue.projectKey, projectKeys), isNull(t.jiraIssue.deletedAt)))
    .orderBy(t.jiraIssue.jiraId);
  const removed = previous.filter((v) => !ids.has(v.id));
  const notices: Notice[] = [];
  let large = false;
  for (const project of projectKeys) {
    const live = previous.filter((v) => v.project === project);
    const missing = live.filter((v) => !ids.has(v.id));
    if (!missing.length) continue;
    if (missing.length === live.length || isLarge(missing.length, live.length, config.maxDeletionShare)) large = true;
    notices.push({ code: 'deletions', project, ...list(missing), message: `${project} would lose ${missing.length} of ${live.length} issues.` });
  }
  result.findings.push(...notices);
  result.counts['raw.removed'] = removed.length;
  for (let i = 0; i < removed.length; i += 500)
    await db
      .update(t.jiraIssue)
      .set({ deletedAt: startedAt })
      .where(
        and(
          inArray(
            t.jiraIssue.jiraId,
            removed.slice(i, i + 500).map((v) => v.id),
          ),
          inArray(t.jiraIssue.projectKey, projectKeys),
        ),
      );
  const live = new Set(previous.map((v) => v.id));
  return { ids: [...ids], added: [...ids].filter((id) => !live.has(id)), deletions: { notices, large } };
}

/**
 * Records can go although their issues are still in Jira: a renamed issue type, or a field that was cleared.
 * Many at once usually means a change to the site, so a person looks first, as for many deletions. Records that
 * leave only with a deliverable or outcome do not count. They are named under it, in every case: under the
 * deletion of the issue, or under the record that leaves. A pause lists all that would go, so that one
 * confirmation covers it, and a confirmation is exact: the same records, and the same records with them, no more
 * and no less. Losses below the limit go through, but never in silence: a few in every run would empty a table.
 * One exception to the limit: a run that would leave a table with no live records, of those it had, pauses whatever
 * the count (decision 20). That includes records that go only with their deliverable or because their issue was
 * deleted in Jira by this reconcile. A pause for it is confirmed like any other.
 */
async function checkRetirements(
  db: Database,
  output: NormaliserOutput,
  { projectKeys, config }: Options,
  fieldMap: NormaliserInput['fieldMap'],
  stored: PdlcIssues,
  approved: Notice[] | undefined,
  deletions: { notices: Notice[]; large: boolean },
  result: JiraResult,
) {
  const { tables, dependents } = await plannedRetirements(db, output, {
    projectKeys,
    stored,
    fieldMap,
    issueTypes: config.issueTypes,
    deletedNow: deletions.notices.flatMap((n) => n.issueIds ?? []),
  });
  // Records that leave with an issue deleted in Jira are named under its deletion, or under the issue that lost its key.
  const replaced = result.findings.filter((f) => f.code === 'key-reused');
  for (const notice of [...deletions.notices, ...replaced]) {
    const under = dependentsOf(dependents, notice.issueIds!);
    if (under.length) Object.assign(notice, { dependents: under, message: notice.message + withThem(under, 'them') });
  }
  const lost = tables.filter((v) => v.retired.length);
  // An issue deleted before this run, in a run that did not cover the records that need it, has no finding of its own.
  const named = new Set([...deletions.notices, ...replaced].flatMap((n) => n.issueIds!));
  for (const { retired } of lost) for (const item of retired) named.add(item.id);
  const orphaned = [...new Map(dependents.filter((d) => !named.has(d.ofId)).map((d) => [d.ofId, d])).values()].map(({ ofId, ofKey }) => {
    const under = dependentsOf(dependents, [ofId]);
    return {
      code: 'records-orphaned',
      ...list([{ id: ofId, key: ofKey }]),
      dependents: under,
      message: `${ofKey} was deleted in Jira before this run.` + withThem(under, 'it'),
    };
  });
  result.findings.push(...orphaned);
  const listings = lost.map(({ table, live, retired }) => {
    const listing = listWith(retired, dependents);
    return {
      code: 'retirements',
      table,
      ...listing,
      message:
        `${table} would lose ${retired.length} of ${live} live records although their issues are still in Jira.` + withThem(listing.dependents, 'them'),
    };
  });
  // Everything that goes is compared, also what goes with a replaced or an earlier deleted issue.
  const compared = new Set(['deletions', 'retirements', 'key-reused', 'records-orphaned']);
  const confirmed =
    approved &&
    sameListing(
      approved.filter((n) => compared.has(n.code)),
      [...deletions.notices, ...listings, ...replaced, ...orphaned],
    );
  const pause = approved ? !confirmed : deletions.large || lost.some(({ live, retired }) => isLarge(retired.length, live, config.maxDeletionShare)) || tables.some(emptied);
  if (pause || approved) result.findings.push(...listings);
  if (pause) {
    if (approved) result.findings.push(differs());
    result.status = 'paused';
    throw new Paused();
  }
  if (!approved)
    for (const { table, live, retired } of lost)
      if (table !== 'deliverable') {
        const listing = listWith(retired, dependents);
        result.findings.push({
          code: 'records-retired',
          table,
          ...listing,
          message:
            `${table} lost ${retired.length} of ${live} live records although their issues are still in Jira. Check the issue type and fields of these issues.` +
            withThem(listing.dependents, 'them'),
        });
      }
  for (const item of tables.find((v) => v.table === 'deliverable')?.retired ?? []) {
    const listing = listWith([item], dependents);
    result.findings.push({
      code: 'deliverable-retired',
      table: 'deliverable',
      ...listing,
      message:
        `${item.ref} (${item.key}) is no longer shown although its issue is still in Jira. Check its issue type, Deliverable ID and status.` +
        withThem(listing.dependents, 'it'),
    });
  }
}

/**
 * Jira sometimes answers with an empty list. What we hold is better than nothing, and the finding says so. A board
 * also lists sprints that belong to another one, and raw does not say which board listed a sprint. So when any
 * board comes back empty, every stored sprint that the others did not return is kept.
 */
async function readSprints(db: Database | undefined, { client, boardIds }: Options, findings: Notice[]) {
  const found = new Map<number, JiraSprint>();
  const empty: number[] = [];
  for (const boardId of boardIds) {
    const sprints = await client.sprints(boardId);
    if (!sprints.length) empty.push(boardId);
    for (const sprint of sprints) found.set(sprint.id, { ...sprint, originBoardId: sprint.originBoardId ?? boardId });
  }
  const kept = db && empty.length ? (await storedSprints(db)).filter((sprint) => !found.has(sprint.id)) : [];
  if (kept.length)
    findings.push({
      code: 'sprints-empty',
      message: `Jira returned no sprints for board ${empty.join(', ')}. ${kept.length} stored sprints that no other board returned were kept: ${kept.map((s) => s.name).join(', ')}.`,
    });
  for (const sprint of kept) found.set(sprint.id, sprint);
  return [...found.values()];
}

async function readUsers(db: Database | undefined, client: JiraClient, accounts: string[], findings: Notice[]) {
  const users = await client.users(accounts);
  if (users.length || !accounts.length) return users;
  const kept = db ? await storedUsers(db, accounts) : [];
  findings.push({ code: 'users-empty', message: `Jira returned no users for ${accounts.length} accounts. The ${kept.length} stored users were kept.` });
  return kept;
}

/** The newest update seen, but never later than the start of the run, and never earlier than before. */
async function moveCursors(db: Database, projectKeys: string[], fetched: Iterable<JiraIssue>, startedAt: string) {
  const start = Date.parse(startedAt);
  const seen = new Map<string, number>();
  for (const { fields: f } of fetched) seen.set(f.project.key, Math.max(seen.get(f.project.key) ?? 0, Date.parse(f.updated)));
  for (const projectKey of projectKeys) {
    const newest = seen.get(projectKey);
    // Nothing came back: a new cursor starts with this run, and an existing one stays.
    const value = new Date(Math.min(newest ?? start, start)).toISOString();
    const moved = newest === undefined ? sql`sync_cursor.last_updated` : sql`greatest(sync_cursor.last_updated, excluded.last_updated)`;
    await db
      .insert(t.syncCursor)
      .values({ projectKey, lastUpdated: value })
      .onConflictDoUpdate({ target: t.syncCursor.projectKey, set: { lastUpdated: sql`least(${moved}, ${startedAt}::timestamptz)` } });
  }
}

/** These references are unique over every source, so the demo and Jira cannot share one. */
async function refuseSyntheticBook(db: Database, rows: NormaliserOutput['rows']) {
  for (const [what, table, column, live, wanted] of [
    ['deliverable ID', 'deliverable', 'ref', true, rows.deliverable.map((r) => r.ref)],
    ['work item key', 'work_item', 'key', false, rows.workItem.map((r) => r.key)],
    ['RAID item key', 'raid_item', 'key', false, rows.raidItem.map((r) => r.key)],
    ['outcome key', 'outcome', 'ref', false, rows.outcome.map((r) => r.ref)],
  ] as const) {
    // A deliverable ID can be used again once its first record is deleted. The others cannot.
    const found = await db.execute<{ ref: string }>(sql`select ${sql.identifier(column)} ref from core.${sql.identifier(table)}
 where source='synthetic' and (deleted_at is null or not ${live}) order by 1`);
    const taken = new Set<string>(wanted);
    const shared = found.rows.filter((row) => taken.has(row.ref)).map((row) => row.ref);
    if (shared.length)
      throw new JiraError(`A Jira ${what} is already in the synthetic demo (${shared.slice(0, 10).join(', ')}). Use a separate migrated database for imports.`);
  }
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

/**
 * The main data transaction has two phases. The fetch phase makes every request to Jira and writes only
 * `raw.jira_issue` rows of the run's own projects. The write phase starts with the writer lock, and every write to a
 * table that projects share comes after it, with its values worked out in memory first.
 */
async function execute(db: Database | undefined, options: Options, startedAt: string, result: JiraResult) {
  const { config, mode, projectKeys, client, cloudId } = options;
  if (!projectKeys.length || projectKeys.some((k) => !PROJECT_KEY.test(k))) throw new JiraError('Invalid project scope.');
  if (db) {
    // Jira numeric ids and project cursors have no site column in this schema.
    const [other] = await db
      .select({ site: t.fieldMap.site })
      .from(t.fieldMap)
      .where(sql`site <> ${cloudId}`)
      .limit(1);
    if (other) throw new JiraError('This database already contains another Jira site. Use a separate database per site.');
  }
  const approved = db && (await readApproval(db, options));
  const fields = await client.fields();
  const { map, missing, ambiguous, absent } = resolveFieldMap(config, fields);
  for (const name of absent) result.findings.push({ code: 'field-absent', message: `Built-in field ${name} is absent.` });
  for (const name of missing) result.errors.push({ code: 'field-missing', message: `Required field ${name} is missing.` });
  for (const name of ambiguous) result.errors.push({ code: 'field-ambiguous', message: `Field ${name} is ambiguous.` });
  if (result.errors.length) {
    result.status = 'failed';
    return;
  }
  const siteStatuses = await client.statuses();
  for (const name of missingStatuses(siteStatuses))
    result.errors.push({ code: 'status-missing', message: `Required status ${name} is not on the Jira site.` });
  if (result.errors.length) {
    result.status = 'failed';
    return;
  }
  const statuses = buildStatusMap(siteStatuses);
  const scope = `project in (${projectKeys.map((k) => `"${k}"`).join(', ')})`;
  const requested = [...new Set([...systemFields, ...Object.values(map)])];
  const queries: { jql: string; answerBy: number }[] = [];
  let inScopeJiraIds: number[] | undefined;
  let deletions = { notices: [] as Notice[], large: false };
  let stored: PdlcIssues = { pdlcReview: [], pdlcWorkProduct: [] };
  if (db) stored = await storedPdlcIssues(db, { fieldMap: map, issueTypes: config.issueTypes }, cloudId);
  if (mode === 'reconcile' && db) {
    const checked = await reconcile(db, options, scope, startedAt, result);
    inScopeJiraIds = checked.ids;
    deletions = checked.deletions;
    for (let i = 0; i < checked.added.length; i += 100)
      queries.push({ jql: scope + ' AND id in (' + checked.added.slice(i, i + 100).join(',') + ')', answerBy: Infinity });
  } else queries.push(await searchQuery(db, options, scope, startedAt));

  const previousKeys = new Map<number, string>();
  if (db) {
    const known = await db
      .select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key, deleted: t.jiraIssue.deletedAt })
      .from(t.jiraIssue);
    // A deleted issue no longer speaks for its key once another issue has it.
    const taken = new Set(known.filter((row) => !row.deleted).map((row) => row.key));
    for (const row of known) if (!row.deleted || !taken.has(row.key)) previousKeys.set(row.id, row.key);
  }
  const changed = new Set<number>();
  const fetched = new Map<string, JiraIssue>();
  for (const { jql, answerBy } of queries) {
    let first = true;
    for await (const items of client.searchAll(jql, requested)) {
      if (first && Date.parse(clock(options.now)) > answerBy)
        throw new JiraError('Jira answered the search too late to be sure that no update was missed. Run the sync again.');
      first = false;
      const page = newest(clean(items), projectKeys);
      if (db) await writePage(db, page, startedAt, changed);
      for (const issue of page) {
        const old = fetched.get(issue.id);
        fetched.set(issue.id, old ? newest([old, issue], projectKeys)[0]! : issue);
      }
    }
  }
  // What the write phase will hold, worked out from reads, so that every request to Jira is made before the writer lock.
  const replaced = db ? await findReusedKeys(db, projectKeys, fetched) : [];
  if (replaced.length)
    result.findings.push({
      code: 'key-reused',
      ...list(replaced),
      message: `${replaced.length} issues were replaced in Jira by other issues with the same keys.`,
    });
  const gone = new Set(replaced.map((row) => row.id));
  const coming = db ? (await loadIssues(db, projectKeys)).filter((issue) => !gone.has(Number(issue.id))) : [...fetched.values()];
  if (inScopeJiraIds) {
    const loaded = new Set(coming.map((v) => Number(v.id)));
    if (loaded.size !== inScopeJiraIds.length || inScopeJiraIds.some((id) => !loaded.has(id)))
      throw new JiraError('Scope changed during reconcile. Retry the run.');
  }
  const historyTypes = new Set<string | undefined>(['tech-deliverable', 'outcome', 'acceptance-criterion', 'pdlc-review']);
  const typeId = issueTypeIds(config.issueTypes);
  const wanted = [...fetched.values()].filter((issue) => historyTypes.has(typeId(issue.fields.issuetype.name))).map((i) => i.id);
  const histories = new Map([...(await client.changelogs(wanted))].map(([id, list]) => [id, clean(list)]));
  // A missing entry can mean hidden history. Preserve the raw history and flag any regression.
  if (db && wanted.some((id) => !histories.has(id))) {
    const missing = new Set(wanted.filter((id) => !histories.has(id)));
    const known = await db.selectDistinct({ id: t.jiraChangelog.issueId }).from(t.jiraChangelog);
    if (known.some((row) => missing.has(String(row.id))))
      throw new JiraError('Previously available Jira history is missing. Check issue permissions and retry.');
  }
  // A sprint in no known state cannot be stored or read. Issues in it are reported as in a sprint not read.
  const sprints = clean(await readSprints(db, options, result.findings)).filter((s) => ['future', 'active', 'closed'].includes(s?.state));
  const upcoming = db ? await previewHistories(db, histories, projectKeys, gone) : histories;
  const accounts = accountIds([coming, ...upcoming.values()]);
  const users = usableUsers(clean(await readUsers(db, client, accounts, result.findings)));
  const reference = options.directory ?? defaultDirectory(config.defaultHubId);

  // ---- The write phase. No request to Jira is made from here on. ----
  let issues = coming;
  let changelogs = histories;
  if (db) {
    // Take the writer lock before anything shared is written, and before either writer can insert reference rows.
    await takeWriterLock(db);
    await markReplaced(db, replaced, startedAt);
    issues = await loadIssues(db, projectKeys);
    changelogs = await saveHistories(db, histories, projectKeys);
    await writeLinks(db, issues, projectKeys);
    await saveAccounts(db, accounts, users, sprints);
    await saveMaps(
      db,
      cloudId,
      Object.entries(map).map(([logicalName, fieldId]) => ({
        site: cloudId,
        logicalName,
        fieldId,
        fieldName: fields.find((f) => f.id === fieldId)!.name,
        resolvedAt: startedAt,
      })),
      statuses.map((s) => ({ ...s, site: cloudId, resolvedAt: startedAt })),
    );
    await ensureDirectory(db, reference, startedAt);
  }
  const directory = db ? await readDirectory(db) : reference;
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
  result.errors.push(...output.errors);
  result.findings.push(...output.findings);
  if (db) await checkRetirements(db, output, options, map, stored, approved, deletions, result);
  Object.assign(result.counts, output.counts);
  result.recordCount = output.recordCount;
  if (!db) return;
  await refuseSyntheticBook(db, output.rows);
  result.counts['raw.changed'] = changed.size;
  result.findings.push(...(await upsertJiraRows(db, output, { now: startedAt, mode, projectKeys, runId: result.runId })));
  await refreshPeople(db, startedAt);
  if (mode !== 'reconcile') await moveCursors(db, projectKeys, fetched.values(), startedAt);
}

const fresh = (): JiraResult => ({ runId: randomUUID(), status: 'succeeded', counts: {}, recordCount: 0, errors: [], findings: [] });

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

/** Ends the data transaction without a status: the run failed and the lock connection says so. It carries the errors already in the result. */
class Stopped extends Error {}

const INTERRUPTED = [{ code: 'interrupted', message: 'The last Jira sync was interrupted.' }];
const textArray = (values: string[]) => sql`array[${sql.join(
  values.map((v) => sql`${v}`),
  sql`, `,
)}]::text[]`;

/**
 * One run over two connections (packet 12, 2.1 and 2.4). The lock connection holds the project locks for the whole
 * run and writes the run's record before and after the data transaction. The data connection writes the data and, as
 * the last statement before COMMIT, the final status of a run that succeeded or paused.
 */
export async function runJiraSync(options: Options & { pool: Pool }): Promise<JiraResult> {
  const result = fresh(),
    startedAt = clock(options.now);
  const initialRequests = options.client.requestCount;
  const { projectKeys } = options;
  if (!projectKeys.length || projectKeys.some((k) => !PROJECT_KEY.test(k))) {
    result.status = 'failed';
    result.errors.push(failure(new JiraError('Invalid project scope.')));
    return result;
  }
  readDbConnection();
  const conns = await openRunConnections(options.pool, result.runId);
  let destroy: unknown;
  try {
    const { lockDb, dataDb } = conns;
    for (const key of [...projectKeys].sort()) {
      if (await tryProjectLock(lockDb, key)) continue;
      await unlockAll(lockDb);
      return { ...result, status: 'refused', reason: 'locked', project: key };
    }
    // Seam, step 3 (12.2): a project with an unfinished backfill refuses every mode but `backfill`, `reason: 'backfill-unfinished'`.
    // Any live run that shares a project would hold its lock, which this run now holds. Their reservations keep counting.
    await lockDb
      .update(t.syncRun)
      .set({ status: 'failed', finishedAt: startedAt, errors: INTERRUPTED })
      .where(and(eq(t.syncRun.source, 'jira'), eq(t.syncRun.status, 'running'), sql`${t.syncRun.projectKeys} && ${textArray(projectKeys)}`));
    await lockDb.insert(t.syncRun).values({
      id: result.runId,
      system: 'work-tracker',
      source: 'jira',
      mode: options.mode,
      startedAt,
      asOf: startedAt,
      status: 'running',
      projectKeys,
    });
    // Seams: step 6, the budget reservation (12.2), and step 7, the restricted-issue purge (13.1), come here.
    let finishing = false;
    try {
      await dataDb.transaction(async (tx) => {
        // A savepoint lets a pause keep its findings while everything it wrote is rolled back.
        try {
          await tx.transaction((inner) => execute(inner, options, startedAt, result));
        } catch (e) {
          if (!(e instanceof Paused)) throw e;
          // Everything was rolled back, so nothing was counted. A pause keeps its findings, because they are the list to review.
          result.counts = {};
        }
        if (result.status === 'failed') throw new Stopped();
        result.counts['jira.requests'] = options.client.requestCount - initialRequests;
        const { counts, errors, findings } = result;
        const status = result.status as 'succeeded' | 'paused';
        const recordCount = status === 'succeeded' ? result.recordCount : 0;
        // Still the holder of every project lock? If not, nothing may commit: another run for a project may be going.
        await assertProjectLocks(tx, conns.lockPid, projectKeys);
        // The last statement before COMMIT, so the data and the status land together.
        await tx
          .update(t.syncRun)
          .set({ status, counts, errors, findings, recordCount, finishedAt: clock(options.now) })
          .where(eq(t.syncRun.id, result.runId));
        finishing = true;
      });
    } catch (e) {
      const stopped = e instanceof Stopped;
      const errors = stopped ? result.errors : [...result.errors, failure(e)];
      const findings = stopped ? result.findings : [];
      const counts = { 'jira.requests': options.client.requestCount - initialRequests };
      // Only a run still marked running: a commit that landed before the connection was lost is not overwritten.
      let wrote: { id: string }[] | undefined;
      try {
        wrote = await lockDb
          .update(t.syncRun)
          .set({ status: 'failed', counts, errors, findings, recordCount: 0, finishedAt: clock(options.now) })
          .where(and(eq(t.syncRun.id, result.runId), eq(t.syncRun.status, 'running')))
          .returning({ id: t.syncRun.id });
      } catch (writeError) {
        // The lock connection is gone: the record stays `running` and the next run marks it. Its error must not hide the run's own.
        if (finishing) throw writeError; // a commit that may have landed, and no way to ask: do not guess
        wrote = [];
      }
      if (wrote.length || !finishing) {
        Object.assign(result, { status: 'failed', counts, errors, findings, recordCount: 0 });
        if (!stopped && !(e instanceof JiraError)) destroy = e;
        if (destroy) throw destroy;
      }
    }
    return result;
  } finally {
    await conns.release(destroy);
  }
}
