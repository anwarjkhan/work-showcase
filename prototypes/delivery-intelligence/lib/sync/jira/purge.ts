/**
 * The purge of restricted issues (packet 13, 6.3). One transaction on the data connection, committed before the main
 * data transaction starts, so that a later failure or pause cannot undo it. It runs on every run that has a
 * database: with nothing to purge it only reduces older payloads once (`reduce-v1`) and refreshes `sync.withheld_ref`.
 *
 * It reports nothing: no count, finding or message says that a restricted issue existed.
 */
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { takeWriterLock } from '../locks';
import { slotOf, type ReviewNames } from './pdlc-issues';
import { payloadHash } from './raw';
import { keepHistory, reduceIssue, scrubNotices, type Notice, type Tokens } from './restricted';
import type { JiraChangelogHistory, JiraIssue } from './types';

export interface PurgeNames extends ReviewNames {
  /** The Jira site (cloud id), for the field map the stored payloads were read with. */
  site: string;
}

const BATCH = 500;
const bigints = (values: readonly number[]) => sql`(select value::bigint from jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
const texts = (values: readonly string[]) => sql`(select value from jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
/** The best state of a slot: a slot already there cannot be made to look better, so it needs no hold. */
const BEST = { review: 'approved', 'work-product': 'complete' } as const;

/** Every `core` table with a `jira_id` column, from the database itself (test R27 checks the purge covers each). */
export async function coreTablesWithJiraId(db: Pick<Database, 'execute'>): Promise<string[]> {
  const found = await db.execute<{ table: string }>(sql`select table_name "table" from information_schema.columns
 where table_schema = 'core' and column_name = 'jira_id' order by table_name`);
  return found.rows.map((r) => r.table);
}

/**
 * Every `core` table with a `jira_id` column, in the order the purge deletes from it (children first). Test R27 reads
 * the schema and fails when a table with a `jira_id` column is missing here. `investment_request` is the portfolio
 * tool's row: the purge keeps it (as it keeps every PTS row, R28) and clears only its `jira_id`.
 */
export const PURGED_BY_JIRA_ID = [
  'acceptance_criterion',
  'evidence',
  'raid_item',
  'milestone',
  'outcome',
  'dependency',
  'work_item',
  'pm_node',
  'deliverable',
  'investment_request',
] as const;

/** The site's field map as it was when the stored payloads were read, with today's ids over it. */
async function storedFieldMap(db: Database, names: PurgeNames) {
  const previous = await db.select({ logicalName: t.fieldMap.logicalName, fieldId: t.fieldMap.fieldId }).from(t.fieldMap).where(eq(t.fieldMap.site, names.site));
  return { ...names, fieldMap: { ...Object.fromEntries(previous.map((v) => [v.logicalName, v.fieldId])), ...names.fieldMap } };
}

/** `reduceIssue` and `keepHistory` over stored rows, written back only where they changed, with a new hash. */
async function reduceRows(db: Database, tokens: Tokens, fieldIds: Readonly<Record<string, string>>, issueWhere: SQL, historyWhere: SQL) {
  for (let after = 0; ; ) {
    const page = await db.execute<{ id: string; payload: JiraIssue; hash: string }>(sql`select jira_id id, payload, payload_hash hash from raw.jira_issue
 where jira_id > ${after} and (${issueWhere}) order by jira_id limit ${BATCH}`);
    if (!page.rows.length) break;
    for (const row of page.rows) {
      const reduced = reduceIssue(row.payload, tokens, fieldIds);
      const hash = payloadHash(reduced);
      if (hash !== row.hash) await db.update(t.jiraIssue).set({ payload: reduced, payloadHash: hash }).where(eq(t.jiraIssue.jiraId, Number(row.id)));
    }
    after = Number(page.rows.at(-1)!.id);
  }
  for (let after = 0; ; ) {
    const page = await db.execute<{ id: string; items: JiraChangelogHistory['items'] }>(sql`select history_id id, items from raw.jira_changelog
 where history_id > ${after} and (${historyWhere}) order by history_id limit ${BATCH}`);
    if (!page.rows.length) break;
    for (const row of page.rows) {
      const kept = keepHistory({ id: row.id, created: '', author: { accountId: '', accountType: 'app', displayName: '' }, items: row.items }, tokens, fieldIds).items;
      if (JSON.stringify(kept) !== JSON.stringify(row.items)) await db.update(t.jiraChangelog).set({ items: kept }).where(eq(t.jiraChangelog.historyId, Number(row.id)));
    }
    after = Number(page.rows.at(-1)!.id);
  }
}

/**
 * Step 1: a slot of an open deliverable whose issue goes keeps the state it had, as its ceiling. Also called, outside
 * a purge, for the issues a reconcile marks deleted (review 13.1, S5). Call under the writer lock.
 */
export async function holdSlots(db: Database, ids: number[], names: PurgeNames, at: string): Promise<Held[]> {
  const runs = new Set(ids.map((id) => 'jira-' + id));
  const made = await storedFieldMap(db, names);
  const slots = new Map<string, { pdlcRunId: string; stageId: string; slotKind: 'review' | 'work-product'; slot: string }>();
  const add = (s: { pdlcRunId: string; stageId: string; slotKind: 'review' | 'work-product'; slot: string }) => {
    if (!runs.has(s.pdlcRunId)) slots.set([s.pdlcRunId, s.stageId, s.slotKind, s.slot].join('/'), s);
  };
  // The slot the issue names now.
  const payloads = await db.execute<{ payload: JiraIssue }>(sql`select payload from raw.jira_issue where jira_id in ${bigints(ids)}`);
  for (const { payload } of payloads.rows) {
    const slot = slotOf(payload, made);
    if (slot) add(slot);
  }
  // The slots its decisions are recorded under, and the work products core shows it in, whatever the issue names now.
  const decided = await db.execute<{ runId: string; stageId: string; roleId: string }>(sql`select distinct d.run_id "runId", d.stage_id "stageId", d.role_id "roleId"
 from core.pdlc_review_decision d join raw.jira_changelog c on d.id = 'jira-decision-' || c.history_id where c.issue_id in ${bigints(ids)}`);
  for (const d of decided.rows) add({ pdlcRunId: d.runId, stageId: d.stageId, slotKind: 'review', slot: d.roleId });
  const claimed = await db.execute<{ runId: string; stageId: string; id: string }>(sql`select p.run_id "runId", p.stage_id "stageId", p.id
 from core.pdlc_work_product p join raw.jira_issue i on i.key = p.issue_key where i.jira_id in ${bigints(ids)}`);
  for (const p of claimed.rows) add({ pdlcRunId: p.runId, stageId: p.stageId, slotKind: 'work-product', slot: p.id });

  const held: Held[] = [];
  for (const s of slots.values()) {
    const state =
      s.slotKind === 'review'
        ? await db.execute<{ state: string }>(sql`select state from core.pdlc_review where run_id = ${s.pdlcRunId} and stage_id = ${s.stageId} and role_id = ${s.slot}`)
        : await db.execute<{ state: string }>(sql`select state from core.pdlc_work_product where run_id = ${s.pdlcRunId} and stage_id = ${s.stageId} and id = ${s.slot}`);
    const ceiling = state.rows[0]?.state;
    if (ceiling === undefined || ceiling === BEST[s.slotKind]) continue;
    await db
      .insert(t.heldSlot)
      .values({ ...s, ceiling, heldAt: at })
      .onConflictDoNothing();
    // An earlier hold on the slot keeps its own ceiling.
    const [kept] = await db
      .select({ ceiling: t.heldSlot.ceiling })
      .from(t.heldSlot)
      .where(and(eq(t.heldSlot.pdlcRunId, s.pdlcRunId), eq(t.heldSlot.stageId, s.stageId), eq(t.heldSlot.slotKind, s.slotKind), eq(t.heldSlot.slot, s.slot)));
    if (kept) held.push({ ...s, ceiling: kept.ceiling });
  }
  return held;
}

type Held = { pdlcRunId: string; stageId: string; slotKind: 'review' | 'work-product'; slot: string; ceiling: string };
const REVIEW_RANK = sql`case decision when 'approved' then 2 when 'returned' then 0 else 1 end`;
const rank = (state: string) => ({ returned: 0, 'not-requested': 1, pending: 1, approved: 2, missing: 0, drafted: 1, complete: 2 })[state] ?? 0;

/**
 * Step 4b: the slots just held, lowered in core now, by the rule `normalise/held.ts` applies at the next run: no
 * reviewer and no decision row above the ceiling for a review, no owner and no link for a work product. A main run
 * that then fails or pauses leaves nothing on screen that names a person under a refusal (review 13.1, M1).
 */
async function lowerHeld(db: Database, held: Held[]) {
  for (const h of held) {
    if (h.slotKind === 'review') {
      const slot = sql`run_id = ${h.pdlcRunId} and stage_id = ${h.stageId} and role_id = ${h.slot}`;
      await db.execute(sql`delete from core.pdlc_review_decision where ${slot} and ${REVIEW_RANK} > ${rank(h.ceiling)}`);
      await db.execute(sql`update core.pdlc_review set reviewer_id = null,
 state = case when (case state when 'approved' then 2 when 'returned' then 0 else 1 end) > ${rank(h.ceiling)} then ${h.ceiling}::${sql.raw('core.review_state')} else state end where ${slot}`);
    } else {
      await db.execute(sql`update core.pdlc_work_product set owner_id = null, document_link = null,
 state = case when (case state when 'complete' then 2 when 'drafted' then 1 else 0 end) > ${rank(h.ceiling)} then ${h.ceiling}::${sql.raw('core.work_product_state')} else state end
 where run_id = ${h.pdlcRunId} and stage_id = ${h.stageId} and id = ${h.slot}`);
    }
  }
}

/** Steps 2 to 4: the purged issues' own rows go, children first, and other rows stop naming them. */
async function deleteRows(db: Database, ids: number[], tokens: Tokens) {
  const records = ids.map((id) => 'jira-' + id);
  const history = await db.execute<{ id: string }>(sql`select history_id id from raw.jira_changelog where issue_id in ${bigints(ids)}`);
  const decisions = history.rows.map((h) => 'jira-decision-' + h.id);
  const own = await db.execute<{ key: string }>(sql`select key from raw.jira_issue where jira_id in ${bigints(ids)}
 union select item->>'fromString' from raw.jira_changelog, jsonb_array_elements(items) item where issue_id in ${bigints(ids)} and item->>'field' = 'Key' and item->>'fromString' is not null`);
  const keys = [...new Set([...own.rows.map((r) => r.key), ...tokens.keys])];
  const refRows = await db.execute<{ ref: string }>(sql`select ref from core.deliverable where jira_id in ${bigints(ids)}`);
  const refs = [...new Set([...refRows.rows.map((r) => r.ref), ...tokens.refs])];
  const R = texts(records),
    K = texts(keys),
    I = bigints(ids);
  const x = (q: SQL) => db.execute(q);

  // Lifecycle rows of a purged deliverable, and the decisions of a purged review issue.
  await x(sql`delete from core.pdlc_review_decision where run_id in ${R} or id in ${texts(decisions)}`);
  // Evidence that goes: a purged issue, or evidence under a purged deliverable.
  const goneEvidence = sql`(select id from core.evidence where jira_id in ${I} or deliverable_id in ${R})`;
  for (const table of ['pdlc_review', 'pdlc_work_product', 'pdlc_move'])
    await x(sql`delete from core.${sql.identifier(table)} where run_id in ${R}`);
  await x(sql`delete from core.pdlc_stage_evidence where run_id in ${R} or evidence_id in ${goneEvidence}`);
  await x(sql`delete from core.pdlc_stage_state where run_id in ${R}`);
  await x(sql`delete from core.pdlc_run where id in ${R}`);
  await x(sql`delete from sync.held_slot where pdlc_run_id in ${R}`);
  for (const table of ['deliverable_core_seat', 'deliverable_hub']) await x(sql`delete from core.${sql.identifier(table)} where deliverable_id in ${R}`);
  await x(sql`delete from core.deliverable_epic where deliverable_id in ${R} or epic_key in ${K}`);
  const goneOutcomes = sql`(select id from core.outcome where jira_id in ${I} or deliverable_id in ${R})`;
  const goneMilestones = sql`(select id from core.milestone where jira_id in ${I} or deliverable_id in ${R})`;
  await x(sql`delete from core.acceptance_criterion where jira_id in ${I} or outcome_id in ${goneOutcomes}`);
  await x(sql`delete from core.milestone_outcome where milestone_id in ${goneMilestones} or outcome_id in ${goneOutcomes}`);
  await x(sql`delete from core.milestone_work_item where milestone_id in ${goneMilestones} or work_item_key in ${K}`);
  for (const table of ['evidence', 'raid_item', 'milestone', 'outcome'])
    await x(sql`delete from core.${sql.identifier(table)} where jira_id in ${I} or deliverable_id in ${R}`);
  await x(sql`delete from core.dependency where jira_id in ${I} or from_deliverable_id in ${R} or to_deliverable_id in ${R}`);
  await x(sql`delete from core.work_item where jira_id in ${I}`);
  const goneNodes = sql`(select id from core.pm_node where jira_id in ${I})`;
  await x(sql`update core.pm_node set parent_id = null where parent_id in ${goneNodes}`);
  await x(sql`update core.deliverable set pm_node_id = null where pm_node_id in ${goneNodes}`);
  await x(sql`delete from core.pm_node where jira_id in ${I}`);
  await x(sql`delete from core.deliverable where jira_id in ${I}`);
  await x(sql`update core.investment_request set jira_id = null where jira_id in ${I}`);
  await x(sql`delete from raw.jira_changelog where issue_id in ${I}`);
  await x(sql`delete from raw.jira_issue_link where inward_issue_id in ${I} or outward_issue_id in ${I}`);
  await x(sql`delete from raw.jira_issue where jira_id in ${I}`);

  // Step 4: other rows that mention them.
  for (const column of ['parent_key', 'epic_key', 'outcome_id']) await x(sql`update core.work_item set ${sql.identifier(column)} = null where ${sql.identifier(column)} in ${K}`);
  await x(sql`update core.work_item set deliverable_id = null where deliverable_id in ${texts(refs)}`);
  await x(sql`update core.evidence set work_item_key = null where work_item_key in ${K}`);
  await x(sql`update core.evidence set outcome_id = null where outcome_id in ${K} or outcome_id in ${R}`);
  for (const column of ['raid_key', 'work_item_key']) await x(sql`update core.dependency set ${sql.identifier(column)} = null where ${sql.identifier(column)} in ${K}`);
  await x(sql`update core.pdlc_work_product set issue_key = null, owner_id = null, document_link = null, state = 'missing' where issue_key in ${K}`);
  return keys;
}

/** Step 6: past runs' findings and errors without the restricted issues. A running run is left to finish. */
async function scrubRuns(db: Database, tokens: Tokens) {
  const runs = await db.execute<{ id: string; findings: Notice[]; errors: Notice[] }>(sql`select id, findings, errors from sync.sync_run where status <> 'running'`);
  for (const run of runs.rows) {
    const findings = scrubNotices(run.findings, tokens);
    const errors = scrubNotices(run.errors, tokens);
    if (JSON.stringify(findings) !== JSON.stringify(run.findings) || JSON.stringify(errors) !== JSON.stringify(run.errors))
      await db.update(t.syncRun).set({ findings, errors }).where(eq(t.syncRun.id, run.id));
  }
}

/** Step 8: the hashes of the restricted Deliverable IDs and issue keys, never their text. */
async function refreshWithheld(db: Database, tokens: Tokens, at: string) {
  const wanted = [...[...tokens.refs].map((r) => 'ref:' + r), ...[...tokens.keys].map((k) => 'key:' + k)];
  const hashes = sql`(select encode(sha256(convert_to(value, 'UTF8')), 'hex') from jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb))`;
  await db.execute(sql`delete from sync.withheld_ref where ref_hash not in ${hashes}`);
  await db.execute(sql`insert into sync.withheld_ref (ref_hash, since) select h, ${at}::timestamptz from ${hashes} as v(h) on conflict (ref_hash) do nothing`);
}

/**
 * Purges `ids` (stored issues that are restricted, or, with `purgeDeleted`, gone at reconcile) and keeps `tokens`
 * out of every row. Call inside a transaction on the data connection; the caller checks its project locks before
 * the commit. `withheld: false` leaves `sync.withheld_ref` as it is (a purge of deleted issues inside the main data
 * transaction, whose ids are not restricted).
 */
export async function purgeRestricted(db: Database, ids: number[], tokens: Tokens, names: PurgeNames, at: string, { withheld = true } = {}) {
  await takeWriterLock(db);
  const fieldIds = names.fieldMap;
  // Step 0, once: reduce what was stored before 13.1.
  const [marker] = await db.select().from(t.scrubMarker).where(eq(t.scrubMarker.name, 'reduce-v1'));
  if (!marker) {
    await reduceRows(db, tokens, fieldIds, sql`true`, sql`true`);
    await db.insert(t.scrubMarker).values({ name: 'reduce-v1', appliedAt: at });
  }
  // Only what is stored is purged, read after the writer lock.
  const stored = ids.length ? await db.execute<{ id: string }>(sql`select jira_id id from raw.jira_issue where jira_id in ${bigints([...new Set(ids)])}`) : { rows: [] as { id: string }[] };
  const purged = stored.rows.map((r) => Number(r.id)).sort((a, b) => a - b);
  if (purged.length) {
    const held = await holdSlots(db, purged, names, at);
    const keys = await deleteRows(db, purged, tokens);
    await lowerHeld(db, held);
    // Step 5: other issues' payloads and history that mention an issue purged in this run, found by its id or key.
    const words = [...purged.map((id) => `%"${id}"%`), ...keys.map((k) => `%${k.replace(/[\\%_]/g, (c) => '\\' + c)}%`)];
    for (let i = 0; i < words.length; i += BATCH) {
      const like = sql`${JSON.stringify(words.slice(i, i + BATCH))}::jsonb`;
      await reduceRows(
        db,
        tokens,
        fieldIds,
        sql`payload::text like any (select jsonb_array_elements_text(${like}))`,
        sql`items::text like any (select jsonb_array_elements_text(${like}))`,
      );
    }
    await scrubRuns(db, tokens);
  }
  if (withheld) await refreshWithheld(db, tokens, at);
}
