import { eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import * as t from './schema';
import type { NormaliserInput, NormaliserOutput, KeyChange } from '../sync/jira/normalise/types';
import type { Database } from './client';

/** Reapply PTS-owned columns after importing a snapshot or inserting Jira targets.
 * Late targets can arrive after the CSV. Retain the link and status history even
 * when no target matches yet. Call inside the writer's transaction.
 */
export async function applyPortfolioAssignments(db: Pick<Database, 'execute'>) {
  await db.execute(sql`
  with targets as (
    select d.id, d.ref as target_ref, 'deliverable' as target_type
    from core.deliverable d where d.deleted_at is null and d.source = 'jira'
  ), latest as (
    select distinct on (target_ref) * from core.reported_status
    where target_type = 'deliverable' order by target_ref,period_end desc
  )
  update core.deliverable d set investment_request_id=l.ir_id,
    reported_rag=coalesce(s.rag,d.reported_rag),
    reported_at=coalesce((s.reported_at at time zone 'UTC')::date,d.reported_at),
    reported_commentary=case when s.target_ref is null then d.reported_commentary else coalesce(s.commentary,'') end,
    reported_forecast_end=case when s.target_ref is null then d.reported_forecast_end else s.forecast_end end
  from targets t left join core.investment_request_link l on l.target_ref=t.target_ref and l.target_type=t.target_type and l.deleted_at is null
  left join latest s on s.target_ref=t.target_ref
  where d.id=t.id and (l.ir_id is not null or d.investment_request_id is not null or s.target_ref is not null)
 `);
  await db.execute(sql`
  with targets as (
    select n.id,n.ref as target_ref,'node' as target_type from core.pm_node n
      where n.deleted_at is null and n.source in ('jira','portfolio-csv')
    union all
    select n.id,w.key,'initiative' from core.pm_node n join core.work_item w on w.jira_id=n.jira_id
      where n.deleted_at is null and n.source='jira' and w.deleted_at is null and w.type='initiative'
  ), assignments as (
    select distinct on (t.id) t.id,l.ir_id from targets t join core.investment_request_link l using(target_type,target_ref)
    where l.deleted_at is null order by t.id,t.target_type
  ), latest as (
    select distinct on (t.id) t.id,s.rag,s.reported_at from targets t join core.reported_status s using(target_type,target_ref)
    order by t.id,s.period_end desc,s.reported_at desc,t.target_type
  )
  update core.pm_node n set investment_request_id=a.ir_id,reported_rag=coalesce(s.rag,n.reported_rag),
    reported_at=coalesce((s.reported_at at time zone 'UTC')::date,n.reported_at)
  from (select distinct id from targets) t left join assignments a using(id) left join latest s using(id)
  where n.id=t.id and (a.ir_id is not null or n.investment_request_id is not null or s.rag is not null)
 `);
}

type WriterOptions = {
  runId: string;
  mode: NormaliserInput['mode'];
  now: string;
  projectKeys: string[];
};

/** Work item keys also appear on records outside the projects being refreshed. */
async function rename(db: Database, { from, to, jiraId }: KeyChange) {
  await db.execute(sql`update core.work_item set key=${to} where source='jira' and jira_id=${jiraId} and key=${from}`);
  for (const [table, column] of [
    ['work_item', 'parent_key'],
    ['work_item', 'epic_key'],
    ['work_item', 'outcome_id'],
    ['evidence', 'work_item_key'],
    ['dependency', 'work_item_key'],
    ['dependency', 'raid_key'],
  ] as const) {
    const field = sql.identifier(column);
    await db.execute(sql`update core.${sql.identifier(table)} set ${field}=${to} where source='jira' and ${field}=${from}`);
  }
  await db.execute(sql`update core.deliverable_epic e set epic_key=${to} from core.deliverable d
 where e.deliverable_id=d.id and d.source='jira' and e.epic_key=${from}`);
  await db.execute(sql`update core.milestone_work_item w set work_item_key=${to} from core.milestone m
 where w.milestone_id=m.id and m.source='jira' and w.work_item_key=${from}`);
}

/** Release live refs (including swaps) and remove stale child rows. Only rows
 * emitted again below become live. The intermediate state is never committed. */
async function retireScope(db: Database, { projectKeys, now }: WriterOptions) {
  const ids = db.select({ id: t.jiraIssue.jiraId }).from(t.jiraIssue).where(inArray(t.jiraIssue.projectKey, projectKeys));
  for (const table of [
    t.deliverable,
    t.pmNode,
    t.workItem,
    t.outcome,
    t.acceptanceCriterion,
    t.evidence,
    t.milestone,
    t.raidItem,
    t.dependency,
  ]) {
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
    for (const change of output.keyChanges) await rename(tx, change);
    if (options.mode === 'reconcile' && !output.inScopeJiraIds?.length) throw Error('Cannot write an empty reconcile scope.');
    await retireScope(tx, options);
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
