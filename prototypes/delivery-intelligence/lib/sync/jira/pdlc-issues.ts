import { eq, sql } from 'drizzle-orm';
import { CORE_ROLES, PDLC_STAGES } from '@/lib/config/pdlc';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { CORE_ROLE_FIELD_NAMES } from '@/lib/jira/template';
import { text } from './normalise/context';
import type { CoreRows } from './normalise/types';
import type { JiraIssue } from './types';

/** An issue behind a review or a work product, and the lifecycle run that shows it. */
export interface PdlcIssue {
  id: number;
  runId: string;
}
export interface PdlcIssues {
  pdlcReview: PdlcIssue[];
  pdlcWorkProduct: PdlcIssue[];
}
export interface ReviewNames {
  /** Logical field key to the site's field id. */
  fieldMap: Readonly<Record<string, string>>;
  issueTypes: Readonly<Record<string, string>>;
}

const slot = (runId: string, stageId: string, roleId: string) => [runId, stageId, roleId].join('/');

/** The run, stage and role that a PDLC Review issue names. Undefined when it is no such issue, or names none. */
function reviewSlot({ fields }: JiraIssue, { fieldMap, issueTypes }: ReviewNames) {
  if (fields.issuetype.name.trim().toLowerCase() !== issueTypes['pdlc-review']?.trim().toLowerCase()) return undefined;
  const value = (key: string) => text(fields[fieldMap[key] ?? key]);
  const stage = PDLC_STAGES.find((s) => s.name === value('pdlcStage'));
  const role = CORE_ROLES.find((r) => CORE_ROLE_FIELD_NAMES[r] === value('reviewRole'));
  return fields.parent && stage && role ? slot('jira-' + fields.parent.id, stage.id, role) : undefined;
}

/** A review or work-product slot of a lifecycle run, as `sync.held_slot` names it. */
export interface Slot {
  pdlcRunId: string;
  stageId: string;
  slotKind: 'review' | 'work-product';
  /** The role id, or the work product id. */
  slot: string;
}

const productByLabel = new Map(PDLC_STAGES.flatMap((s) => s.workProducts.map((w) => [w.label, { stageId: s.id, id: w.id }] as const)));

/**
 * The slot an issue backs: a PDLC Review issue names its stage and role, a Work Product issue its type. Undefined
 * when it is no such issue, or names none. The run id is built from the parent's Jira id, so it does not change
 * when the deliverable's Deliverable ID, key or project changes.
 */
export function slotOf(issue: JiraIssue, names: ReviewNames): Slot | undefined {
  const fields = issue?.fields;
  if (!fields?.parent?.id || typeof fields.issuetype?.name !== 'string') return undefined;
  const type = fields.issuetype.name.trim().toLowerCase();
  const pdlcRunId = 'jira-' + fields.parent.id;
  if (type === names.issueTypes['pdlc-review']?.trim().toLowerCase()) {
    const value = (key: string) => text(fields[names.fieldMap[key] ?? key]);
    const stage = PDLC_STAGES.find((s) => s.name === value('pdlcStage'));
    const role = CORE_ROLES.find((r) => CORE_ROLE_FIELD_NAMES[r] === value('reviewRole'));
    return stage && role ? { pdlcRunId, stageId: stage.id, slotKind: 'review', slot: role } : undefined;
  }
  if (type === names.issueTypes['work-product']?.trim().toLowerCase()) {
    const product = productByLabel.get(text(fields[names.fieldMap.workProductType ?? 'workProductType']) ?? '');
    return product ? { pdlcRunId, stageId: product.stageId, slotKind: 'work-product', slot: product.id } : undefined;
  }
  return undefined;
}

/** Whether these rows show the review issue. Every review has a row, and only an issue moves it from `not-requested`. */
export function showsReview(rows: readonly Pick<CoreRows['pdlcReview'][number], 'runId' | 'stageId' | 'roleId' | 'state'>[], names: ReviewNames) {
  const shown = new Set(rows.filter((r) => r.state !== 'not-requested').map((r) => slot(r.runId, r.stageId, r.roleId)));
  return (issue: JiraIssue) => {
    const key = reviewSlot(issue, names);
    return key !== undefined && shown.has(key);
  };
}

/**
 * The issues behind the stored reviews and work products. Neither table holds an issue id, and their row counts
 * never change because every slot has a row. Read this before a run writes to raw or to the field map: it needs the
 * issues, and the field ids, as they were when the rows were made. A field that Jira deleted and made again has a
 * new id, and the stored issues still hold the old one.
 */
export async function storedPdlcIssues(db: Database, names: ReviewNames, site: string): Promise<PdlcIssues> {
  const previous = await db
    .select({ logicalName: t.fieldMap.logicalName, fieldId: t.fieldMap.fieldId })
    .from(t.fieldMap)
    .where(eq(t.fieldMap.site, site));
  const made = { ...names, fieldMap: { ...names.fieldMap, ...Object.fromEntries(previous.map((v) => [v.logicalName, v.fieldId])) } };
  const products = await db.execute<{ id: string; runId: string }>(sql`select i.jira_id id, p.run_id "runId"
 from core.pdlc_work_product p join core.pdlc_run r on r.id=p.run_id and r.source='jira'
 join raw.jira_issue i on i.key=p.issue_key and i.deleted_at is null`);
  // A decision is named after the changelog entry it came from, so it is known whatever the issue looks like now.
  const decided = await db.execute<{ id: string; runId: string }>(sql`select distinct c.issue_id id, d.run_id "runId"
 from core.pdlc_review_decision d join core.pdlc_run r on r.id=d.run_id and r.source='jira'
 join raw.jira_changelog c on d.id='jira-decision-'||c.history_id`);
  // Without a decision there is only the slot that the issue names.
  const reviews = await db.execute<CoreRows['pdlcReview'][number]>(sql`select v.run_id "runId", v.stage_id "stageId", v.role_id "roleId", v.state
 from core.pdlc_review v join core.pdlc_run r on r.id=v.run_id and r.source='jira' where v.state<>'not-requested'`);
  const roleField = made.fieldMap.reviewRole ?? 'reviewRole';
  const candidates = await db.execute<{ payload: JiraIssue }>(
    sql`select payload from raw.jira_issue where deleted_at is null and payload->'fields'->>${roleField} is not null`,
  );
  const isShown = showsReview(reviews.rows, made);
  const byId = new Map(decided.rows.map((r) => [Number(r.id), r.runId]));
  for (const { payload } of candidates.rows)
    if (isShown(payload) && !byId.has(Number(payload.id))) byId.set(Number(payload.id), 'jira-' + payload.fields.parent!.id);
  return {
    pdlcReview: [...byId].map(([id, runId]) => ({ id, runId })),
    pdlcWorkProduct: products.rows.map((r) => ({ id: Number(r.id), runId: r.runId })),
  };
}
