/**
 * A backfill in steps (packet 12-13, 4.3). Each step is one transaction on the data connection, and it commits:
 * issues by id, then a catch-up of what changed meanwhile, then histories. The core step, which writes what screens
 * read, is in `run.ts`. A step stops before the request that would pass its grant, saves its position and commits.
 */
import { and, asc, eq, gte, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { assertProjectLocks, takeWriterLock } from '../locks';
import type { RunMeter } from './budget';
import { CHANGELOG_BATCH_SIZE, type JiraClient } from './client';
import { JiraBudgetError, JiraError, JiraStepFull } from './errors';
import { clean } from './normalise/clean';
import { issueTypeIds } from './normalise/issue-types';
import { newest, saveHistories, writePage } from './raw';
import { keepHistory, openOnly, type Tokens } from './restricted';
import type { JiraChangelogHistory, JiraIssue } from './types';

export type Position = typeof t.backfillPosition.$inferSelect;

/** The projects whose backfill is not finished, in key order. */
export async function unfinishedBackfills(db: Database, projectKeys: string[]) {
  return db
    .select()
    .from(t.backfillPosition)
    .where(and(inArray(t.backfillPosition.projectKey, projectKeys), isNull(t.backfillPosition.completedAt)))
    .orderBy(asc(t.backfillPosition.projectKey));
}

/** The projects already loaded by a backfill: a manual full backfill of one needs `--yes` (B35). */
export async function loadedProjects(db: Database, projectKeys: string[]): Promise<string[]> {
  const rows = await db
    .select({ key: t.backfillPosition.projectKey })
    .from(t.backfillPosition)
    .where(and(inArray(t.backfillPosition.projectKey, projectKeys), isNotNull(t.backfillPosition.completedAt)))
    .orderBy(asc(t.backfillPosition.projectKey));
  return rows.map((r) => r.key);
}

export const backfillWarning = (keys: string[]) =>
  `A backfill of ${keys.join(', ')} stops their other syncs until it finishes, which may take hours. Add --yes to run it.`;

/**
 * Why a confirmation cannot go on, before any request (review 12.2, S1): the first project, in key order, whose backfill
 * is not waiting for a person, or every project when the id is no paused backfill run of them. Undefined when it may go
 * on: then it redoes the core step from raw, and a list that no longer fits pauses again with `confirmation-differs`.
 */
export async function notPausedBy(db: Database, projectKeys: string[], confirmation: string): Promise<string | undefined> {
  const keys = [...projectKeys].sort();
  const rows = await db.select().from(t.backfillPosition).where(inArray(t.backfillPosition.projectKey, keys));
  const waiting = new Set(rows.filter((r) => !r.completedAt && r.pausedRunId).map((r) => r.projectKey));
  const notWaiting = keys.find((key) => !waiting.has(key));
  if (notWaiting) return notWaiting;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(confirmation)) return keys[0];
  const [run] = await db
    .select({ id: t.syncRun.id })
    .from(t.syncRun)
    .where(
      and(
        eq(t.syncRun.id, confirmation),
        eq(t.syncRun.source, 'jira'),
        eq(t.syncRun.mode, 'backfill'),
        eq(t.syncRun.status, 'paused'),
        sql`${t.syncRun.projectKeys} @> array[${sql.join(keys.map((k) => sql`${k}`), sql`, `)}]::text[]`,
      ),
    );
  return run ? undefined : keys[0];
}

export const confirmationMessage = (key: string) =>
  `The confirmation is not for a backfill of ${key} that is waiting for a person. Nothing was run. Use the run id that the paused backfill printed.`;

export const unfinishedMessage = (row: Position) =>
  row.pausedRunId
    ? `A backfill of ${row.projectKey} is waiting for a person: run --mode backfill --confirm-deletions ${row.pausedRunId}.`
    : `A backfill of ${row.projectKey} is not finished. Run --mode backfill to resume it.`;

export interface BackfillContext {
  dataDb: Database;
  client: JiraClient;
  meter: RunMeter;
  config: JiraConfig;
  projectKeys: string[];
  lockPid: number;
  runId: string;
  startedAt: string;
  now(): string;
  catchUpFrom?: Date;
  /** A person confirms a paused core step: it is done again from raw. */
  confirmed: boolean;
  map: Record<string, string>;
  tokens: Tokens;
  requested: string[];
  /** A search through `openOnly`, with the refusals of the run. */
  search(jql: string, fields: string[]): AsyncIterable<JiraIssue[]>;
  /** A page as it may be stored: none restricted, reduced. */
  open(items: JiraIssue[]): JiraIssue[];
  changed: Set<number>;
  /** The histories fetched in this run, for the core step: entries the table cannot hold are still reported. */
  histories: Map<string, JiraChangelogHistory[]>;
}

/**
 * The row of a project, made or restarted the first time this run touches it: there is none, the backfill was
 * complete, or it waits for a person and no confirmation was given (a person asked for it again, so Jira is read
 * again). An unfinished one is resumed.
 */
async function position(db: Database, project: string, ctx: BackfillContext, first: boolean): Promise<Position> {
  const [row] = await db.select().from(t.backfillPosition).where(eq(t.backfillPosition.projectKey, project));
  if (row && (!first || (!row.completedAt && !(row.pausedRunId && !ctx.confirmed)))) return row;
  const catchUp = ctx.catchUpFrom;
  const fresh = {
    projectKey: project,
    firstRunId: ctx.runId,
    startedAt: ctx.startedAt,
    phase: catchUp ? 'catch-up' : 'issues',
    afterIssueId: 0,
    catchUpFrom: catchUp ? catchUp.toISOString() : null,
    catchUpStartedAt: catchUp ? ctx.startedAt : null,
    afterHistoryId: 0,
    pages: 0,
    pausedRunId: null,
    completedAt: null,
  };
  // Nothing is read yet by this backfill: what an earlier run fetched at this very instant must not count as read.
  await db
    .update(t.jiraIssue)
    .set({ fetchedAt: new Date(Date.parse(ctx.startedAt) - 1).toISOString() })
    .where(and(eq(t.jiraIssue.projectKey, project), gte(t.jiraIssue.fetchedAt, ctx.startedAt)));
  const [made] = await db
    .insert(t.backfillPosition)
    .values(fresh)
    .onConflictDoUpdate({ target: t.backfillPosition.projectKey, set: fresh })
    .returning();
  return made!;
}

const numberOfKey = (key: string) => Number(key.slice(key.lastIndexOf('-') + 1));

/** The next pages after the position, in id order, or in key order when the site's `ORDER BY id` is by key (P2). */
function after(config: JiraConfig, project: string, value: number) {
  if (config.backfillPosition === 'key-number')
    return { order: 'key' as const, clause: value ? ` AND key > "${project}-${value}"` : '', of: (i: JiraIssue) => numberOfKey(i.key) };
  return { order: 'id' as const, clause: ` AND id > ${value}`, of: (i: JiraIssue) => Number(i.id) };
}

/** Phase `issues` or `catch-up`: pages in order, each written as it arrives. Returns what stopped the step, if anything did. */
async function issueStep(db: Database, row: Position, ctx: BackfillContext): Promise<JiraBudgetError | undefined> {
  const { config, startedAt } = ctx;
  const project = row.projectKey;
  const catchUp = row.phase === 'catch-up';
  const at = after(config, project, row.afterIssueId);
  let scope: string;
  let answerBy = Infinity;
  if (catchUp) {
    const from = Date.parse(row.catchUpFrom!);
    const minutes = Math.max(1, Math.ceil((Date.parse(ctx.now()) - from) / 60000));
    answerBy = from + minutes * 60000;
    scope = `project = "${project}" AND updated >= "-${minutes}m"`;
  } else scope = `project = "${project}"`;
  let position = row.afterIssueId,
    pages = row.pages,
    stop: JiraBudgetError | undefined;
  try {
    let first = true;
    for await (const items of ctx.search(openOnly(scope + at.clause, at.order), ctx.requested)) {
      if (first && Date.parse(ctx.now()) > answerBy)
        throw new JiraError('Jira answered the search too late to be sure that no update was missed. Run the sync again.');
      first = false;
      const page = newest(ctx.open(items), [project]);
      await writePage(db, page, startedAt, ctx.changed);
      // The highest written: an issue dropped on arrival leaves no trace, not even its id in the position.
      for (const issue of page) {
        const n = at.of(issue);
        if (Number.isSafeInteger(n)) position = Math.max(position, n);
      }
      pages += 1;
    }
  } catch (e) {
    if (!(e instanceof JiraBudgetError)) throw e;
    stop = e;
  }
  await db
    .update(t.backfillPosition)
    .set(
      stop
        ? { afterIssueId: position, pages }
        : catchUp
          ? { phase: 'histories', afterIssueId: position, pages }
          : {
              phase: 'catch-up',
              pages,
              afterIssueId: 0,
              catchUpFrom: new Date(Date.parse(row.startedAt) - config.overlapMinutes * 60000).toISOString(),
              catchUpStartedAt: startedAt,
            },
    )
    .where(eq(t.backfillPosition.projectKey, project));
  return stop;
}

const HISTORY_TYPES = new Set<string | undefined>(['tech-deliverable', 'outcome', 'acceptance-criterion', 'pdlc-review']);

/**
 * Phase `histories`: whole batches, saved after the writer lock, in the step that moves `after_history_id`. A batch
 * starts only when its first page fits in the step; once started, one `changelogs` call may reserve again as often as
 * it needs, because Jira answers a batch only as a whole and a batch cut by a grant would be read again for ever
 * (review 12.2, S2). No writer lock is held during the call, so the lock order of 2.2 holds.
 */
async function historyStep(db: Database, row: Position, ctx: BackfillContext): Promise<JiraBudgetError | undefined> {
  const project = row.projectKey;
  const typeId = issueTypeIds(ctx.config.issueTypes);
  // The raw issues this backfill read: one that Jira no longer has would give no history and is left to reconcile.
  const rows = await db
    .select({ id: t.jiraIssue.jiraId, type: t.jiraIssue.issueType })
    .from(t.jiraIssue)
    .where(
      and(
        eq(t.jiraIssue.projectKey, project),
        isNull(t.jiraIssue.deletedAt),
        gte(t.jiraIssue.fetchedAt, row.startedAt),
        gt(t.jiraIssue.jiraId, row.afterHistoryId),
      ),
    )
    .orderBy(asc(t.jiraIssue.jiraId));
  const wanted = rows.filter((r) => HISTORY_TYPES.has(typeId(r.type))).map((r) => r.id);
  const collected = new Map<string, JiraChangelogHistory[]>();
  let done = row.afterHistoryId,
    stop: JiraBudgetError | undefined;
  try {
    for (let i = 0; i < wanted.length; i += CHANGELOG_BATCH_SIZE) {
      const batch = wanted.slice(i, i + CHANGELOG_BATCH_SIZE).map(String);
      if (!ctx.meter.fits('changelogs')) throw new JiraStepFull();
      ctx.meter.policy = 'again';
      let got: Map<string, JiraChangelogHistory[]>;
      try {
        got = await ctx.client.changelogs(batch);
      } finally {
        ctx.meter.policy = 'stop';
      }
      // A missing entry can mean hidden history. Preserve the raw history and flag any regression.
      const missing = batch.filter((id) => !got.has(id));
      if (missing.length) {
        const known = await db
          .selectDistinct({ id: t.jiraChangelog.issueId })
          .from(t.jiraChangelog)
          .where(inArray(t.jiraChangelog.issueId, missing.map(Number)));
        if (known.length) throw new JiraError('Previously available Jira history is missing. Check issue permissions and retry.');
      }
      for (const [id, list] of got) collected.set(id, (clean(list) as typeof list).map((h) => keepHistory(h, ctx.tokens, ctx.map)));
      done = wanted[Math.min(i + CHANGELOG_BATCH_SIZE, wanted.length) - 1]!;
    }
  } catch (e) {
    if (!(e instanceof JiraBudgetError)) throw e;
    stop = e;
  }
  for (const [id, list] of collected) ctx.histories.set(id, list);
  if (collected.size) {
    await takeWriterLock(db);
    await saveHistories(db, collected, [project]);
  }
  await db
    .update(t.backfillPosition)
    .set({ afterHistoryId: done, ...(stop ? {} : { phase: 'core' }) })
    .where(eq(t.backfillPosition.projectKey, project));
  return stop;
}

/**
 * Runs every project up to the core step, one project after another. A grant that is used up closes the step and
 * opens the next; a refused reservation, or Jira's own limit, ends the run with the position committed.
 */
export async function backfillToCore(ctx: BackfillContext): Promise<void> {
  const projects = [...ctx.projectKeys].sort();
  ctx.meter.policy = 'stop';
  for (const project of projects) {
    let first = true;
    for (;;) {
      const outcome = await ctx.dataDb.transaction(async (tx) => {
        const row = await position(tx, project, ctx, first);
        if (row.phase === 'core') return 'done' as const;
        const stop = row.phase === 'histories' ? await historyStep(tx, row, ctx) : await issueStep(tx, row, ctx);
        // Still the holder of every project lock? If not, nothing may commit.
        await assertProjectLocks(tx, ctx.lockPid, ctx.projectKeys);
        return stop;
      });
      first = false;
      if (outcome === 'done') break;
      if (outcome instanceof JiraStepFull) {
        if (!(await ctx.meter.nextStep())) throw new JiraBudgetError();
      } else if (outcome) throw outcome;
    }
  }
  ctx.meter.policy = 'again';
}

