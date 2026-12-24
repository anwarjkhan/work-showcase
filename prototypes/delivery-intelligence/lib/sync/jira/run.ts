import { randomUUID } from 'node:crypto';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { plannedRetirements, upsertJiraRows } from '@/lib/db/upsert';
import { openRunConnections, readDbConnection } from '../connections';
import type { TickCache } from '../tick-cache';
import { assertProjectLocks, takeWriterLock, tryProjectLock, unlockAll } from '../locks';
import { backfillToCore, confirmationMessage, notPausedBy, unfinishedBackfills, unfinishedMessage, type BackfillContext } from './backfill';
import { closeReservation, isRunMeter, reserve, type BudgetMode, type RunMeter } from './budget';
import type { JiraClient } from './client';
import { defaultDirectory, ensureDirectory, readDirectory, refreshPeople, type JiraDirectory } from './directory';
import { JiraBadRequestError, JiraBudgetError, JiraError, JiraLimitError } from './errors';
import { resolveFieldMap } from './fields';
import { normaliseJira } from './normalise';
import { clean } from './normalise/clean';
import { issueTypeIds } from './normalise/issue-types';
import { lowerHeldProducts, lowerHeldReviews } from './normalise/held';
import { text } from './normalise/text';
import { storedPdlcIssues, type PdlcIssues } from './pdlc-issues';
import { holdSlots, purgeRestricted } from './purge';
import {
  idScope,
  isRestricted,
  keepHistory,
  MAX_IDS,
  openOnly,
  projectScope,
  reduceIssue,
  restrictedQuery,
  scrubNotices,
  SECURITY_FIELD,
  type Tokens,
} from './restricted';
import { countOf, dependentsOf, emptied, sameListing, type Dependent, type Item } from './retirements';
import { buildStatusMap, missingStatuses } from './normalise/status-map';
import type { HeldSlotInput, NormaliserInput, NormaliserOutput } from './normalise/types';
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
import type { JiraChangelogHistory, JiraIssue, JiraSprint } from './types';

interface Options {
  client: JiraClient;
  config: JiraConfig;
  mode: NormaliserInput['mode'];
  projectKeys: string[];
  /** Every configured project (`env.projectKeys`): the restricted query covers them all, whatever this run's scope. Defaults to `projectKeys`. */
  allProjectKeys?: string[];
  boardIds: number[];
  cloudId: string;
  directory?: JiraDirectory;
  now: string | Date | (() => string | number | Date);
  /** The id of a paused run of the same mode. Exactly the records it lists may go. */
  confirmDeletions?: string;
  /** `JIRA_POINTS_PER_HOUR`, checked by the command (`readPointsPerHour`). */
  pointsPerHour: number;
  /** `JIRA_BOARD_PROJECTS`. A run reads only the sprints of its projects' boards. Unset: every board. */
  boardProjects?: ReadonlyMap<number, string[]>;
  /** Shared by the runs of one tick. */
  tick?: TickCache;
  /** Only for `backfill`: a catch-up from this instant instead of a full backfill (P5). */
  catchUpFrom?: Date;
}
interface Notice {
  code: string;
  message: string;
  /** Only for `jira-limit`: when Jira said its window resets (`X-RateLimit-Reset`), if it said. */
  resetAt?: string;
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
  reason?: 'locked' | 'backfill-unfinished' | 'confirmation-unknown';
  /** Only for `refused`: the project whose lock another run holds, whose backfill is unfinished, or that the confirmation is not for. */
  project?: string;
  /** Only for a `backfill-unfinished` or `confirmation-unknown` refusal: what a person does next. */
  message?: string;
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
  // Every search asks for it, so that an issue with a security level is dropped on arrival (packet 13, 6.2 item 2).
  SECURITY_FIELD,
];
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const clock = (now: Options['now']) => new Date(typeof now === 'function' ? now() : now).toISOString();
/**
 * SQLSTATE 40P01: two runs each waited for rows the other holds (review 12.1, m3). It is an ordinary failed run,
 * retried by the schedule like any other, not an unexpected error.
 */
const isDeadlock = (e: unknown) => {
  const found = e as { code?: unknown; cause?: { code?: unknown } } | null;
  return found?.code === '40P01' || found?.cause?.code === '40P01';
};
function failure(e: unknown): Notice {
  if (isDeadlock(e)) return { code: 'deadlock', message: 'The database ended the run because it deadlocked with another. It is tried again.' };
  // Jira said no, not our ledger: the schedule backs off and never makes a catch-up of it (review 12.2, M1).
  if (e instanceof JiraLimitError)
    return { code: 'jira-limit', message: e.message, ...(e.resetAt ? { resetAt: e.resetAt.toISOString() } : {}) };
  if (e instanceof JiraBudgetError) return { code: 'budget', message: 'Jira, over the hourly limit.' };
  if (e instanceof JiraError) return { code: e.name, message: e.message };
  return { code: e instanceof Error ? e.constructor.name : 'Error', message: 'unexpected error' };
}

/** Ends a run that must wait for a person: the savepoint rolls back and the record says `paused`. */
class Paused extends Error {}

/**
 * Jira refused a query that names `level` (400). Atlassian's JQL reference says the field exists only where issue
 * security is enabled, so a site without an issue security scheme may refuse every query of the sync. The run fails:
 * it never asks again without the filter (packet 13, 6.2 item 1).
 */
export const LEVEL_REFUSED =
  'Jira refused a search that names the field level (400). This Jira site may have no issue security, and Jira then refuses level in a query. The sync only asks for issues with no security level and never searches without that filter, so the run stopped. Ask the Jira administrator whether issue security is enabled.';
/** Any other 400 from a search: a project key that does not exist or is not visible, say. The run fails the same way. */
export const SEARCH_REFUSED =
  'Jira refused a search (400). A configured project may not exist or may not be visible to the sync account. The run stopped; it never searches without the security filter.';
async function refusedLevel<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    // Fail closed either way; only the diagnosis differs.
    if (e instanceof JiraBadRequestError) throw new JiraError(e.namesLevel ? LEVEL_REFUSED : SEARCH_REFUSED);
    throw e;
  }
}
async function* searchOpen(client: JiraClient, jql: string, fields: string[]) {
  const pages = client.searchAll(jql, fields)[Symbol.asyncIterator]();
  for (;;) {
    const next = await refusedLevel(() => pages.next());
    if (next.done) return;
    yield next.value;
  }
}

/** What a run needs before its data transaction: the field and status lists and the restricted issues, read once. */
interface Prepared {
  fields: Awaited<ReturnType<JiraClient['fields']>>;
  map: Record<string, string>;
  siteStatuses: Awaited<ReturnType<JiraClient['statuses']>>;
  tokens: Tokens;
}

/**
 * The field list, the statuses, and before any other search the restricted query over every configured project
 * (packet 13, 6.2 item 3). The answer is kept in memory only. Writes nothing. Sets `result.status = 'failed'` and
 * returns undefined when a required field or status is missing.
 */
async function prepare(db: Database | undefined, options: Options, result: JiraResult): Promise<Prepared | undefined> {
  const { config, client, cloudId } = options;
  if (!options.projectKeys.length || options.projectKeys.some((k) => !PROJECT_KEY.test(k))) throw new JiraError('Invalid project scope.');
  if (db) {
    // Jira numeric ids and project cursors have no site column in this schema.
    const [other] = await db
      .select({ site: t.fieldMap.site })
      .from(t.fieldMap)
      .where(sql`site <> ${cloudId}`)
      .limit(1);
    if (other) throw new JiraError('This database already contains another Jira site. Use a separate database per site.');
  }
  const fields = options.tick?.fields ?? (await client.fields());
  if (options.tick) options.tick.fields = fields;
  const { map, missing, ambiguous, absent } = resolveFieldMap(config, fields);
  for (const name of absent) result.findings.push({ code: 'field-absent', message: `Built-in field ${name} is absent.` });
  for (const name of missing) result.errors.push({ code: 'field-missing', message: `Required field ${name} is missing.` });
  for (const name of ambiguous) result.errors.push({ code: 'field-ambiguous', message: `Field ${name} is ambiguous.` });
  if (result.errors.length) {
    result.status = 'failed';
    return undefined;
  }
  // Without the field, nothing can tell an issue with a security level from one without.
  if (!fields.some((f) => f.id === SECURITY_FIELD)) throw new JiraError('This Jira site does not report security levels. The sync does not run without them.');
  const siteStatuses = options.tick?.statuses ?? (await client.statuses());
  if (options.tick) options.tick.statuses = siteStatuses;
  for (const name of missingStatuses(siteStatuses))
    result.errors.push({ code: 'status-missing', message: `Required status ${name} is not on the Jira site.` });
  if (result.errors.length) {
    result.status = 'failed';
    return undefined;
  }
  const tokens: Tokens = { ids: new Set(), keys: new Set(), refs: new Set() };
  const refField = map.deliverableId ?? 'deliverableId';
  const all = [...new Set(options.allProjectKeys ?? options.projectKeys)].sort();
  let answer = options.tick?.restricted;
  if (!answer) {
    answer = [];
    for await (const page of searchOpen(client, restrictedQuery(all), ['id', 'key', SECURITY_FIELD, refField])) answer.push(...(clean(page) as JiraIssue[]));
    if (options.tick) options.tick.restricted = answer;
  }
  for (const issue of answer) {
      // Only an issue that carries a level counts. A Jira that ignored this filter must not empty the book.
      if (!isRestricted(issue) || !/^[1-9]\d*$/.test(String(issue?.id)) || !Number.isSafeInteger(Number(issue.id))) continue;
      tokens.ids.add(Number(issue.id));
      if (typeof issue.key === 'string' && issue.key) tokens.keys.add(issue.key);
      const ref = text(issue.fields?.[refField]);
      if (ref) tokens.refs.add(ref.trim());
  }
  if (db && tokens.ids.size) {
    // The keys these issues had before, and the one raw holds now, so that no old key is left either (R15).
    const ids = JSON.stringify([...tokens.ids]);
    const older = await db.execute<{ key: string }>(sql`select key from raw.jira_issue where jira_id in (select value::bigint from jsonb_array_elements_text(${ids}::jsonb))
 union select item->>'fromString' from raw.jira_changelog, jsonb_array_elements(items) item
 where issue_id in (select value::bigint from jsonb_array_elements_text(${ids}::jsonb)) and item->>'field' = 'Key' and item->>'fromString' is not null`);
    for (const { key } of older.rows) if (key) tokens.keys.add(key);
  }
  return { fields, map, siteStatuses, tokens };
}

/** The run's own findings and errors, without a restricted issue. A last net: what arrives was already filtered. */
function scrubResult(result: JiraResult, tokens: Tokens | undefined) {
  if (!tokens) return;
  result.errors = scrubNotices(result.errors, tokens);
  result.findings = scrubNotices(result.findings, tokens);
}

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
  let answerBy = Infinity;
  const cursors = new Map<string, string>();
  if (db && options.mode === 'incremental')
    for (const c of await db.select().from(t.syncCursor).where(inArray(t.syncCursor.projectKey, options.projectKeys)))
      cursors.set(c.projectKey, c.lastUpdated);
  if (!cursors.size) return { jql: openOnly(scope, 'updated'), answerBy };
  const clauses = options.projectKeys.map((key) => {
    const cursor = cursors.get(key);
    if (!cursor) return `(project = "${key}")`;
    const minutes = minutesBack(cursor, startedAt, options.config.overlapMinutes);
    answerBy = Math.min(answerBy, Date.parse(cursor) + minutes * 60000);
    return `(project = "${key}" AND updated >= "-${minutes}m")`;
  });
  return { jql: openOnly(clauses.join(' OR '), 'updated'), answerBy };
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
async function reconcile(db: Database, options: Options & { tokens?: Tokens }, scope: string, startedAt: string, result: JiraResult) {
  const { projectKeys, config } = options;
  // An issue with a security level is dropped here too, so a Jira that ignores the filter cannot fail the reconcile.
  const listed = await refusedLevel(() => options.client.idsInScope(openOnly(scope)));
  const ids = new Set(listed.filter((v) => !v.restricted).map((v) => numericId(v.id)).filter((id) => !options.tokens?.ids.has(id)));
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
  return { ids: [...ids], added: [...ids].filter((id) => !live.has(id)), removed: removed.map((v) => v.id), deletions: { notices, large } };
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
async function readSprints(db: Database | undefined, { client, boardIds, boardProjects }: Options, findings: Notice[]) {
  const found = new Map<number, JiraSprint>();
  const empty: number[] = [];
  for (const boardId of boardIds) {
    const sprints = await client.sprints(boardId);
    if (!sprints.length) empty.push(boardId);
    for (const sprint of sprints) found.set(sprint.id, { ...sprint, originBoardId: sprint.originBoardId ?? boardId });
  }
  // With the board map, what an empty board keeps is kept within the project's boards.
  const mine = (sprint: JiraSprint) => !boardProjects || boardIds.includes(sprint.originBoardId!);
  const kept = db && empty.length ? (await storedSprints(db)).filter((sprint) => !found.has(sprint.id) && mine(sprint)) : [];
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

/** The slots a purge holds at a ceiling (packet 13, 6.4). */
async function readHeldSlots(db: Database): Promise<HeldSlotInput[]> {
  const rows = await db.select().from(t.heldSlot);
  return rows.map(({ pdlcRunId, stageId, slotKind, slot, ceiling }) => ({ pdlcRunId, stageId, slotKind: slotKind as HeldSlotInput['slotKind'], slot, ceiling }));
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
async function execute(
  db: Database | undefined,
  options: Options,
  startedAt: string,
  result: JiraResult,
  prepared: Prepared,
  /** The core step of a stepped backfill: the issues and histories are in raw already, and no Jira search is made. */
  saved?: { fetched: Map<string, JiraIssue>; changed: Set<number>; histories: Map<string, JiraChangelogHistory[]> },
) {
  const { config, mode, projectKeys, client, cloudId } = options;
  const { fields, map, siteStatuses, tokens } = prepared;
  const approved = db && (await readApproval(db, options));
  const statuses = buildStatusMap(siteStatuses);
  const scope = projectScope(projectKeys);
  /** An issue as it may be stored: none with a security level, and none that names one (6.2 items 2 and 4). */
  const open = (items: JiraIssue[]) =>
    (clean(items) as JiraIssue[]).filter((i) => !isRestricted(i) && !tokens.ids.has(Number(i?.id))).map((i) => reduceIssue(i, tokens, map));
  const requested = [...new Set([...systemFields, ...Object.values(map)])];
  const queries: { jql: string; answerBy: number }[] = [];
  let inScopeJiraIds: number[] | undefined;
  let deletions = { notices: [] as Notice[], large: false };
  let removedIds: number[] = [];
  let stored: PdlcIssues = { pdlcReview: [], pdlcWorkProduct: [] };
  if (db) stored = await storedPdlcIssues(db, { fieldMap: map, issueTypes: config.issueTypes }, cloudId);
  if (mode === 'reconcile' && db) {
    const checked = await reconcile(db, { ...options, tokens }, scope, startedAt, result);
    inScopeJiraIds = checked.ids;
    deletions = checked.deletions;
    removedIds = checked.removed;
    for (let i = 0; i < checked.added.length; i += MAX_IDS)
      queries.push({ jql: openOnly(scope + ' AND ' + idScope(checked.added.slice(i, i + MAX_IDS))), answerBy: Infinity });
  } else if (!saved) queries.push(await searchQuery(db, options, scope, startedAt));

  const previousKeys = new Map<number, string>();
  if (db) {
    const known = await db
      .select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key, deleted: t.jiraIssue.deletedAt })
      .from(t.jiraIssue);
    // A deleted issue no longer speaks for its key once another issue has it.
    const taken = new Set(known.filter((row) => !row.deleted).map((row) => row.key));
    for (const row of known) if (!row.deleted || !taken.has(row.key)) previousKeys.set(row.id, row.key);
  }
  const changed = saved?.changed ?? new Set<number>();
  const fetched = saved?.fetched ?? new Map<string, JiraIssue>();
  for (const { jql, answerBy } of queries) {
    let first = true;
    for await (const items of searchOpen(client, jql, requested)) {
      if (first && Date.parse(clock(options.now)) > answerBy)
        throw new JiraError('Jira answered the search too late to be sure that no update was missed. Run the sync again.');
      first = false;
      const page = newest(open(items), projectKeys);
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
  const wanted = (saved ? [] : [...fetched.values()]).filter((issue) => historyTypes.has(typeId(issue.fields.issuetype.name))).map((i) => i.id);
  // Only the history the normaliser reads is kept, and none of it names a restricted issue (6.2 item 5).
  const histories =
    saved?.histories ??
    new Map([...(await client.changelogs(wanted))].map(([id, list]) => [id, (clean(list) as typeof list).map((h) => keepHistory(h, tokens, map))]));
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
  if (db && removedIds.length && !config.purgeDeleted)
    // A review or work product issue that reconcile marks deleted holds its slot, as a purge does (review 13.1, S5). With
    // a sync account that cannot see restricted issues, a refusal that became restricted looks deleted, and the gate
    // must not look better for it. A real deletion is held too: a person releases it with sync:held.
    await holdSlots(db, removedIds, { fieldMap: map, issueTypes: config.issueTypes, site: cloudId }, startedAt);
  const heldSlots = db ? await readHeldSlots(db) : [];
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
    heldSlots,
  });
  result.errors.push(...output.errors);
  result.findings.push(...output.findings);
  if (db) await checkRetirements(db, output, options, map, stored, approved, deletions, result);
  if (db && config.purgeDeleted && removedIds.length) {
    // purgeDeleted (6.2 item 10): what the reconcile would mark deleted is purged instead, now that the threshold check
    // has passed or a person has confirmed. A slot that loses its issue is held as for a restricted issue.
    const gone = await db.select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key }).from(t.jiraIssue).where(inArray(t.jiraIssue.jiraId, removedIds));
    const purged: Tokens = { ids: new Set([...tokens.ids, ...removedIds]), keys: new Set([...tokens.keys, ...gone.map((g) => g.key)]), refs: tokens.refs };
    await purgeRestricted(db, removedIds, purged, { fieldMap: map, issueTypes: config.issueTypes, site: cloudId }, startedAt, { withheld: false });
    const held = await readHeldSlots(db);
    lowerHeldReviews(output.rows, held);
    lowerHeldProducts(output.rows, held);
    scrubResult(result, purged);
  }
  Object.assign(result.counts, output.counts);
  result.recordCount = output.recordCount;
  if (!db) return;
  await refuseSyntheticBook(db, output.rows);
  result.counts['raw.changed'] = changed.size;
  result.findings.push(...(await upsertJiraRows(db, output, { now: startedAt, mode, projectKeys, runId: result.runId })));
  await refreshPeople(db, startedAt);
  // A backfill's core step sets the cursor to the start of its catch-up instead.
  if (mode !== 'reconcile' && !saved) await moveCursors(db, projectKeys, fetched.values(), startedAt);
}

/**
 * A backfill (4.3): the issues, the catch-up and the histories in steps that each commit, then one core step for the
 * run's projects, which writes what screens read and the cursor. A pause there leaves the position at `core`.
 */
async function backfill(
  dataDb: Database,
  options: Options,
  startedAt: string,
  result: JiraResult,
  prepared: Prepared,
  meter: RunMeter,
  lockPid: number,
  finish: (body: (inner: Database) => Promise<void>, whenPaused?: (tx: Database) => Promise<void>) => Promise<void>,
) {
  const { config, projectKeys } = options;
  const { map, tokens } = prepared;
  const changed = new Set<number>();
  const context: BackfillContext = {
    dataDb,
    client: options.client,
    meter,
    config,
    projectKeys,
    lockPid,
    runId: result.runId,
    startedAt,
    now: () => clock(options.now),
    catchUpFrom: options.catchUpFrom,
    confirmed: Boolean(options.confirmDeletions),
    map,
    tokens,
    requested: [...new Set([...systemFields, ...Object.values(map)])],
    search: (jql, fields) => searchOpen(options.client, jql, fields),
    open: (items) =>
      (clean(items) as JiraIssue[]).filter((i) => !isRestricted(i) && !tokens.ids.has(Number(i?.id))).map((i) => reduceIssue(i, tokens, map)),
    changed,
    histories: new Map(),
  };
  await backfillToCore(context);
  const mine = inArray(t.backfillPosition.projectKey, projectKeys);
  await finish(
    async (inner) => {
      const rows = await inner.select().from(t.backfillPosition).where(mine);
      const fetched = new Map<string, JiraIssue>();
      for (const row of rows) {
        const found = await inner
          .select({ payload: t.jiraIssue.payload })
          .from(t.jiraIssue)
          .where(and(eq(t.jiraIssue.projectKey, row.projectKey), isNull(t.jiraIssue.deletedAt), gte(t.jiraIssue.fetchedAt, row.startedAt)));
        for (const { payload } of found) fetched.set((payload as JiraIssue).id, payload as JiraIssue);
      }
      await execute(inner, options, startedAt, result, prepared, { fetched, changed, histories: context.histories });
      if (result.status === 'failed') return;
      for (const row of rows) {
        // The start of the run in which the catch-up began, so the next incremental reads what was edited during it.
        const lastUpdated = row.catchUpStartedAt ?? startedAt;
        await inner
          .insert(t.syncCursor)
          .values({ projectKey: row.projectKey, lastUpdated })
          .onConflictDoUpdate({ target: t.syncCursor.projectKey, set: { lastUpdated } });
      }
      // A finished row needs no position, and keeps no issue id.
      await inner
        .update(t.backfillPosition)
        .set({ completedAt: clock(options.now), pausedRunId: null, afterIssueId: 0, afterHistoryId: 0 })
        .where(mine);
      await assertProjectLocks(inner, lockPid, projectKeys);
    },
    async (tx) => {
      await tx.update(t.backfillPosition).set({ pausedRunId: result.runId }).where(mine);
    },
  );
}

const fresh = (): JiraResult => ({ runId: randomUUID(), status: 'succeeded', counts: {}, recordCount: 0, errors: [], findings: [] });

/** Without a database the dry run allows itself one step, in memory, and records nothing. */
export async function dryRunJira(options: Omit<Options, 'mode' | 'confirmDeletions'> & { pool?: Pool }) {
  const result = fresh();
  let tokens: Tokens | undefined;
  const meter = meterOf(options.client);
  const conn = await options.pool?.connect();
  const db = conn && drizzle(conn, { schema: t });
  try {
    const { requestPoints: points } = options.config;
    if (db) {
      const open = () => reserve(db, { runId: result.runId, mode: 'dry-run', now: new Date(clock(options.now)), pointsPerHour: options.pointsPerHour, points });
      const first = await open();
      if (!first.granted) throw new JiraBudgetError();
      meter.start({
        points,
        first: { id: 'id' in first ? first.id : '', grant: first.granted },
        reserveAgain: async () => {
          const next = await open();
          return 'id' in next ? { id: next.id, grant: next.granted } : null;
        },
        close: (step, used) => closeReservation(db, step.id, used, new Date(clock(options.now))),
      });
    } else
      meter.start({
        points,
        first: { id: '', grant: Math.ceil(0.25 * options.pointsPerHour) },
        reserveAgain: async () => null,
        close: async () => {},
      });
    // The dry run has no database, so it purges nothing, but it filters and reduces the same way (6.2 item 9).
    const prepared = await prepare(undefined, options as Options, result);
    tokens = prepared?.tokens;
    if (prepared) await execute(undefined, { ...options, mode: 'backfill' }, clock(options.now), result, prepared);
  } catch (e) {
    if (!(e instanceof JiraError)) throw e;
    result.status = 'failed';
    result.errors.push(failure(e));
  } finally {
    await meter.finish().catch(() => {});
    conn?.release();
  }
  scrubResult(result, tokens);
  return result;
}

/** A run must be held to its reservation, so its client needs a meter that a run can start. */
function meterOf(client: JiraClient): RunMeter {
  if (!isRunMeter(client.meter)) throw new JiraError('This Jira client has no meter a run can hold to a budget.');
  return client.meter;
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
  const meter = meterOf(options.client);
  const boardProjects = options.boardProjects;
  if (boardProjects)
    options = { ...options, boardIds: options.boardIds.filter((id) => boardProjects.get(id)?.some((p) => projectKeys.includes(p))) };
  const conns = await openRunConnections(options.pool, result.runId);
  let destroy: unknown;
  try {
    const { lockDb, dataDb } = conns;
    for (const key of [...projectKeys].sort()) {
      if (await tryProjectLock(lockDb, key)) continue;
      await unlockAll(lockDb);
      return { ...result, status: 'refused', reason: 'locked', project: key };
    }
    // Step 3: an unfinished backfill refuses every other mode, and writes no record (B21).
    if (options.mode !== 'backfill') {
      const [open] = await unfinishedBackfills(lockDb, projectKeys);
      if (open) {
        await unlockAll(lockDb);
        return { ...result, status: 'refused', reason: 'backfill-unfinished', project: open.projectKey, message: unfinishedMessage(open) };
      }
    }
    // A confirmation of a backfill is for the run whose core step paused, and for nothing else: checked before any
    // request, so an unknown id, or the same confirmation again after it went through, reads nothing from Jira and
    // restarts no backfill (review 12.2, S1). A matching id whose list no longer fits still pauses with
    // `confirmation-differs`, in the core step.
    if (options.mode === 'backfill' && options.confirmDeletions) {
      const key = await notPausedBy(lockDb, projectKeys, options.confirmDeletions);
      if (key) {
        await unlockAll(lockDb);
        return { ...result, status: 'refused', reason: 'confirmation-unknown', project: key, message: confirmationMessage(key) };
      }
    }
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
    let finishing = false;
    let tokens: Tokens | undefined;
    const points = options.config.requestPoints;
    const open = () =>
      reserve(lockDb, {
        runId: result.runId,
        mode: options.mode as BudgetMode,
        now: new Date(clock(options.now)),
        pointsPerHour: options.pointsPerHour,
        points,
      });
    const counted = () => ({
      'jira.requests': options.client.requestCount - initialRequests,
      ...(meter.nearLimit ? { 'jira.nearLimit': meter.nearLimit } : {}),
    });
    try {
      // Step 6: the first reservation. Refused, the run makes no request at all (B29).
      const first = await open();
      if (!first.granted) throw new JiraBudgetError();
      meter.start({
        points,
        first: { id: 'id' in first ? first.id : '', grant: first.granted },
        reserveAgain: async () => {
          const next = await open();
          return 'id' in next ? { id: next.id, grant: next.granted } : null;
        },
        close: (step, used) => closeReservation(lockDb, step.id, used, new Date(clock(options.now))),
      });
      // Step 7: the restricted query, then the purge in its own transaction, committed before the main data transaction
      // starts, so that a later failure or pause cannot undo it. It runs on every run (packet 13, 6.2 item 7 and 6.3).
      const prepared = await prepare(dataDb, options, result);
      if (!prepared) throw new Stopped();
      tokens = prepared.tokens;
      await dataDb.transaction(async (tx) => {
        // The purge takes the writer lock first, then keeps only the ids raw stores (6.3).
        await purgeRestricted(
          tx,
          [...tokens!.ids],
          tokens!,
          { fieldMap: prepared.map, issueTypes: options.config.issueTypes, site: options.cloudId },
          startedAt,
        );
        // Still the holder of every project lock? If not, nothing may commit.
        await assertProjectLocks(tx, conns.lockPid, projectKeys);
      });
      /** The transaction that ends the run: its data, then, as its last statement before COMMIT, the final status. */
      const finish = (body: (inner: Database) => Promise<void>, whenPaused?: (tx: Database) => Promise<void>) =>
        dataDb.transaction(async (tx) => {
          // A savepoint lets a pause keep its findings while everything it wrote is rolled back.
          try {
            await tx.transaction(body);
          } catch (e) {
            if (!(e instanceof Paused)) throw e;
            // Everything was rolled back, so nothing was counted. A pause keeps its findings, because they are the list to review.
            result.counts = {};
          }
          if (result.status === 'failed') throw new Stopped();
          if (result.status === 'paused') await whenPaused?.(tx);
          scrubResult(result, tokens);
          Object.assign(result.counts, counted());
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
      if (options.mode === 'backfill') await backfill(dataDb, options, startedAt, result, prepared, meter, conns.lockPid, finish);
      else await finish((inner) => execute(inner, options, startedAt, result, prepared));
    } catch (e) {
      const stopped = e instanceof Stopped;
      scrubResult(result, tokens);
      // The run's own failure passes the last net too (it is added after the scrub above).
      const errors = stopped ? result.errors : tokens ? scrubNotices([...result.errors, failure(e)], tokens) : [...result.errors, failure(e)];
      const findings = stopped ? result.findings : [];
      const counts = counted();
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
        if (!stopped && !(e instanceof JiraError) && !isDeadlock(e)) destroy = e;
        if (destroy) throw destroy;
      }
    }
    return result;
  } finally {
    // The open reservation is closed; if the lock connection is gone it stays open and counts in full.
    await meter.finish().catch(() => {});
    await conns.release(destroy);
  }
}
