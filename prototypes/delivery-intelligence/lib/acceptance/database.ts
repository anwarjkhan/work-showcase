/**
 * What the database holds, read in one `repeatable read, read only` transaction on a connection of its own (packet 15,
 * rule 1). Dates are read as text and times as UTC instants, so nothing depends on the client's time zone. Each row
 * of a compared record holds its fields under the rule's field name.
 */
import type { PoolClient } from 'pg';
import { CORE_ROLES } from '@/lib/config/pdlc';
import type { Value } from './types';

export type Row = Record<string, Value>;
const iso = (column: string) => `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export interface Stored {
  deliverables: Map<string, Row>;
  outcomes: Map<string, Row>;
  workItems: Map<string, Row>;
  evidence: Map<string, Row>;
  raid: Map<string, Row>;
  milestones: Map<string, Row>;
  /** By issue key. */
  workProducts: Map<string, Row>;
  ptsRequests: Map<string, Row>;
  /** By `type|ref|period end`. */
  reportedStatus: Map<string, Row>;
  /** `ir|type|target` of live PTS links. */
  links: string[];
  nodes: string[];
  /** Live rows with a Jira id, by table. */
  sets: {
    pmNode: Array<{ id: string; level: string }>;
    workItem: Array<{ id: string; type: string; status: string }>;
    deliverable: string[];
    pdlcRun: string[];
    raidItem: string[];
    outcome: string[];
    acceptanceCriterion: string[];
    dependency: string[];
    milestone: string[];
    evidence: string[];
    /** `run|stage|role` of review slots that are not `not-requested`. */
    reviews: string[];
  };
  raw: Map<string, { key: string; project: string; type: string; status: string | null; fetchedAt: string }>;
  runs: Array<{ id: string; startedAt: string; projectKeys: string[]; errors: Array<{ issueKey?: string; code?: string; field?: string }> }>;
  lastExtractId: string | null;
  rejected: Array<{ file: string; row: Record<string, string | null> }>;
  /**
   * The status rows of every extract the importer loaded before the one checked, oldest load first, as the raw rows it
   * kept (`raw.portfolio_import`, rejected rows aside): the history the app keeps a status from when a later extract
   * leaves it out (review 15.1 S2).
   */
  statusHistory: Array<{ extractId: string; row: Record<string, string | null> }>;
  fieldMap: Array<{ logicalName: string; fieldId: string }>;
  heldSlots: Array<{ runId: string; stageId: string; kind: string; slot: string }>;
  withheld: Set<string>;
  directory: {
    people: Array<{ id: string; accountId: string | null; email: string | null }>;
    agents: Array<{ id: string; handle: string; accountId: string | null }>;
    pods: Array<{ id: string; option: string | null }>;
  };
}

const byId = (rows: Row[], key = 'id') => new Map(rows.map((r) => [String(r[key]), r]));

/** Reads everything the check compares. The caller has begun the read-only transaction on `c`. */
export async function readStored(c: PoolClient, cloudId: string): Promise<Stored> {
  const q = async <T = Row>(text: string, values: unknown[] = []) => (await c.query(text, values)).rows as T[];
  const deliverables = await q(
    `select d.jira_id::text as id, d.ref, d.title, d.pm_node_id as "parentNode", d.risk_tier::text as "riskTier", d.pod_id as pod,
      d.pdlc_stage::text as stage, d.planned_start::text as "plannedStart", d.planned_end::text as "plannedEnd",
      d.governance_mode::text as "governanceMode", d.owner_id as owner, ir.ref as request, d.reported_rag::text as "reportedRag",
      d.reported_at::text as "reportedOn", d.reported_commentary as "reportedCommentary", d.reported_forecast_end::text as "forecastEnd",
      coalesce((select array_agg(s.role_id::text || '=' || s.person_id order by array_position($1::text[], s.role_id::text))
        from core.deliverable_core_seat s where s.deliverable_id = d.id), '{}') as "coreFourSeats"
     from core.deliverable d left join core.investment_request ir on ir.id = d.investment_request_id
     where d.deleted_at is null and d.jira_id is not null`,
    [CORE_ROLES],
  );
  const outcomes = await q(`select jira_id::text as id, ref, title, deliverable_id as deliverable, weight, due_date::text as "dueDate",
    acceptance_owner_id as "acceptanceOwner" from core.outcome where deleted_at is null and jira_id is not null`);
  const workItems = await q(`select jira_id::text as id, key, type::text as type, summary, status, deliverable_id as deliverable, parent_key as parent,
    assignee_type::text || ':' || coalesce(assignee_id, 'none') as assignee, pod_id as pod, points, due::text as "dueDate", labels
    from core.work_item where deleted_at is null and jira_id is not null`);
  const evidence = await q(`select jira_id::text as id, kind::text as kind, deliverable_id as deliverable, outcome_id as outcome, work_item_key as "workItem",
    result::text as result, ${iso('observed_at')} as "observedAt" from core.evidence where deleted_at is null and jira_id is not null`);
  const raid = await q(`select jira_id::text as id, kind::text as kind, title, deliverable_id as deliverable, owner_id as owner, severity::text as severity,
    status::text as status, mitigation_due::text as "mitigationDue" from core.raid_item where deleted_at is null and jira_id is not null`);
  const milestones = await q(`select jira_id::text as id, title, deliverable_id as deliverable, date::text as date, status::text as status
    from core.milestone where deleted_at is null and jira_id is not null`);
  const workProducts = await q(`select p.issue_key as key, p.run_id || '/' || p.id as slot, p.stage_id::text as stage, p.state::text as state,
    p.owner_id as owner, p.document_link as "documentLink", p.run_id as "runId", p.id as "productId"
    from core.pdlc_work_product p join core.pdlc_run r on r.id = p.run_id where r.deleted_at is null and r.source = 'jira' and p.issue_key is not null`);
  const ptsRequests = await q(`select ref, title, owner_id as owner, activity_risk::text as "activityRisk", status::text as status, approved_on::text as "approvedOn"
    from core.investment_request where deleted_at is null and source = 'portfolio-csv'`);
  const statuses = await q(`select target_type || '|' || target_ref || '|' || period_end::text as id, target_type as "targetType", target_ref as "targetRef",
    period_end::text as period, rag::text as rag, commentary, forecast_end::text as "forecastEnd" from core.reported_status`);
  const links = await q<{ id: string }>(`select ir.ref || '|' || l.target_type || '|' || l.target_ref as id from core.investment_request_link l
    join core.investment_request ir on ir.id = l.ir_id where l.deleted_at is null and l.source = 'portfolio-csv'`);
  const nodes = await q<{ ref: string }>(`select ref from core.pm_node where deleted_at is null and source = 'portfolio-csv'`);
  const ids = async (table: string) => (await q<{ id: string }>(`select jira_id::text as id from core.${table} where deleted_at is null and jira_id is not null`)).map((r) => r.id);
  const sets = {
    pmNode: await q<{ id: string; level: string }>(`select jira_id::text as id, level::text as level from core.pm_node where deleted_at is null and jira_id is not null`),
    workItem: await q<{ id: string; type: string; status: string }>(`select jira_id::text as id, type::text as type, status from core.work_item where deleted_at is null and jira_id is not null`),
    deliverable: await ids('deliverable'),
    pdlcRun: (await q<{ id: string }>(`select id from core.pdlc_run where deleted_at is null and source = 'jira'`)).map((r) => r.id),
    raidItem: await ids('raid_item'),
    outcome: await ids('outcome'),
    acceptanceCriterion: await ids('acceptance_criterion'),
    dependency: await ids('dependency'),
    milestone: await ids('milestone'),
    evidence: await ids('evidence'),
    reviews: (
      await q<{ id: string }>(`select v.run_id || '|' || v.stage_id::text || '|' || v.role_id::text as id from core.pdlc_review v
        join core.pdlc_run r on r.id = v.run_id where r.deleted_at is null and r.source = 'jira' and v.state <> 'not-requested'`)
    ).map((r) => r.id),
  };
  const raw = await q<{ id: string; key: string; project: string; type: string; status: string | null; fetchedAt: string }>(
    `select jira_id::text as id, key, project_key as project, issue_type as type, payload->'fields'->'status'->>'name' as status, ${iso('fetched_at')} as "fetchedAt"
     from raw.jira_issue where deleted_at is null`,
  );
  const runs = await q<Stored['runs'][number]>(`select id::text as id, ${iso('started_at')} as "startedAt", project_keys as "projectKeys", errors
    from sync.sync_run where source = 'jira' and status = 'succeeded' order by started_at desc, finished_at desc`);
  const [last] = await q<{ extractId: string | null }>(`select extract_id as "extractId" from sync.sync_run where source = 'portfolio-csv' and status = 'succeeded'
    order by finished_at desc, started_at desc limit 1`);
  const rejected = last?.extractId
    ? await q<{ file: string; row: Record<string, string | null> }>(`select file, row from raw.portfolio_import where extract_id = $1 and error is not null`, [last.extractId])
    : [];
  const statusHistory = await q<{ extractId: string; row: Record<string, string | null> }>(
    `select i.extract_id as "extractId", i.row from raw.portfolio_import i
      join (select extract_id, max(finished_at) as at from sync.sync_run where source = 'portfolio-csv' and status = 'succeeded' group by extract_id) r
        on r.extract_id = i.extract_id
      where i.error is null and regexp_replace(i.file, '\\.csv$', '') = 'reported_status' and i.extract_id is distinct from $1
      order by r.at, i.row_number`,
    [last?.extractId ?? null],
  );
  const fieldMap = await q<{ logicalName: string; fieldId: string }>(`select logical_name as "logicalName", field_id as "fieldId" from sync.field_map where site = $1`, [cloudId]);
  const heldSlots = await q<{ runId: string; stageId: string; kind: string; slot: string }>(`select pdlc_run_id as "runId", stage_id as "stageId", slot_kind as kind, slot from sync.held_slot`);
  const withheld = new Set((await q<{ h: string }>(`select ref_hash as h from sync.withheld_ref`)).map((r) => r.h));
  const directory = {
    people: await q<{ id: string; accountId: string | null; email: string | null }>(`select id, account_id as "accountId", email from core.person where deleted_at is null`),
    agents: await q<{ id: string; handle: string; accountId: string | null }>(`select id, handle, account_id as "accountId" from core.agent_identity where deleted_at is null`),
    pods: await q<{ id: string; option: string | null }>(`select id, jira_option as option from core.pod where deleted_at is null`),
  };
  return {
    deliverables: byId(deliverables),
    outcomes: byId(outcomes),
    workItems: byId(workItems),
    evidence: byId(evidence),
    raid: byId(raid),
    milestones: byId(milestones),
    workProducts: byId(workProducts, 'key'),
    ptsRequests: byId(ptsRequests, 'ref'),
    reportedStatus: byId(statuses),
    links: links.map((l) => l.id),
    nodes: nodes.map((n) => n.ref),
    sets,
    raw: new Map(raw.map((r) => [r.id, r])),
    runs,
    lastExtractId: last?.extractId ?? null,
    rejected,
    statusHistory,
    fieldMap,
    heldSlots,
    withheld,
    directory,
  };
}
