import { and, eq, getTableColumns, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import * as t from './schema';
import type { NormaliserInput, NormaliserOutput, KeyChange } from '../sync/jira/normalise/types';
import { showsReview, type PdlcIssues, type ReviewNames } from '../sync/jira/pdlc-issues';
import { classify, type Item, type StoredRecord } from '../sync/jira/retirements';
import type { JiraIssue } from '../sync/jira/types';
import type { Database } from './client';

/** Reapply PTS-owned columns after importing a snapshot or inserting Jira targets.
 * Late targets can arrive after the CSV. Retain the link and status history even
 * when no target matches yet. Call inside the writer's transaction.
 *
 * A status comes only from the stored history of the record's present ref. Without one, the RAG and
 * its date are cleared: nothing but the PTS writes them. Commentary and forecast are also Jira fields, and
 * the Jira writer has already put Jira's values there (it skips them only when the ref has history),
 * so they stay.
 */
/**
 * A PTS row whose target is a restricted deliverable's Deliverable ID (`'ref:' || ref`) or a restricted issue's key
 * (`'key:' || key`): kept in the PTS tables, and never applied, so no screen, slide or engine rule sees it (packet 13,
 * 6.3 step 8). `sync.withheld_ref` holds only hashes.
 */
export const withheld = (text: SQL) =>
  sql`exists (select 1 from sync.withheld_ref withheld_row where withheld_row.ref_hash = encode(sha256(convert_to(${text}, 'UTF8')), 'hex'))`;

export async function applyPortfolioAssignments(db: Pick<Database, 'execute'>) {
  await db.execute(sql`
  with targets as (
    select d.id, d.ref as target_ref, 'deliverable' as target_type
    from core.deliverable d where d.deleted_at is null and d.source = 'jira'
      and not ${withheld(sql`'ref:' || d.ref`)}
  ), latest as (
    select distinct on (target_ref) * from core.reported_status
    where target_type = 'deliverable' and not ${withheld(sql`'ref:' || target_ref`)} order by target_ref,period_end desc
  )
  update core.deliverable d set investment_request_id=l.ir_id,
    reported_rag=s.rag,
    reported_at=(s.reported_at at time zone 'UTC')::date,
    reported_commentary=case when s.target_ref is null then d.reported_commentary else coalesce(s.commentary,'') end,
    reported_forecast_end=case when s.target_ref is null then d.reported_forecast_end else s.forecast_end end
  from targets t left join core.investment_request_link l on l.target_ref=t.target_ref and l.target_type=t.target_type and l.deleted_at is null
  left join latest s on s.target_ref=t.target_ref
  where d.id=t.id and (l.ir_id is not null or d.investment_request_id is not null or s.target_ref is not null or d.reported_rag is not null or d.reported_at is not null)
 `);
  await db.execute(sql`
  with targets as (
    select n.id,n.ref as target_ref,'node' as target_type from core.pm_node n
      where n.deleted_at is null and n.source in ('jira','portfolio-csv') and not ${withheld(sql`'key:' || n.ref`)}
    union all
    select n.id,w.key,'initiative' from core.pm_node n join core.work_item w on w.jira_id=n.jira_id
      where n.deleted_at is null and n.source='jira' and w.deleted_at is null and w.type='initiative' and not ${withheld(sql`'key:' || w.key`)}
  ), assignments as (
    select distinct on (t.id) t.id,l.ir_id from targets t join core.investment_request_link l using(target_type,target_ref)
    where l.deleted_at is null order by t.id,t.target_type
  ), latest as (
    select distinct on (t.id) t.id,s.rag,s.reported_at from targets t join core.reported_status s using(target_type,target_ref)
    order by t.id,s.period_end desc,s.reported_at desc,t.target_type
  )
  update core.pm_node n set investment_request_id=a.ir_id,reported_rag=s.rag,
    reported_at=(s.reported_at at time zone 'UTC')::date
  from (select distinct id from targets) t left join assignments a using(id) left join latest s using(id)
  where n.id=t.id and (a.ir_id is not null or n.investment_request_id is not null or s.rag is not null or n.reported_rag is not null or n.reported_at is not null)
 `);
}

type WriterOptions = {
  runId: string;
  mode: NormaliserInput['mode'];
  now: string;
  projectKeys: string[];
};

/** Work item keys also appear on records outside the projects being refreshed. All changes apply at once,
 * because two issues can swap keys. */
async function rename(db: Database, changes: KeyChange[]) {
  if (!changes.length) return;
  const map = sql`json_to_recordset(${JSON.stringify(changes)}::json) as m("from" text, "to" text)`;
  for (const [table, column] of [
    ['work_item', 'parent_key'],
    ['work_item', 'epic_key'],
    ['work_item', 'outcome_id'],
    ['evidence', 'work_item_key'],
    ['dependency', 'work_item_key'],
    ['dependency', 'raid_key'],
  ] as const) {
    const field = sql.identifier(column);
    await db.execute(sql`update core.${sql.identifier(table)} x set ${field}=m."to" from ${map} where x.source='jira' and x.${field}=m."from"`);
  }
  await db.execute(sql`update core.milestone_work_item w set work_item_key=m."to" from core.milestone s, ${map}
 where w.milestone_id=s.id and s.source='jira' and w.work_item_key=m."from"`);
  await db.execute(sql`update core.pdlc_work_product p set issue_key=m."to" from core.pdlc_run r, ${map}
 where p.run_id=r.id and r.source='jira' and p.issue_key=m."from"`);
  // An Epic key is unique here, so free the old and the new keys before writing the new ones.
  const jiraEpics = sql`e.deliverable_id in (select id from core.deliverable where source='jira')`;
  await db.execute(sql`update core.deliverable_epic e set epic_key='#'||e.epic_key from ${map} where ${jiraEpics} and e.epic_key=m."from"`);
  await db.execute(sql`delete from core.deliverable_epic e using ${map} where ${jiraEpics} and e.epic_key=m."to"`);
  await db.execute(sql`update core.deliverable_epic e set epic_key=m."to" from ${map} where ${jiraEpics} and e.epic_key='#'||m."from"`);
}

/** Keys and outcome refs are unique over deleted rows too. Where a key now belongs to another issue, the old
 * holder gives it up. If that holder is still live, it gets its own new key when its row is written below. */
async function releaseKeys(db: Database, rows: NormaliserOutput['rows']) {
  for (const [table, column, owners] of [
    ['work_item', 'key', rows.workItem.map((r) => ({ id: r.jiraId, key: r.key }))],
    ['raid_item', 'key', rows.raidItem.map((r) => ({ id: r.jiraId, key: r.key }))],
    ['outcome', 'ref', rows.outcome.map((r) => ({ id: r.jiraId, key: r.ref }))],
  ] as const) {
    const field = sql.identifier(column);
    await db.execute(sql`update core.${sql.identifier(table)} x set ${field}=x.${field}||'#'||x.jira_id
 from json_to_recordset(${JSON.stringify(owners)}::json) as o(id bigint, key text)
 where x.source='jira' and x.${field}=o.key and x.jira_id<>o.id`);
  }
}

/** The tables whose rows each stand for one issue, by their name in the normaliser's output. */
const issueTables = {
  deliverable: t.deliverable,
  pmNode: t.pmNode,
  workItem: t.workItem,
  outcome: t.outcome,
  acceptanceCriterion: t.acceptanceCriterion,
  evidence: t.evidence,
  milestone: t.milestone,
  raidItem: t.raidItem,
  dependency: t.dependency,
} as const;
/** The records a row cannot exist without. */
const parentIds: Partial<Record<keyof typeof issueTables, SQL<string[]>>> = {
  outcome: sql`array[deliverable_id]`,
  acceptanceCriterion: sql`array[outcome_id]`,
  evidence: sql`array[deliverable_id]`,
  milestone: sql`array[deliverable_id]`,
  raidItem: sql`array[deliverable_id]`,
  dependency: sql`array[from_deliverable_id, to_deliverable_id]`,
};

interface RetirementScope extends ReviewNames {
  projectKeys: string[];
  /** The issues behind the stored reviews and work products, read before this run wrote to raw. */
  stored: PdlcIssues;
  /** The issues that this run marked deleted in raw. Records of earlier deletions are not in this list. */
  deletedNow?: number[];
}

/** The issues that raw holds as deleted in Jira, by the id of the record they would be. */
async function deletedIssues(db: Database): Promise<Map<string, Item>> {
  const deleted = await db.select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key }).from(t.jiraIssue).where(isNotNull(t.jiraIssue.deletedAt));
  return new Map(deleted.map((v) => ['jira-' + v.id, v]));
}

/**
 * The live Jira records that a run of these projects replaces, each with its issue as raw holds it now. A record is
 * an issue that the app shows, never a row: the normaliser fills every review and work product slot anyway.
 */
async function storedRecords(db: Database, projectKeys: string[], stored: PdlcIssues): Promise<StoredRecord[]> {
  const records: StoredRecord[] = [];
  for (const [name, entry] of Object.entries(issueTables)) {
    const table = entry as typeof t.deliverable;
    const rows = await db
      .select({
        id: t.jiraIssue.jiraId,
        key: t.jiraIssue.key,
        deletedAt: t.jiraIssue.deletedAt,
        parents: parentIds[name as keyof typeof issueTables] ?? sql<string[]>`array[]::text[]`,
        ...(name === 'deliverable' ? { ref: table.ref } : {}),
      })
      .from(table)
      .innerJoin(t.jiraIssue, eq(t.jiraIssue.jiraId, table.jiraId))
      .where(and(eq(table.source, 'jira'), isNull(table.deletedAt), inArray(t.jiraIssue.projectKey, projectKeys)))
      .orderBy(t.jiraIssue.jiraId);
    records.push(...rows.map((row) => ({ table: name, ...row })));
  }
  // The writer replaces these two by the project of the deliverable, not by that of their own issue.
  const runs = await db
    .select({ id: t.pdlcRun.id })
    .from(t.pdlcRun)
    .innerJoin(t.deliverable, eq(t.deliverable.id, t.pdlcRun.deliverableId))
    .innerJoin(t.jiraIssue, eq(t.jiraIssue.jiraId, t.deliverable.jiraId))
    .where(and(eq(t.pdlcRun.source, 'jira'), isNull(t.pdlcRun.deletedAt), inArray(t.jiraIssue.projectKey, projectKeys)));
  const inScope = new Set(runs.map((run) => run.id));
  for (const name of ['pdlcReview', 'pdlcWorkProduct'] as const) {
    const runOf = new Map(stored[name].filter((v) => inScope.has(v.runId)).map((v) => [v.id, v.runId]));
    const issues = await db
      .select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key, deletedAt: t.jiraIssue.deletedAt, project: t.jiraIssue.projectKey, payload: t.jiraIssue.payload })
      .from(t.jiraIssue)
      .where(sql`jira_id in (select value::bigint from json_array_elements_text(${JSON.stringify([...runOf.keys()])}::json))`)
      .orderBy(t.jiraIssue.jiraId);
    records.push(...issues.map((issue) => ({ table: name, ...issue, parents: [runOf.get(issue.id)!] })));
  }
  return records;
}

/**
 * The records this output leaves out although raw still holds their issue as live, by table, and the records that
 * leave only with a deliverable or outcome. Records whose issue was deleted in Jira are neither: the reconcile
 * guard deals with them, and names what goes with them.
 */
export async function plannedRetirements(db: Database, output: NormaliserOutput, { projectKeys, stored, deletedNow = [], ...names }: RetirementScope) {
  const records = await storedRecords(db, projectKeys, stored);
  const kept = new Map(Object.keys(issueTables).map((name) => [name, new Set(output.rows[name as keyof typeof issueTables].map((row) => row.jiraId))]));
  const isShown = showsReview(output.rows.pdlcReview, names);
  const productKeys = new Set(output.rows.pdlcWorkProduct.map((row) => row.issueKey));
  return classify(records, await deletedIssues(db), (r) => {
    if (r.table === 'pdlcReview') return projectKeys.includes(r.project!) && isShown(r.payload as JiraIssue);
    if (r.table === 'pdlcWorkProduct') return productKeys.has(r.key);
    return kept.get(r.table)!.has(r.id);
  }, new Set(deletedNow));
}

/** Release live refs (including swaps) and remove stale child rows. Only rows
 * emitted again below become live. The intermediate state is never committed. */
async function retireScope(db: Database, { projectKeys, now }: WriterOptions) {
  const ids = db.select({ id: t.jiraIssue.jiraId }).from(t.jiraIssue).where(inArray(t.jiraIssue.projectKey, projectKeys));
  for (const table of Object.values(issueTables)) {
    await db.execute(sql`update ${table} set deleted_at=${now}
 where source='jira' and deleted_at is null and jira_id in (${ids})`);
  }
  const deliverables = db
    .select({ id: t.deliverable.id })
    .from(t.deliverable)
    .where(sql`source='jira' and jira_id in (${ids})`);
  const milestones = db
    .select({ id: t.milestone.id })
    .from(t.milestone)
    .where(sql`source='jira' and jira_id in (${ids})`);
  const runs = db
    .select({ id: t.pdlcRun.id })
    .from(t.pdlcRun)
    .where(sql`source='jira' and deliverable_id in (${deliverables})`);
  await db
    .update(t.pdlcRun)
    .set({ deletedAt: now })
    .where(sql`deleted_at is null and id in (${runs})`);
  for (const table of [t.pdlcReviewDecision, t.pdlcReview, t.pdlcMove, t.pdlcWorkProduct, t.pdlcStageEvidence, t.pdlcStageState])
    await db.delete(table).where(inArray(table.runId, runs));
  for (const table of [t.deliverableEpic, t.deliverableHub, t.deliverableCoreSeat])
    await db.delete(table).where(inArray(table.deliverableId, deliverables));
  for (const table of [t.milestoneOutcome, t.milestoneWorkItem]) await db.delete(table).where(inArray(table.milestoneId, milestones));
}

/** Clear first so two accounts exchanging or sharing an address cannot violate the unique index. */
async function assignEmails(db: Database) {
  await db.execute(sql`update core.person set email=null where source='jira' and account_id is not null and email is not null`);
  const shared = await db.execute(sql`with accounts as (
 select account_id,lower(trim(email)) email from raw.jira_user where nullif(trim(email),'') is not null
 union select account_id,email from core.person where source<>'jira' and email is not null
 ), addresses as (select email,count(*) n from accounts group by email),
 assigned as (
 update core.person p set email=a.email from accounts a join addresses using(email)
 where n=1 and p.source='jira' and p.account_id=a.account_id returning p.id
 ) select n from addresses where n>1`);
  return shared.rows.map(() => ({
    code: 'email-shared',
    message: 'Multiple accounts share an email address. It was withheld from Jira people.',
  }));
}

/** The caller holds the sync lock and has already checked the reconcile list.
 * The raw project index includes tombstones. Every active issue in scope was normalised. */
export async function upsertJiraRows(db: Database, output: NormaliserOutput, options: WriterOptions) {
  const { rows } = output;
  const { now } = options;
  return db.transaction(async (tx) => {
    await rename(tx, output.keyChanges);
    if (options.mode === 'reconcile' && !output.inScopeJiraIds?.length) throw Error('Cannot write an empty reconcile scope.');
    await retireScope(tx, options);
    await releaseKeys(tx, rows);
    // An epic can move from a deliverable outside this refresh to one inside it.
    const epicKeys = rows.deliverableEpic.map((e) => e.epicKey);
    for (let i = 0; i < epicKeys.length; i += 500) {
      await tx.delete(t.deliverableEpic).where(sql`${inArray(t.deliverableEpic.epicKey, epicKeys.slice(i, i + 500))}
        and deliverable_id in (select id from core.deliverable where source='jira')`);
    }

    // Never use every column in the schema for ON CONFLICT. Only the properties
    // supplied by the normaliser are owned here. Limit parameters per statement.
    async function entities<T extends PgTable>(table: T, values: T['$inferInsert'][], key: 'jiraId' | 'id' = 'jiraId') {
      if (!values.length) return;
      const columns = getTableColumns(table as PgTable);
      const owned = new Set([...values.flatMap((row) => Object.keys(row)), 'syncedAt', 'deletedAt']);
      for (const field of ['id', 'jiraId', 'source', 'investmentRequestId', 'reportedRag', 'reportedAt']) owned.delete(field);
      const set = Object.fromEntries([...owned].map((name) => [name, sql`excluded.${sql.identifier(columns[name]!.name)}`]));
      if (table === (t.deliverable as PgTable)) {
        for (const name of ['reportedCommentary', 'reportedForecastEnd']) {
          const column = sql.identifier(columns[name]!.name);
          set[name] = sql`case when exists (select 1 from core.reported_status where target_type='deliverable' and target_ref=excluded.ref)
             then deliverable.${column} else excluded.${column} end`;
        }
      }
      for (let i = 0; i < values.length; i += 500) {
        const batch = values.slice(i, i + 500).map((row) => ({ ...row, syncedAt: now, deletedAt: null }));
        await tx
          .insert(table as PgTable)
          .values(batch)
          .onConflictDoUpdate({ target: columns[key]!, set, setWhere: eq(columns.source!, 'jira') });
      }
    }
    await entities(t.person, rows.person, 'id');
    const findings = await assignEmails(tx);
    await entities(t.sprint, rows.sprint, 'id');
    // Self-references may cross batch boundaries.
    await entities(
      t.pmNode,
      rows.pmNode.map((n) => ({ ...n, parentId: null })),
    );
    await entities(t.pmNode, rows.pmNode);
    await entities(t.deliverable, rows.deliverable);
    await entities(t.outcome, rows.outcome);
    await entities(t.acceptanceCriterion, rows.acceptanceCriterion);
    await entities(t.workItem, rows.workItem);
    await entities(t.evidence, rows.evidence);
    await entities(t.raidItem, rows.raidItem);
    await entities(t.dependency, rows.dependency);
    await entities(t.milestone, rows.milestone);
    await entities(t.pdlcRun, rows.pdlcRun, 'id');
    for (const key of [
      'deliverableEpic',
      'deliverableHub',
      'deliverableCoreSeat',
      'milestoneOutcome',
      'milestoneWorkItem',
      'pdlcStageState',
      'pdlcStageEvidence',
      'pdlcWorkProduct',
      'pdlcReview',
      'pdlcReviewDecision',
      'pdlcMove',
    ] as const) {
      const values = rows[key];
      for (let i = 0; i < values.length; i += 500) await tx.insert(t[key] as PgTable).values(values.slice(i, i + 500));
    }
    await applyPortfolioAssignments(tx);
    return findings;
  });
}
