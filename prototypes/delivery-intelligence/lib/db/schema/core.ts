/**
 * The `core` Postgres schema: the domain, one table per model type.
 *
 * - Entity tables carry `position`, `source`, `synced_at` and `deleted_at`.
 * - Child tables hold array elements and are replaced together with their parent.
 * - Foreign keys exist where the model guarantees the reference. References typed
 *   into Jira fields have none, so rules R9 and R14 can find dangling values.
 */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  date as pgDate,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  activityRisk,
  actorKind,
  agentId,
  assigneeType,
  continent,
  coreRole,
  coreSchema,
  criterionState,
  deliveryRoute,
  dependencyOrigin,
  dependencyStatus,
  entityKind,
  evidenceKind,
  evidenceResult,
  governanceMode,
  investmentRequestStatus,
  milestoneStatus,
  moveDirection,
  outcomeReportedStatus,
  pdlcStageId,
  pdlcStageStatus,
  personRole,
  pmNodeLevel,
  provenance,
  ragStatus,
  raidKind,
  raidStatus,
  reviewDecision,
  reviewState,
  riskTier,
  rowSource,
  severity,
  sourceSystemId,
  statusCategory,
  templateId,
  workItemType,
  workProductState,
} from './enums';

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const isoDate = (name: string) => pgDate(name, { mode: 'string' });
const jiraId = () => bigint('jira_id', { mode: 'number' }).unique();

/** The columns every entity table carries (design 5.4), plus its place in the array. */
const entityColumns = () => ({
  position: integer('position').notNull(),
  source: rowSource('source').notNull(),
  syncedAt: timestamptz('synced_at').notNull().defaultNow(),
  deletedAt: timestamptz('deleted_at'),
});

const live = sql`deleted_at IS NULL`;

// ---------------------------------------------------------------------------
// 6.1 Reference data
// ---------------------------------------------------------------------------

export const hub = coreSchema.table(
  'hub',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    country: text('country').notNull(),
    continent: continent('continent').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    timeZone: text('time_zone').notNull(),
    ...entityColumns(),
  },
);

export const person = coreSchema.table(
  'person',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    title: text('title').notNull(),
    roles: personRole('roles').array().notNull(),
    // Null when no source says where the person sits.
    hubId: text('hub_id')
      .references(() => hub.id),
    // No FK: person and pod would depend on each other. Membership is in pod_member.
    podId: text('pod_id'),
    initials: text('initials').notNull(),
    accountId: text('account_id').unique(),
    // Lower case, unique where set. Matches PTS owner emails to people.
    email: text('email').unique(),
    ...entityColumns(),
  },
  (t) => [check('person_email_lower_ck', sql`${t.email} IS NULL OR ${t.email} = lower(${t.email})`)],
);

export const pod = coreSchema.table(
  'pod',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id),
    focus: text('focus').notNull(),
    leadId: text('lead_id')
      .notNull()
      .references(() => person.id),
    // The Pod select option's value in Jira.
    jiraOption: text('jira_option').unique(),
    ...entityColumns(),
  },
);

export const agentIdentity = coreSchema.table(
  'agent_identity',
  {
    id: text('id').primaryKey(),
    agentId: agentId('agent_id').notNull(),
    handle: text('handle').notNull().unique(),
    podId: text('pod_id').references(() => pod.id),
    hubId: text('hub_id').references(() => hub.id),
    accountableOwnerId: text('accountable_owner_id')
      .notNull()
      .references(() => person.id),
    // The Jira app account the agent acts as.
    accountId: text('account_id').unique(),
    ...entityColumns(),
  },
);

export const podMember = coreSchema.table(
  'pod_member',
  {
    podId: text('pod_id')
      .notNull()
      .references(() => pod.id),
    position: integer('position').notNull(),
    personId: text('person_id')
      .notNull()
      .references(() => person.id),
  },
  (t) => [primaryKey({ name: 'pod_member_pk', columns: [t.podId, t.position] })],
);

export const podAgentIdentity = coreSchema.table(
  'pod_agent_identity',
  {
    podId: text('pod_id')
      .notNull()
      .references(() => pod.id),
    position: integer('position').notNull(),
    agentIdentityId: text('agent_identity_id')
      .notNull()
      .references(() => agentIdentity.id),
  },
  (t) => [primaryKey({ name: 'pod_agent_identity_pk', columns: [t.podId, t.position] })],
);

export const sprint = coreSchema.table(
  'sprint',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    index: integer('index').notNull(),
    start: isoDate('start').notNull(),
    end: isoDate('end').notNull(),
    ...entityColumns(),
  },
);

// ---------------------------------------------------------------------------
// 6.2 Hierarchy
// ---------------------------------------------------------------------------

export const portfolio = coreSchema.table(
  'portfolio',
  {
    id: text('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    // Names a config node (lib/config/portfolios.ts), not a row.
    functionId: text('function_id').notNull(),
    ...entityColumns(),
  },
);

export const investmentRequest = coreSchema.table(
  'investment_request',
  {
    id: text('id').primaryKey(),
    portfolioId: text('portfolio_id')
      .notNull()
      .references(() => portfolio.id),
    ref: text('ref').notNull().unique(),
    title: text('title').notNull(),
    objective: text('objective').notNull(),
    ownerId: text('owner_id')
      .references(() => person.id),
    activityRisk: activityRisk('activity_risk').notNull(),
    route: deliveryRoute('route').notNull(),
    theme: text('theme'),
    status: investmentRequestStatus('status').notNull(),
    approvedOn: isoDate('approved_on'),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [
    check('investment_request_route_ck', sql`(${t.route} = 'standalone') = (${t.activityRisk} = 'low')`),
  ],
);

export const pmNode = coreSchema.table(
  'pm_node',
  {
    id: text('id').primaryKey(),
    ref: text('ref').notNull(),
    title: text('title').notNull(),
    level: pmNodeLevel('level').notNull(),
    parentId: text('parent_id').references((): AnyPgColumn => pmNode.id),
    investmentRequestId: text('investment_request_id')
      .references(() => investmentRequest.id),
    ownerId: text('owner_id')
      .references(() => person.id),
    reportedRag: ragStatus('reported_rag'),
    reportedAt: isoDate('reported_at'),
    plannedStart: isoDate('planned_start'),
    plannedEnd: isoDate('planned_end'),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [index('pm_node_parent_idx').on(t.parentId).where(live)],
);

export const deliverable = coreSchema.table(
  'deliverable',
  {
    id: text('id').primaryKey(),
    // Unique among live rows only (deliverable_ref_live_uq): an ID can be used again once its first issue is deleted.
    ref: text('ref').notNull(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    pmNodeId: text('pm_node_id').references(() => pmNode.id),
    investmentRequestId: text('investment_request_id')
      .references(() => investmentRequest.id),
    template: templateId('template'),
    reportedRag: ragStatus('reported_rag'),
    reportedAt: isoDate('reported_at'),
    reportedCommentary: text('reported_commentary').notNull().default(''),
    pdlcStage: pdlcStageId('pdlc_stage').notNull(),
    riskTier: riskTier('risk_tier'),
    podId: text('pod_id')
      .references(() => pod.id),
    ownerId: text('owner_id')
      .references(() => person.id),
    governanceMode: governanceMode('governance_mode'),
    governanceSetById: text('governance_set_by_id').references(() => person.id),
    governanceSetOn: isoDate('governance_set_on'),
    advicePersonId: text('advice_person_id').references(() => person.id),
    adviceMode: governanceMode('advice_mode'),
    adviceOn: isoDate('advice_on'),
    plannedStart: isoDate('planned_start'),
    plannedEnd: isoDate('planned_end'),
    reportedForecastEnd: isoDate('reported_forecast_end'),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [
    check('deliverable_ref_ck', sql`${t.ref} ~ '^TD-[0-9]+$'`),
    uniqueIndex('deliverable_ref_live_uq').on(t.ref).where(live),
    check(
      'deliverable_governance_ck',
      sql`${t.governanceMode} IS NOT NULL OR (${t.governanceSetById} IS NULL AND ${t.governanceSetOn} IS NULL AND ${t.advicePersonId} IS NULL AND ${t.adviceMode} IS NULL AND ${t.adviceOn} IS NULL)`,
    ),
    check(
      'deliverable_advice_ck',
      sql`(${t.advicePersonId} IS NULL AND ${t.adviceMode} IS NULL AND ${t.adviceOn} IS NULL) OR (${t.advicePersonId} IS NOT NULL AND ${t.adviceMode} IS NOT NULL AND ${t.adviceOn} IS NOT NULL)`,
    ),
    index('deliverable_pm_node_idx').on(t.pmNodeId).where(live),
    index('deliverable_pod_idx').on(t.podId).where(live),
    index('deliverable_pdlc_stage_idx').on(t.pdlcStage).where(live),
  ],
);

export const deliverableEpic = coreSchema.table(
  'deliverable_epic',
  {
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    position: integer('position').notNull(),
    // An Epic has one deliverable. No FK to work_item: the Epic may be missing (R14).
    epicKey: text('epic_key').notNull().unique(),
  },
  (t) => [primaryKey({ name: 'deliverable_epic_pk', columns: [t.deliverableId, t.position] }), index('deliverable_epic_deliverable_idx').on(t.deliverableId)],
);

export const deliverableHub = coreSchema.table(
  'deliverable_hub',
  {
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    position: integer('position').notNull(),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id),
  },
  (t) => [primaryKey({ name: 'deliverable_hub_pk', columns: [t.deliverableId, t.position] })],
);

export const deliverableCoreSeat = coreSchema.table(
  'deliverable_core_seat',
  {
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    roleId: coreRole('role_id').notNull(),
    personId: text('person_id')
      .notNull()
      .references(() => person.id),
    joinedAt: isoDate('joined_at').notNull(),
  },
  (t) => [primaryKey({ name: 'deliverable_core_seat_pk', columns: [t.deliverableId, t.roleId] })],
);

// ---------------------------------------------------------------------------
// Portfolio feed tables (packet 2.4 writes them)
// ---------------------------------------------------------------------------

/** Which Jira or portfolio record an investment request funds. At most one live request per target. */
export const investmentRequestLink = coreSchema.table(
  'investment_request_link',
  {
    irId: text('ir_id')
      .notNull()
      .references(() => investmentRequest.id),
    // 'initiative' | 'deliverable' | 'node'. A ref, not an FK: the target may not be in core yet.
    targetType: text('target_type').notNull(),
    targetRef: text('target_ref').notNull(),
    source: rowSource('source').notNull(),
    syncedAt: timestamptz('synced_at').notNull().defaultNow(),
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [
    primaryKey({ name: 'investment_request_link_pk', columns: [t.irId, t.targetType, t.targetRef] }),
    check('investment_request_link_target_type_ck', sql`${t.targetType} IN ('initiative', 'deliverable', 'node')`),
    uniqueIndex('investment_request_link_target_uq').on(t.targetType, t.targetRef).where(live),
  ],
);

/** The reported status history from the portfolio feed: one row per target and period end. */
export const reportedStatus = coreSchema.table(
  'reported_status',
  {
    // 'investment_request' | 'initiative' | 'deliverable' | 'node'
    targetType: text('target_type').notNull(),
    targetRef: text('target_ref').notNull(),
    periodEnd: isoDate('period_end').notNull(),
    rag: ragStatus('rag').notNull(),
    commentary: text('commentary'),
    forecastEnd: isoDate('forecast_end'),
    reportedById: text('reported_by_id').references(() => person.id),
    reportedByEmail: text('reported_by_email').notNull(),
    reportedAt: timestamptz('reported_at').notNull(),
    extractId: text('extract_id').notNull(),
  },
  (t) => [
    primaryKey({ name: 'reported_status_pk', columns: [t.targetType, t.targetRef, t.periodEnd] }),
    check('reported_status_target_type_ck', sql`${t.targetType} IN ('investment_request', 'initiative', 'deliverable', 'node')`),
    check('reported_status_commentary_ck', sql`${t.rag} = 'green' OR length(btrim(coalesce(${t.commentary}, ''))) > 0`),
  ],
);

// ---------------------------------------------------------------------------
// 6.3 Delivery
// ---------------------------------------------------------------------------

export const outcome = coreSchema.table(
  'outcome',
  {
    id: text('id').primaryKey(),
    ref: text('ref').notNull().unique(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    title: text('title').notNull(),
    description: text('description').notNull(),
    // Null when not recorded: the weighted measure is then not computable. A typed 0 is 0.
    weight: doublePrecision('weight'),
    dueDate: isoDate('due_date'),
    reportedStatus: outcomeReportedStatus('reported_status'),
    acceptanceOwnerId: text('acceptance_owner_id')
      .references(() => person.id),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [index('outcome_deliverable_idx').on(t.deliverableId).where(live)],
);

export const acceptanceCriterion = coreSchema.table(
  'acceptance_criterion',
  {
    id: text('id').primaryKey(),
    outcomeId: text('outcome_id')
      .notNull()
      .references(() => outcome.id),
    text: text('text').notNull(),
    mandatory: boolean('mandatory').notNull(),
    state: criterionState('state').notNull(),
    acceptedById: text('accepted_by_id').references(() => person.id),
    acceptedAt: timestamptz('accepted_at'),
    rejectedById: text('rejected_by_id').references(() => person.id),
    rejectionReason: text('rejection_reason'),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [
    check(
      'acceptance_criterion_state_ck',
      sql`(${t.state} <> 'accepted' OR (${t.acceptedById} IS NOT NULL AND ${t.acceptedAt} IS NOT NULL)) AND (${t.state} <> 'rejected' OR (${t.rejectedById} IS NOT NULL AND ${t.rejectionReason} IS NOT NULL))`,
    ),
    index('acceptance_criterion_outcome_idx').on(t.outcomeId).where(live),
  ],
);

export const workItem = coreSchema.table(
  'work_item',
  {
    key: text('key').primaryKey(),
    type: workItemType('type').notNull(),
    summary: text('summary').notNull(),
    status: text('status').notNull(),
    statusCategory: statusCategory('status_category').notNull(),
    // No FK on these references: they are typed into Jira fields and may dangle (R9, R14).
    deliverableId: text('deliverable_id'),
    epicKey: text('epic_key'),
    outcomeId: text('outcome_id'),
    parentKey: text('parent_key'),
    assigneeType: assigneeType('assignee_type').notNull(),
    assigneeId: text('assignee_id'),
    reviewerId: text('reviewer_id'),
    podId: text('pod_id').references(() => pod.id),
    hubId: text('hub_id').references(() => hub.id),
    sprintId: text('sprint_id').references(() => sprint.id),
    points: doublePrecision('points'),
    riskTier: riskTier('risk_tier'),
    created: timestamptz('created').notNull(),
    updated: timestamptz('updated').notNull(),
    due: isoDate('due'),
    resolved: timestamptz('resolved'),
    startDate: isoDate('start_date'),
    targetDate: isoDate('target_date'),
    // Epic owner as held in Jira (compared with the book of record by R8): no FK.
    ownerId: text('owner_id'),
    labels: text('labels').array().notNull(),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [
    index('work_item_deliverable_status_idx').on(t.deliverableId, t.statusCategory).where(live),
    index('work_item_outcome_idx').on(t.outcomeId).where(live),
    index('work_item_sprint_idx').on(t.sprintId).where(live),
    index('work_item_parent_idx').on(t.parentKey).where(live),
    index('work_item_epic_idx').on(t.epicKey).where(live),
    index('work_item_assignee_idx').on(t.assigneeType, t.assigneeId).where(live),
  ],
);

export const evidence = coreSchema.table(
  'evidence',
  {
    id: text('id').primaryKey(),
    kind: evidenceKind('kind').notNull(),
    title: text('title').notNull(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    outcomeId: text('outcome_id'),
    workItemKey: text('work_item_key'),
    stageId: pdlcStageId('stage_id'),
    result: evidenceResult('result').notNull(),
    // Named source_system, not source: `source` is the row-provenance column (5.4).
    sourceSystem: sourceSystemId('source_system').notNull(),
    sourceRef: text('source_ref').notNull(),
    observedAt: timestamptz('observed_at'),
    recordedById: text('recorded_by_id').references(() => person.id),
    provenance: provenance('provenance').notNull(),
    conditions: text('conditions'),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [
    check('evidence_conditions_ck', sql`(${t.conditions} IS NOT NULL) = (${t.result} = 'conditional')`),
    index('evidence_deliverable_stage_idx').on(t.deliverableId, t.stageId).where(live),
    index('evidence_work_item_idx').on(t.workItemKey).where(live),
  ],
);

export const raidItem = coreSchema.table(
  'raid_item',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull().unique(),
    kind: raidKind('kind').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    ownerId: text('owner_id').references(() => person.id),
    severity: severity('severity'),
    status: raidStatus('status').notNull(),
    created: timestamptz('created').notNull(),
    updated: timestamptz('updated').notNull(),
    mitigationDue: isoDate('mitigation_due'),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [index('raid_item_deliverable_status_idx').on(t.deliverableId, t.status).where(live)],
);

export const dependency = coreSchema.table(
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
    // Null when the deliverable has no known hub.
    fromHubId: text('from_hub_id')
      .references(() => hub.id),
    toHubId: text('to_hub_id')
      .references(() => hub.id),
    needBy: isoDate('need_by'),
    committed: isoDate('committed'),
    deliveredOn: isoDate('delivered_on'),
    status: dependencyStatus('status').notNull(),
    critical: boolean('critical').notNull(),
    raidKey: text('raid_key'),
    workItemKey: text('work_item_key'),
    origin: dependencyOrigin('origin').notNull(),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [
    index('dependency_from_idx').on(t.fromDeliverableId).where(live),
    index('dependency_to_idx').on(t.toDeliverableId).where(live),
  ],
);

export const milestone = coreSchema.table(
  'milestone',
  {
    id: text('id').primaryKey(),
    deliverableId: text('deliverable_id')
      .notNull()
      .references(() => deliverable.id),
    title: text('title').notNull(),
    date: isoDate('date'),
    regulatory: boolean('regulatory').notNull(),
    status: milestoneStatus('status').notNull(),
    jiraId: jiraId(),
    ...entityColumns(),
  },
  (t) => [index('milestone_deliverable_date_idx').on(t.deliverableId, t.date).where(live)],
);

export const milestoneOutcome = coreSchema.table(
  'milestone_outcome',
  {
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => milestone.id),
    position: integer('position').notNull(),
    outcomeId: text('outcome_id')
      .notNull()
      .references(() => outcome.id),
  },
  (t) => [primaryKey({ name: 'milestone_outcome_pk', columns: [t.milestoneId, t.position] })],
);

export const milestoneWorkItem = coreSchema.table(
  'milestone_work_item',
  {
    milestoneId: text('milestone_id')
      .notNull()
      .references(() => milestone.id),
    position: integer('position').notNull(),
    workItemKey: text('work_item_key').notNull(),
  },
  (t) => [primaryKey({ name: 'milestone_work_item_pk', columns: [t.milestoneId, t.position] })],
);

// ---------------------------------------------------------------------------
// 6.4 PDLC
// ---------------------------------------------------------------------------

export const pdlcRun = coreSchema.table(
  'pdlc_run',
  {
    id: text('id').primaryKey(),
    deliverableId: text('deliverable_id')
      .notNull()
      .unique()
      .references(() => deliverable.id),
    currentStage: pdlcStageId('current_stage').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    updatedAt: timestamptz('updated_at').notNull(),
    ...entityColumns(),
  },
);

export const pdlcStageState = coreSchema.table(
  'pdlc_stage_state',
  {
    runId: text('run_id')
      .notNull()
      .references(() => pdlcRun.id),
    stageId: pdlcStageId('stage_id').notNull(),
    status: pdlcStageStatus('status').notNull(),
    enteredAt: timestamptz('entered_at'),
    exitedAt: timestamptz('exited_at'),
    // Agent runs live in the app schema from phase 5.
    agentRunIds: text('agent_run_ids').array().notNull(),
  },
  (t) => [primaryKey({ name: 'pdlc_stage_state_pk', columns: [t.runId, t.stageId] })],
);

export const pdlcStageEvidence = coreSchema.table(
  'pdlc_stage_evidence',
  {
    runId: text('run_id').notNull(),
    stageId: pdlcStageId('stage_id').notNull(),
    position: integer('position').notNull(),
    evidenceId: text('evidence_id')
      .notNull()
      .references(() => evidence.id),
  },
  (t) => [
    primaryKey({ name: 'pdlc_stage_evidence_pk', columns: [t.runId, t.stageId, t.position] }),
    foreignKey({ name: 'pdlc_stage_evidence_stage_fk', columns: [t.runId, t.stageId], foreignColumns: [pdlcStageState.runId, pdlcStageState.stageId] }),
  ],
);

export const pdlcWorkProduct = coreSchema.table(
  'pdlc_work_product',
  {
    runId: text('run_id').notNull(),
    stageId: pdlcStageId('stage_id').notNull(),
    position: integer('position').notNull(),
    // A work product id from lib/config/pdlc.ts.
    id: text('id').notNull(),
    state: workProductState('state').notNull(),
    issueKey: text('issue_key'),
    ownerId: text('owner_id').references(() => person.id),
    documentLink: text('document_link'),
    refKind: entityKind('ref_kind'),
    refId: text('ref_id'),
  },
  (t) => [
    primaryKey({ name: 'pdlc_work_product_pk', columns: [t.runId, t.stageId, t.position] }),
    foreignKey({ name: 'pdlc_work_product_stage_fk', columns: [t.runId, t.stageId], foreignColumns: [pdlcStageState.runId, pdlcStageState.stageId] }),
    check('pdlc_work_product_ref_ck', sql`(${t.refKind} IS NULL) = (${t.refId} IS NULL)`),
  ],
);

export const pdlcReview = coreSchema.table(
  'pdlc_review',
  {
    runId: text('run_id').notNull(),
    stageId: pdlcStageId('stage_id').notNull(),
    roleId: coreRole('role_id').notNull(),
    state: reviewState('state').notNull(),
    reviewerId: text('reviewer_id').references(() => person.id),
    position: integer('position').notNull(),
  },
  (t) => [
    primaryKey({ name: 'pdlc_review_pk', columns: [t.runId, t.stageId, t.roleId] }),
    foreignKey({ name: 'pdlc_review_stage_fk', columns: [t.runId, t.stageId], foreignColumns: [pdlcStageState.runId, pdlcStageState.stageId] }),
    unique('pdlc_review_position_uq').on(t.runId, t.stageId, t.position),
  ],
);

export const pdlcReviewDecision = coreSchema.table(
  'pdlc_review_decision',
  {
    id: text('id').primaryKey(),
    runId: text('run_id').notNull(),
    stageId: pdlcStageId('stage_id').notNull(),
    roleId: coreRole('role_id').notNull(),
    decision: reviewDecision('decision').notNull(),
    reviewerId: text('reviewer_id')
      .notNull()
      .references(() => person.id),
    decidedAt: timestamptz('decided_at').notNull(),
    reason: text('reason'),
    position: integer('position').notNull(),
  },
  (t) => [
    foreignKey({ name: 'pdlc_review_decision_review_fk', columns: [t.runId, t.stageId, t.roleId], foreignColumns: [pdlcReview.runId, pdlcReview.stageId, pdlcReview.roleId] }),
    unique('pdlc_review_decision_position_uq').on(t.runId, t.stageId, t.roleId, t.position),
    check('pdlc_review_decision_reason_ck', sql`${t.decision} <> 'returned' OR (${t.reason} IS NOT NULL AND length(btrim(${t.reason})) > 0)`),
  ],
);

export const pdlcMove = coreSchema.table(
  'pdlc_move',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => pdlcRun.id),
    from: pdlcStageId('from').notNull(),
    to: pdlcStageId('to').notNull(),
    direction: moveDirection('direction').notNull(),
    at: timestamptz('at').notNull(),
    actorKind: actorKind('actor_kind').notNull(),
    actorPersonId: text('actor_person_id').references(() => person.id),
    actorAgentId: agentId('actor_agent_id'),
    actorIdentityId: text('actor_identity_id').references(() => agentIdentity.id),
    reason: text('reason'),
    position: integer('position').notNull(),
  },
  (t) => [
    unique('pdlc_move_position_uq').on(t.runId, t.position),
    check('pdlc_move_reason_ck', sql`${t.direction} <> 'back' OR (${t.reason} IS NOT NULL AND length(btrim(${t.reason})) > 0)`),
    check(
      'pdlc_move_actor_ck',
      sql`(${t.actorKind} = 'human' AND ${t.actorPersonId} IS NOT NULL AND ${t.actorAgentId} IS NULL AND ${t.actorIdentityId} IS NULL)
        OR (${t.actorKind} = 'agent' AND ${t.actorPersonId} IS NULL AND ${t.actorAgentId} IS NOT NULL)
        OR (${t.actorKind} = 'system' AND ${t.actorPersonId} IS NULL AND ${t.actorAgentId} IS NULL AND ${t.actorIdentityId} IS NULL)`,
    ),
  ],
);
