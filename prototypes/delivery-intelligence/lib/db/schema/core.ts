/**
 * core schema: the normalized domain that DbSource reads to build PortfolioData.
 * Written only by the di_sync role (sync worker, PTS CSV loader, synthetic loader).
 *
 * Keys
 * - `id` is the domain id from lib/types.ts, kept as text so synthetic and Jira data
 *   share one shape. Work items use their Jira key as id, as the model does.
 * - Jira rows also carry `jira_id`, Jira's stable numeric id. The sync matches on
 *   jira_id, so an issue key that changes when an issue moves project is updated in
 *   place instead of creating a second row.
 *
 * Foreign keys
 * - Real foreign keys wherever the model guarantees the reference exists.
 * - No foreign key on references that come straight from Jira fields a person types
 *   (a work item's Deliverable ID, Outcome ID, Epic, parent, assignee). The engine's
 *   rules (R9, R14 and others) exist to find those dangling references, so the
 *   database must be able to hold them.
 *
 * Order
 * - Child lists whose order the model relies on (a deliverable's Epics, a stage's
 *   reviews, a run's moves) carry a `position` column. DbSource orders by it.
 *
 * Every table also has the lineage columns: source, synced_at, deleted_at.
 */
import { isNull, sql } from 'drizzle-orm';
import {
  bigint,
  check,
  core,
  doublePrecision,
  flag,
  index,
  integer,
  isoDate,
  isoTs,
  lineage,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  bigserial,
  foreignKey,
} from './_columns';
import {
  activityRiskEnum,
  actorKindEnum,
  agentIdEnum,
  assigneeTypeEnum,
  continentEnum,
  coreRoleEnum,
  criterionStateEnum,
  deliveryRouteEnum,
  dependencyOriginEnum,
  dependencyStatusEnum,
  entityKindEnum,
  evidenceKindEnum,
  evidenceResultEnum,
  irStatusEnum,
  linkTargetEnum,
  milestoneStatusEnum,
  moveDirectionEnum,
  outcomeStatusEnum,
  pdlcStageEnum,
  pdlcStageStatusEnum,
  personRoleEnum,
  pmNodeLevelEnum,
  provenanceEnum,
  ragEnum,
  raidKindEnum,
  raidStatusEnum,
  reviewDecisionEnum,
  reviewStateEnum,
  riskTierEnum,
  severityEnum,
  sourceSystemEnum,
  statusCategoryEnum,
  templateEnum,
  workItemTypeEnum,
  workProductStateEnum,
} from './enums';

/** Live rows only: indexes on core are partial, because DbSource never reads soft-deleted rows. */
const live = isNull;

// ---------------------------------------------------------------------------
// Reference data: Hub, Person, Pod, AgentIdentity, Sprint
// ---------------------------------------------------------------------------

export const hub = core.table('hub', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  country: text('country').notNull(),
  continent: continentEnum('continent').notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  timeZone: text('time_zone').notNull(),
  ...lineage(),
});

export const pod = core.table('pod', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  hubId: text('hub_id')
    .notNull()
    .references(() => hub.id),
  focus: text('focus').notNull(),
  /** Ordered lists as the model holds them. Not foreign keys: pods and people reference each other. */
  memberIds: text('member_ids').array().notNull().default(sql`'{}'::text[]`),
  agentIdentityIds: text('agent_identity_ids').array().notNull().default(sql`'{}'::text[]`),
  leadId: text('lead_id').notNull(),
  /** The Pod select option in Jira that maps to this pod. Null for synthetic pods. */
  jiraValue: text('jira_value').unique(),
  ...lineage(),
});

/** People. For Jira data the id is the Atlassian account id. */
export const person = core.table(
  'person',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    title: text('title').notNull(),
    roles: personRoleEnum('roles').array().notNull().default(sql`'{}'`),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id),
    podId: text('pod_id').references(() => pod.id),
    initials: text('initials').notNull(),
    /** Used to match PTS owners and reporters to people. Null when Jira hides it. */
    email: text('email'),
    active: flag('active', true),
    ...lineage(),
  },
  (t) => [index('person_email_idx').on(t.email).where(live(t.deletedAt))],
);

export const agentIdentity = core.table('agent_identity', {
  id: text('id').primaryKey(),
  agentId: agentIdEnum('agent_id').notNull(),
  /** As shown on work items, e.g. "agent-reqs-01"; the Agent ID field in Jira. */
  handle: text('handle').notNull().unique(),
  podId: text('pod_id').references(() => pod.id),
  hubId: text('hub_id').references(() => hub.id),
  accountableOwnerId: text('accountable_owner_id')
    .notNull()
    .references(() => person.id),
  ...lineage(),
});

export const sprint = core.table('sprint', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  index: integer('index').notNull(),
  start: isoDate('start').notNull(),
  end: isoDate('end').notNull(),
  /** Jira board and sprint ids; null for synthetic sprints. */
  boardId: bigint('board_id', { mode: 'number' }),
  jiraId: bigint('jira_id', { mode: 'number' }).unique(),
  ...lineage(),
});

// ---------------------------------------------------------------------------
// Portfolio and hierarchy: DeliveryPortfolio, InvestmentRequest, PmNode
// ---------------------------------------------------------------------------

export const portfolio = core.table('portfolio', {
  id: text('id').primaryKey(),
  ref: text('ref').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  /** Owning node in lib/config/portfolios.ts. */
  functionId: text('function_id').notNull(),
  ...lineage(),
});

/** Investment Requests: from the PTS CSV feed (later the PTS MCP source). */
export const investmentRequest = core.table(
  'investment_request',
  {
    id: text('id').primaryKey(),
    portfolioId: text('portfolio_id')
      .notNull()
      .references(() => portfolio.id),
    /** PTS reference, e.g. "IR-2027-004". */
    ref: text('ref').notNull().unique(),
    title: text('title').notNull(),
    objective: text('objective').notNull().default(''),
    ownerId: text('owner_id')
      .notNull()
      .references(() => person.id),
    /** Owner as PTS sent it, kept for re-matching. */
    ownerEmail: text('owner_email'),
    activityRisk: activityRiskEnum('activity_risk').notNull(),
    route: deliveryRouteEnum('route').notNull(),
    theme: text('theme').notNull(),
    status: irStatusEnum('status').notNull(),
    approvedOn: isoDate('approved_on'),
    /** Last change in PTS; unchanged rows are skipped on load. */
    ptsUpdatedAt: isoTs('pts_updated_at'),
    ...lineage(),
  },
  (t) => [
    // The model's rule: low activity risk takes the standalone route, and only low does.
    check('investment_request_route_ck', sql`(${t.activityRisk} = 'low') = (${t.route} = 'standalone')`),
  ],
);

/** Theme / Initiative / Programme / Project. From Jira, or from PTS where the site has no hierarchy levels. */
export const pmNode = core.table(
  'pm_node',
  {
    id: text('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    title: text('title').notNull(),
    level: pmNodeLevelEnum('level').notNull(),
    parentId: text('parent_id'),
    investmentRequestId: text('investment_request_id')
      .notNull()
      .references(() => investmentRequest.id),
    ownerId: text('owner_id')
      .notNull()
      .references(() => person.id),
    /** Book-of-record RAG: the newest core.reported_status row for this node. */
    reportedRag: ragEnum('reported_rag').notNull(),
    reportedAt: isoDate('reported_at').notNull(),
    plannedStart: isoDate('planned_start').notNull(),
    plannedEnd: isoDate('planned_end').notNull(),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    ...lineage(),
  },
  (t) => [
    foreignKey({ name: 'pm_node_parent_fk', columns: [t.parentId], foreignColumns: [t.id] }),
    index('pm_node_parent_idx').on(t.parentId).where(live(t.deletedAt)),
    check('pm_node_dates_ck', sql`${t.plannedEnd} >= ${t.plannedStart}`),
  ],
);

// ---------------------------------------------------------------------------
// Tech Deliverables
// ---------------------------------------------------------------------------

export const deliverable = core.table(
  'deliverable',
  {
    id: text('id').primaryKey(),
    /** Deliverable ID as carried on Epics, e.g. "TD-1001". */
    ref: text('ref').notNull().unique(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    pmNodeId: text('pm_node_id').references(() => pmNode.id),
    investmentRequestId: text('investment_request_id')
      .notNull()
      .references(() => investmentRequest.id),
    template: templateEnum('template').notNull(),
    reportedRag: ragEnum('reported_rag').notNull(),
    reportedAt: isoDate('reported_at').notNull(),
    reportedCommentary: text('reported_commentary').notNull().default(''),
    reportedForecastEnd: isoDate('reported_forecast_end'),
    pdlcStage: pdlcStageEnum('pdlc_stage').notNull(),
    riskTier: riskTierEnum('risk_tier').notNull(),
    /** Hubs where the work sits, lead hub first. */
    hubIds: text('hub_ids').array().notNull().default(sql`'{}'::text[]`),
    podId: text('pod_id')
      .notNull()
      .references(() => pod.id),
    ownerId: text('owner_id')
      .notNull()
      .references(() => person.id),
    plannedStart: isoDate('planned_start').notNull(),
    plannedEnd: isoDate('planned_end').notNull(),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    ...lineage(),
  },
  (t) => [
    check('deliverable_ref_ck', sql`${t.ref} ~ '^TD-[0-9]+$'`),
    index('deliverable_pm_node_idx').on(t.pmNodeId).where(live(t.deletedAt)),
    index('deliverable_pod_idx').on(t.podId).where(live(t.deletedAt)),
    index('deliverable_stage_idx').on(t.pdlcStage).where(live(t.deletedAt)),
  ],
);

/** TechDeliverable.epicKeys. An Epic belongs to one deliverable; a second claim sets `contested` (rule R8). */
export const deliverableEpic = core.table(
  'deliverable_epic',
  {
    epicKey: text('epic_key').primaryKey(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    position: integer('position').notNull(),
    contested: flag('contested'),
    ...lineage(),
  },
  (t) => [index('deliverable_epic_deliverable_idx').on(t.deliverableId, t.position).where(live(t.deletedAt))],
);

/** TechDeliverable.coreTeam: one seat per Core Four role. A missing row is a gap (rule R15). */
export const deliverableCoreSeat = core.table(
  'deliverable_core_seat',
  {
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    role: coreRoleEnum('role').notNull(),
    personId: text('person_id')
      .notNull()
      .references(() => person.id),
    /** Compared with the start of work by rule R16. */
    joinedAt: isoDate('joined_at').notNull(),
    ...lineage(),
  },
  (t) => [primaryKey({ columns: [t.deliverableId, t.role] })],
);

// ---------------------------------------------------------------------------
// Outcomes and acceptance criteria
// ---------------------------------------------------------------------------

export const outcome = core.table(
  'outcome',
  {
    id: text('id').primaryKey(),
    /** Outcome ID as carried on story-level items, e.g. "OC-1001-2". */
    ref: text('ref').notNull().unique(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    weight: doublePrecision('weight').notNull().default(0),
    dueDate: isoDate('due_date').notNull(),
    reportedStatus: outcomeStatusEnum('reported_status').notNull(),
    acceptanceOwnerId: text('acceptance_owner_id')
      .notNull()
      .references(() => person.id),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    ...lineage(),
  },
  (t) => [
    check('outcome_weight_ck', sql`${t.weight} >= 0`),
    index('outcome_deliverable_idx').on(t.deliverableId).where(live(t.deletedAt)),
  ],
);

export const acceptanceCriterion = core.table(
  'acceptance_criterion',
  {
    id: text('id').primaryKey(),
    outcomeId: text('outcome_id')
      .notNull()
      .references(() => outcome.id),
    text: text('text').notNull(),
    mandatory: flag('mandatory', true),
    state: criterionStateEnum('state').notNull(),
    /** Named human, never an agent. */
    acceptedById: text('accepted_by_id').references(() => person.id),
    acceptedAt: isoTs('accepted_at'),
    rejectedById: text('rejected_by_id').references(() => person.id),
    rejectionReason: text('rejection_reason'),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    ...lineage(),
  },
  (t) => [
    check('criterion_accepted_ck', sql`${t.state} <> 'accepted' OR (${t.acceptedById} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL)`),
    index('criterion_outcome_idx').on(t.outcomeId).where(live(t.deletedAt)),
  ],
);

// ---------------------------------------------------------------------------
// Work items (Jira)
// ---------------------------------------------------------------------------

export const workItem = core.table(
  'work_item',
  {
    /** Jira key, e.g. "CCR-142". Also the record id. */
    key: text('key').primaryKey(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    type: workItemTypeEnum('type').notNull(),
    summary: text('summary').notNull(),
    /** Status name as Jira shows it. */
    status: text('status').notNull(),
    statusCategory: statusCategoryEnum('status_category').notNull(),
    // Jira-field references: no foreign keys, because rules R9 and R14 look for dangling values.
    deliverableId: text('deliverable_id'),
    epicKey: text('epic_key'),
    outcomeId: text('outcome_id'),
    parentKey: text('parent_key'),
    assigneeType: assigneeTypeEnum('assignee_type').notNull(),
    /** Person id when human, AgentIdentity id when agent. */
    assigneeId: text('assignee_id'),
    reviewerId: text('reviewer_id'),
    podId: text('pod_id').references(() => pod.id),
    hubId: text('hub_id').references(() => hub.id),
    sprintId: text('sprint_id').references(() => sprint.id),
    points: doublePrecision('points'),
    riskTier: riskTierEnum('risk_tier'),
    created: isoTs('created').notNull(),
    updated: isoTs('updated').notNull(),
    due: isoDate('due'),
    resolved: isoTs('resolved'),
    startDate: isoDate('start_date'),
    targetDate: isoDate('target_date'),
    ownerId: text('owner_id'),
    labels: text('labels').array().notNull().default(sql`'{}'::text[]`),
    ...lineage(),
  },
  (t) => [
    index('work_item_deliverable_idx').on(t.deliverableId, t.statusCategory).where(live(t.deletedAt)),
    index('work_item_outcome_idx').on(t.outcomeId).where(live(t.deletedAt)),
    index('work_item_epic_idx').on(t.epicKey).where(live(t.deletedAt)),
    index('work_item_parent_idx').on(t.parentKey).where(live(t.deletedAt)),
    index('work_item_sprint_idx').on(t.sprintId).where(live(t.deletedAt)),
    index('work_item_assignee_idx').on(t.assigneeType, t.assigneeId).where(live(t.deletedAt)),
    check('work_item_points_ck', sql`${t.points} IS NULL OR ${t.points} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// Evidence, RAID, dependencies, milestones
// ---------------------------------------------------------------------------

export const evidence = core.table(
  'evidence',
  {
    id: text('id').primaryKey(),
    kind: evidenceKindEnum('kind').notNull(),
    title: text('title').notNull(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    outcomeId: text('outcome_id').references(() => outcome.id),
    workItemKey: text('work_item_key'),
    stageId: pdlcStageEnum('stage_id'),
    result: evidenceResultEnum('result').notNull(),
    source: sourceSystemEnum('source_system').notNull(),
    sourceRef: text('source_ref').notNull(),
    observedAt: isoTs('observed_at').notNull(),
    /** Null for system-fed evidence. */
    recordedById: text('recorded_by_id').references(() => person.id),
    provenance: provenanceEnum('provenance').notNull(),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    // Lineage. The property is recordSource because `source` above is the evidence's own source system.
    recordSource: lineage().source,
    syncedAt: lineage().syncedAt,
    deletedAt: lineage().deletedAt,
  },
  (t) => [
    index('evidence_deliverable_stage_idx').on(t.deliverableId, t.stageId).where(live(t.deletedAt)),
    index('evidence_work_item_idx').on(t.workItemKey).where(live(t.deletedAt)),
  ],
);

export const raidItem = core.table(
  'raid_item',
  {
    id: text('id').primaryKey(),
    /** Jira key of the RAID item. */
    key: text('key').notNull().unique(),
    kind: raidKindEnum('kind').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    ownerId: text('owner_id').references(() => person.id),
    severity: severityEnum('severity').notNull(),
    status: raidStatusEnum('status').notNull(),
    created: isoTs('created').notNull(),
    updated: isoTs('updated').notNull(),
    mitigationDue: isoDate('mitigation_due'),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    ...lineage(),
  },
  (t) => [index('raid_deliverable_status_idx').on(t.deliverableId, t.status).where(live(t.deletedAt))],
);

/** Direction: `from` provides, `to` receives and needs it by need_by. */
export const dependency = core.table(
  'dependency',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    fromDeliverableId: text('from_deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    toDeliverableId: text('to_deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    fromHubId: text('from_hub_id')
      .notNull()
      .references(() => hub.id),
    toHubId: text('to_hub_id')
      .notNull()
      .references(() => hub.id),
    needBy: isoDate('need_by').notNull(),
    committed: isoDate('committed'),
    deliveredOn: isoDate('delivered_on'),
    status: dependencyStatusEnum('status').notNull(),
    critical: flag('critical'),
    raidKey: text('raid_key'),
    workItemKey: text('work_item_key'),
    origin: dependencyOriginEnum('origin').notNull(),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    ...lineage(),
  },
  (t) => [
    index('dependency_from_idx').on(t.fromDeliverableId).where(live(t.deletedAt)),
    index('dependency_to_idx').on(t.toDeliverableId).where(live(t.deletedAt)),
    check('dependency_delivered_ck', sql`${t.status} <> 'delivered' OR ${t.deliveredOn} IS NOT NULL`),
  ],
);

export const milestone = core.table(
  'milestone',
  {
    id: text('id').primaryKey(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    title: text('title').notNull(),
    date: isoDate('date').notNull(),
    regulatory: flag('regulatory'),
    status: milestoneStatusEnum('status').notNull(),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
    ...lineage(),
  },
  (t) => [index('milestone_deliverable_date_idx').on(t.deliverableId, t.date).where(live(t.deletedAt))],
);

/** Milestone.outcomeIds, in order. */
export const milestoneOutcome = core.table(
  'milestone_outcome',
  {
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => milestone.id),
    outcomeId: text('outcome_id')
      .notNull()
      .references(() => outcome.id),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.milestoneId, t.outcomeId] })],
);

/** Milestone.workItemKeys, in order. */
export const milestoneWorkItem = core.table(
  'milestone_work_item',
  {
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => milestone.id),
    workItemKey: text('work_item_key').notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.milestoneId, t.workItemKey] })],
);

// ---------------------------------------------------------------------------
// PDLC workflow: PdlcRun and everything nested in it
// ---------------------------------------------------------------------------

export const pdlcRun = core.table('pdlc_run', {
  id: text('id').primaryKey(),
  deliverableId: text('deliverable_id')
    .notNull()
    .unique()
    .references(() => deliverable.id),
  currentStage: pdlcStageEnum('current_stage').notNull(),
  startedAt: isoTs('started_at').notNull(),
  updatedAt: isoTs('updated_at').notNull(),
  ...lineage(),
});

/** PdlcRun.stages: one row per run and stage. */
export const pdlcStageState = core.table(
  'pdlc_stage_state',
  {
    runId: text('run_id')
      .notNull()
      .references(() => pdlcRun.id),
    stageId: pdlcStageEnum('stage_id').notNull(),
    status: pdlcStageStatusEnum('status').notNull(),
    agentRunIds: text('agent_run_ids').array().notNull().default(sql`'{}'::text[]`),
    evidenceIds: text('evidence_ids').array().notNull().default(sql`'{}'::text[]`),
    enteredAt: isoTs('entered_at'),
    exitedAt: isoTs('exited_at'),
  },
  (t) => [primaryKey({ columns: [t.runId, t.stageId] })],
);

/** PdlcStageState.workProducts, in order. */
export const pdlcWorkProduct = core.table(
  'pdlc_work_product',
  {
    runId: text('run_id').notNull(),
    stageId: pdlcStageEnum('stage_id').notNull(),
    /** Work product id from lib/config/pdlc.ts. */
    productId: text('product_id').notNull(),
    position: integer('position').notNull(),
    state: workProductStateEnum('state').notNull(),
    refKind: entityKindEnum('ref_kind'),
    refId: text('ref_id'),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.stageId, t.productId] }),
    foreignKey({ name: 'pdlc_work_product_stage_fk', columns: [t.runId, t.stageId], foreignColumns: [pdlcStageState.runId, pdlcStageState.stageId] }),
    check('pdlc_work_product_ref_ck', sql`(${t.refKind} IS NULL) = (${t.refId} IS NULL)`),
  ],
);

/** PdlcStageState.reviews, in order, the Product Manager's gate last. */
export const pdlcReview = core.table(
  'pdlc_review',
  {
    runId: text('run_id').notNull(),
    stageId: pdlcStageEnum('stage_id').notNull(),
    roleId: coreRoleEnum('role_id').notNull(),
    position: integer('position').notNull(),
    state: reviewStateEnum('state').notNull(),
    /** The holder of the core role; null when the seat is empty. */
    reviewerId: text('reviewer_id').references(() => person.id),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.stageId, t.roleId] }),
    foreignKey({ name: 'pdlc_review_stage_fk', columns: [t.runId, t.stageId], foreignColumns: [pdlcStageState.runId, pdlcStageState.stageId] }),
  ],
);

/** PdlcReviewState.decisions, in order. From PDLC Review sub-tasks in Jira. */
export const pdlcReviewDecision = core.table(
  'pdlc_review_decision',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => pdlcRun.id),
    stageId: pdlcStageEnum('stage_id').notNull(),
    roleId: coreRoleEnum('role_id').notNull(),
    position: integer('position').notNull(),
    decision: reviewDecisionEnum('decision').notNull(),
    /** Named human; never an agent. */
    reviewerId: text('reviewer_id')
      .notNull()
      .references(() => person.id),
    decidedAt: isoTs('decided_at').notNull(),
    reason: text('reason'),
    issueKey: text('issue_key').unique(),
    jiraId: bigint('jira_id', { mode: 'number' }).unique(),
  },
  (t) => [
    foreignKey({ name: 'pdlc_review_decision_review_fk', columns: [t.runId, t.stageId, t.roleId], foreignColumns: [pdlcReview.runId, pdlcReview.stageId, pdlcReview.roleId] }),
    check('pdlc_review_returned_ck', sql`${t.decision} <> 'returned' OR ${t.reason} IS NOT NULL`),
    index('pdlc_review_decision_stage_idx').on(t.runId, t.stageId, t.roleId, t.position),
  ],
);

/** PdlcRun.moves, in order. From the Tech Deliverable's status changelog in Jira. */
export const pdlcMove = core.table(
  'pdlc_move',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => pdlcRun.id),
    position: integer('position').notNull(),
    fromStage: pdlcStageEnum('from_stage').notNull(),
    toStage: pdlcStageEnum('to_stage').notNull(),
    direction: moveDirectionEnum('direction').notNull(),
    at: isoTs('at').notNull(),
    // Actor, flattened: human -> person id; agent -> agent id and optional identity; system -> neither.
    actorKind: actorKindEnum('actor_kind').notNull(),
    actorPersonId: text('actor_person_id').references(() => person.id),
    actorAgentId: agentIdEnum('actor_agent_id'),
    actorIdentityId: text('actor_identity_id').references(() => agentIdentity.id),
    /** Required when moving back. */
    reason: text('reason'),
    /** Jira changelog entry the move came from. */
    jiraHistoryId: bigint('jira_history_id', { mode: 'number' }),
  },
  (t) => [
    unique('pdlc_move_position_uq').on(t.runId, t.position),
    check('pdlc_move_back_reason_ck', sql`${t.direction} <> 'back' OR ${t.reason} IS NOT NULL`),
    check(
      'pdlc_move_actor_ck',
      sql`(${t.actorKind} = 'human' AND ${t.actorPersonId} IS NOT NULL)
       OR (${t.actorKind} = 'agent' AND ${t.actorAgentId} IS NOT NULL)
       OR (${t.actorKind} = 'system')`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// PTS feed: request links and reported-status history
// ---------------------------------------------------------------------------

/** From investment_request_links.csv: which Jira Initiative or Tech Deliverable each request funds. */
export const investmentRequestLink = core.table(
  'investment_request_link',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    investmentRequestId: text('investment_request_id')
      .notNull()
      .references(() => investmentRequest.id),
    targetType: linkTargetEnum('target_type').notNull(),
    targetRef: text('target_ref').notNull(),
    ...lineage(),
  },
  // One request per target.
  (t) => [uniqueIndex('investment_request_link_target_uq').on(t.targetType, t.targetRef).where(live(t.deletedAt))],
);

/** From reported_status.csv: one row per item per reporting period. The newest period sets reported_rag. */
export const reportedStatus = core.table(
  'reported_status',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    targetType: linkTargetEnum('target_type').notNull(),
    targetRef: text('target_ref').notNull(),
    periodEnd: isoDate('period_end').notNull(),
    rag: ragEnum('rag').notNull(),
    commentary: text('commentary'),
    forecastEnd: isoDate('forecast_end'),
    reportedByEmail: text('reported_by_email').notNull(),
    reportedAt: isoTs('reported_at').notNull(),
    ...lineage(),
  },
  (t) => [
    unique('reported_status_period_uq').on(t.targetType, t.targetRef, t.periodEnd),
    index('reported_status_latest_idx').on(t.targetType, t.targetRef, t.periodEnd.desc()),
    check('reported_status_commentary_ck', sql`${t.rag} = 'green' OR ${t.commentary} IS NOT NULL`),
  ],
);

/** Every table DbSource reads, in an order that satisfies foreign keys on insert. */
export const CORE_TABLES_IN_LOAD_ORDER = [
  hub,
  pod,
  person,
  agentIdentity,
  sprint,
  portfolio,
  investmentRequest,
  pmNode,
  deliverable,
  deliverableEpic,
  deliverableCoreSeat,
  outcome,
  acceptanceCriterion,
  workItem,
  evidence,
  raidItem,
  dependency,
  milestone,
  milestoneOutcome,
  milestoneWorkItem,
  pdlcRun,
  pdlcStageState,
  pdlcWorkProduct,
  pdlcReview,
  pdlcReviewDecision,
  pdlcMove,
] as const;
