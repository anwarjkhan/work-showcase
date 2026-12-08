/**
 * Postgres enums for the Delivery Intelligence database.
 *
 * Every enum that mirrors a union in `lib/types.ts` is declared as a const array
 * here, and an `Exact<...>` assertion below fails the type check if the array and
 * the union ever differ (a value added to one but not the other). That is how the
 * database and the TypeScript model are kept from drifting: change the union, the
 * type check fails until this file (and therefore a new migration) follows.
 *
 * Enums that exist only in the database (sync modes, write-queue states, record
 * source) have no union to check against.
 */
import { pgSchema } from 'drizzle-orm/pg-core';
import type {
  ActivityRisk,
  AgentId,
  AgentRunStatus,
  AgentStep,
  AgentStepKind,
  Approval,
  AssigneeType,
  AuditAction,
  AutonomyCeiling,
  Continent,
  CoreRole,
  CriterionState,
  DeliveryRoute,
  Dependency,
  DependencyStatus,
  DraftKind,
  EntityKind,
  EvidenceKind,
  EvidenceResult,
  InvestmentRequest,
  Milestone,
  Outcome,
  PdlcMove,
  PdlcReviewDecision,
  PdlcStageId,
  PdlcStageStatus,
  PersonRole,
  PmNodeLevel,
  ProposalStatus,
  Provenance,
  RagStatus,
  RaidKind,
  RaidStatus,
  ReviewState,
  RiskTier,
  RuleId,
  Severity,
  SourceSystemId,
  StatusCategory,
  TemplateId,
  WorkItemType,
  WorkProductState,
  Actor,
} from '@/lib/types';

// ---------------------------------------------------------------------------
// Schemas. Enums live in the schema of the tables that use them.
// ---------------------------------------------------------------------------

export const core = pgSchema('core');
export const app = pgSchema('app');
export const sync = pgSchema('sync');
export const raw = pgSchema('raw');

// ---------------------------------------------------------------------------
// Value lists that mirror lib/types.ts
// ---------------------------------------------------------------------------

export const RAG = ['red', 'amber', 'green'] as const;
export const ACTIVITY_RISK = ['low', 'moderate', 'high'] as const;
export const DELIVERY_ROUTE = ['formal', 'standalone'] as const;
export const RISK_TIER = ['T1', 'T2', 'T3', 'T4'] as const;
export const SEVERITY = ['critical', 'high', 'medium', 'low'] as const;
export const PROVENANCE = ['sample', 'computed', 'scripted-agent', 'reported', 'planned', 'simulated'] as const;
export const TEMPLATE = ['rapid', 'advanced', 'target'] as const;
export const SOURCE_SYSTEM = ['portfolio-system', 'work-tracker', 'test-harness', 'document-store', 'control-register', 'release-tool', 'in-app'] as const;
export const CONTINENT = ['europe', 'north-america', 'south-america', 'asia', 'africa', 'oceania'] as const;
export const PERSON_ROLE = [
  'investment-owner',
  'programme-lead',
  'delivery-lead',
  'engineer',
  'analyst',
  'requirements-owner',
  'design-reviewer',
  'control-owner',
  'independent-validator',
  'business-owner',
  'release-owner',
  'risk-manager',
] as const;
export const AGENT_ID = [
  'requirements-structuring',
  'outcome-mapping',
  'control-evidence-check',
  'release-readiness',
  'raid-quality',
  'dependency-discovery',
  'portfolio-reconciliation',
  'status-reporting',
  'executive-briefing',
] as const;
export const IR_STATUS = ['proposed', 'approved', 'in-delivery', 'closed'] as const;
export const PM_NODE_LEVEL = ['initiative', 'programme', 'project'] as const;
export const PDLC_STAGE = ['ideation-requirements', 'design-specifications', 'risk-control-compliance', 'build-test-validate', 'delivery-launch'] as const;
export const CORE_ROLE = ['product-manager', 'tech-lead', 'risk-lead', 'ux-lead'] as const;
export const OUTCOME_STATUS = ['on-track', 'at-risk', 'off-track', 'complete'] as const;
export const CRITERION_STATE = ['open', 'accepted', 'rejected'] as const;
export const WORK_ITEM_TYPE = [
  'theme',
  'initiative',
  'epic',
  'tech-deliverable',
  'story',
  'new-feature',
  'task',
  'bug',
  'improvement',
  'raid',
  'production-issue',
  'spike',
  'sub-task',
] as const;
export const STATUS_CATEGORY = ['to-do', 'in-progress', 'done'] as const;
export const ASSIGNEE_TYPE = ['human', 'agent'] as const;
export const EVIDENCE_KIND = ['requirements-sign-off', 'design-review', 'control-assessment', 'test-result', 'business-acceptance', 'release-checklist'] as const;
export const EVIDENCE_RESULT = ['pass', 'fail', 'pending'] as const;
export const RAID_KIND = ['risk', 'assumption', 'issue', 'dependency'] as const;
export const RAID_STATUS = ['open', 'mitigating', 'closed'] as const;
export const DEPENDENCY_STATUS = ['on-track', 'at-risk', 'late', 'blocked', 'delivered'] as const;
export const DEPENDENCY_ORIGIN = ['reported', 'agent-proposed'] as const;
export const MILESTONE_STATUS = ['planned', 'met', 'missed'] as const;
export const PDLC_STAGE_STATUS = ['not-started', 'in-progress', 'in-review', 'approved', 'returned'] as const;
export const REVIEW_STATE = ['not-requested', 'pending', 'approved', 'returned'] as const;
export const REVIEW_DECISION = ['approved', 'returned'] as const;
export const WORK_PRODUCT_STATE = ['missing', 'drafted', 'complete'] as const;
export const MOVE_DIRECTION = ['forward', 'back'] as const;
export const ACTOR_KIND = ['human', 'agent', 'system'] as const;
export const ENTITY_KIND = [
  'investment-request',
  'pm-node',
  'deliverable',
  'outcome',
  'criterion',
  'work-item',
  'evidence',
  'raid',
  'dependency',
  'milestone',
  'hub',
  'pod',
  'person',
  'agent-identity',
  'sprint',
  'pdlc-run',
  'finding',
  'agent-run',
  'proposal',
  'approval',
  'status-draft',
  'audit-event',
] as const;
export const RULE_ID = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15', 'R16'] as const;
export const AGENT_RUN_STATUS = ['queued', 'running', 'completed', 'failed'] as const;
export const AGENT_STEP_KIND = ['read', 'compute', 'check', 'propose', 'draft', 'note', 'blocked'] as const;
export const AGENT_STEP_STATUS = ['pending', 'running', 'done', 'skipped'] as const;
export const PROPOSAL_STATUS = ['pending', 'approved', 'rejected', 'auto-applied', 'advisory', 'superseded'] as const;
export const APPROVAL_DECISION = ['approved', 'rejected'] as const;
export const AUTONOMY_CEILING = ['auto-apply', 'propose-only', 'advisory-only'] as const;
export const DRAFT_KIND = ['weekly-status', 'executive-brief', 'requirements', 'readiness-checklist', 'reconciliation-report'] as const;
export const AUDIT_ACTION = [
  'agent-run.started',
  'agent-run.completed',
  'agent-run.failed',
  'finding.raised',
  'proposal.created',
  'proposal.auto-applied',
  'proposal.approved',
  'proposal.rejected',
  'draft.created',
  'pdlc.stage-agent-run',
  'pdlc.review-approved',
  'pdlc.review-returned',
  'pdlc.moved-forward',
  'pdlc.moved-back',
  'evidence.recorded',
  'evidence.simulated',
  'criterion.accepted',
  'criterion.rejected',
  'governance.blocked',
  'demo.reset',
] as const;

// ---------------------------------------------------------------------------
// Database-only value lists
// ---------------------------------------------------------------------------

/** Where a core row came from. `portfolio-csv` is the PTS CSV feed until the PTS MCP source replaces it. */
export const RECORD_SOURCE = ['jira', 'portfolio-csv', 'synthetic'] as const;
/** What a PTS link or reported-status row points at. */
export const LINK_TARGET = ['investment-request', 'initiative', 'deliverable', 'node'] as const;
export const SYNC_MODE = ['backfill', 'incremental', 'webhook', 'reconcile', 'csv'] as const;
export const SYNC_RUN_STATUS = ['running', 'succeeded', 'failed', 'held'] as const;
export const JIRA_WRITE_OP = ['comment', 'field-edit', 'transition', 'create-issue'] as const;
export const JIRA_WRITE_STATUS = ['queued', 'sent', 'succeeded', 'failed'] as const;

// ---------------------------------------------------------------------------
// Compile-time drift checks: each line fails `tsc` if a list and its union differ.
// ---------------------------------------------------------------------------

/** `true` only when A and B contain exactly the same string literals. */
type Exact<A extends string, B extends string> = [Exclude<A, B>, Exclude<B, A>] extends [never, never] ? true : false;
type Values<T extends readonly string[]> = T[number];

export const DRIFT_CHECKS = {
  rag: true satisfies Exact<RagStatus, Values<typeof RAG>>,
  activityRisk: true satisfies Exact<ActivityRisk, Values<typeof ACTIVITY_RISK>>,
  route: true satisfies Exact<DeliveryRoute, Values<typeof DELIVERY_ROUTE>>,
  riskTier: true satisfies Exact<RiskTier, Values<typeof RISK_TIER>>,
  severity: true satisfies Exact<Severity, Values<typeof SEVERITY>>,
  provenance: true satisfies Exact<Provenance, Values<typeof PROVENANCE>>,
  template: true satisfies Exact<TemplateId, Values<typeof TEMPLATE>>,
  sourceSystem: true satisfies Exact<SourceSystemId, Values<typeof SOURCE_SYSTEM>>,
  continent: true satisfies Exact<Continent, Values<typeof CONTINENT>>,
  personRole: true satisfies Exact<PersonRole, Values<typeof PERSON_ROLE>>,
  agentId: true satisfies Exact<AgentId, Values<typeof AGENT_ID>>,
  irStatus: true satisfies Exact<InvestmentRequest['status'], Values<typeof IR_STATUS>>,
  pmNodeLevel: true satisfies Exact<PmNodeLevel, Values<typeof PM_NODE_LEVEL>>,
  pdlcStage: true satisfies Exact<PdlcStageId, Values<typeof PDLC_STAGE>>,
  coreRole: true satisfies Exact<CoreRole, Values<typeof CORE_ROLE>>,
  outcomeStatus: true satisfies Exact<Outcome['reportedStatus'], Values<typeof OUTCOME_STATUS>>,
  criterionState: true satisfies Exact<CriterionState, Values<typeof CRITERION_STATE>>,
  workItemType: true satisfies Exact<WorkItemType, Values<typeof WORK_ITEM_TYPE>>,
  statusCategory: true satisfies Exact<StatusCategory, Values<typeof STATUS_CATEGORY>>,
  assigneeType: true satisfies Exact<AssigneeType, Values<typeof ASSIGNEE_TYPE>>,
  evidenceKind: true satisfies Exact<EvidenceKind, Values<typeof EVIDENCE_KIND>>,
  evidenceResult: true satisfies Exact<EvidenceResult, Values<typeof EVIDENCE_RESULT>>,
  raidKind: true satisfies Exact<RaidKind, Values<typeof RAID_KIND>>,
  raidStatus: true satisfies Exact<RaidStatus, Values<typeof RAID_STATUS>>,
  dependencyStatus: true satisfies Exact<DependencyStatus, Values<typeof DEPENDENCY_STATUS>>,
  dependencyOrigin: true satisfies Exact<Dependency['origin'], Values<typeof DEPENDENCY_ORIGIN>>,
  milestoneStatus: true satisfies Exact<Milestone['status'], Values<typeof MILESTONE_STATUS>>,
  pdlcStageStatus: true satisfies Exact<PdlcStageStatus, Values<typeof PDLC_STAGE_STATUS>>,
  reviewState: true satisfies Exact<ReviewState, Values<typeof REVIEW_STATE>>,
  reviewDecision: true satisfies Exact<PdlcReviewDecision['decision'], Values<typeof REVIEW_DECISION>>,
  workProductState: true satisfies Exact<WorkProductState, Values<typeof WORK_PRODUCT_STATE>>,
  moveDirection: true satisfies Exact<PdlcMove['direction'], Values<typeof MOVE_DIRECTION>>,
  actorKind: true satisfies Exact<Actor['kind'], Values<typeof ACTOR_KIND>>,
  entityKind: true satisfies Exact<EntityKind, Values<typeof ENTITY_KIND>>,
  ruleId: true satisfies Exact<RuleId, Values<typeof RULE_ID>>,
  agentRunStatus: true satisfies Exact<AgentRunStatus, Values<typeof AGENT_RUN_STATUS>>,
  agentStepKind: true satisfies Exact<AgentStepKind, Values<typeof AGENT_STEP_KIND>>,
  agentStepStatus: true satisfies Exact<AgentStep['status'], Values<typeof AGENT_STEP_STATUS>>,
  proposalStatus: true satisfies Exact<ProposalStatus, Values<typeof PROPOSAL_STATUS>>,
  approvalDecision: true satisfies Exact<Approval['decision'], Values<typeof APPROVAL_DECISION>>,
  autonomyCeiling: true satisfies Exact<AutonomyCeiling, Values<typeof AUTONOMY_CEILING>>,
  draftKind: true satisfies Exact<DraftKind, Values<typeof DRAFT_KIND>>,
  auditAction: true satisfies Exact<AuditAction, Values<typeof AUDIT_ACTION>>,
} as const;

// ---------------------------------------------------------------------------
// Postgres enum types
// ---------------------------------------------------------------------------

export const ragEnum = core.enum('rag', RAG);
export const activityRiskEnum = core.enum('activity_risk', ACTIVITY_RISK);
export const deliveryRouteEnum = core.enum('delivery_route', DELIVERY_ROUTE);
export const riskTierEnum = core.enum('risk_tier', RISK_TIER);
export const severityEnum = core.enum('severity', SEVERITY);
export const provenanceEnum = core.enum('provenance', PROVENANCE);
export const templateEnum = core.enum('template', TEMPLATE);
export const sourceSystemEnum = core.enum('source_system', SOURCE_SYSTEM);
export const continentEnum = core.enum('continent', CONTINENT);
export const personRoleEnum = core.enum('person_role', PERSON_ROLE);
export const agentIdEnum = core.enum('agent_id', AGENT_ID);
export const irStatusEnum = core.enum('ir_status', IR_STATUS);
export const pmNodeLevelEnum = core.enum('pm_node_level', PM_NODE_LEVEL);
export const pdlcStageEnum = core.enum('pdlc_stage', PDLC_STAGE);
export const coreRoleEnum = core.enum('core_role', CORE_ROLE);
export const outcomeStatusEnum = core.enum('outcome_status', OUTCOME_STATUS);
export const criterionStateEnum = core.enum('criterion_state', CRITERION_STATE);
export const workItemTypeEnum = core.enum('work_item_type', WORK_ITEM_TYPE);
export const statusCategoryEnum = core.enum('status_category', STATUS_CATEGORY);
export const assigneeTypeEnum = core.enum('assignee_type', ASSIGNEE_TYPE);
export const evidenceKindEnum = core.enum('evidence_kind', EVIDENCE_KIND);
export const evidenceResultEnum = core.enum('evidence_result', EVIDENCE_RESULT);
export const raidKindEnum = core.enum('raid_kind', RAID_KIND);
export const raidStatusEnum = core.enum('raid_status', RAID_STATUS);
export const dependencyStatusEnum = core.enum('dependency_status', DEPENDENCY_STATUS);
export const dependencyOriginEnum = core.enum('dependency_origin', DEPENDENCY_ORIGIN);
export const milestoneStatusEnum = core.enum('milestone_status', MILESTONE_STATUS);
export const pdlcStageStatusEnum = core.enum('pdlc_stage_status', PDLC_STAGE_STATUS);
export const reviewStateEnum = core.enum('review_state', REVIEW_STATE);
export const reviewDecisionEnum = core.enum('review_decision', REVIEW_DECISION);
export const workProductStateEnum = core.enum('work_product_state', WORK_PRODUCT_STATE);
export const moveDirectionEnum = core.enum('move_direction', MOVE_DIRECTION);
export const actorKindEnum = core.enum('actor_kind', ACTOR_KIND);
export const entityKindEnum = core.enum('entity_kind', ENTITY_KIND);
export const recordSourceEnum = core.enum('record_source', RECORD_SOURCE);
export const linkTargetEnum = core.enum('link_target', LINK_TARGET);

export const ruleIdEnum = app.enum('rule_id', RULE_ID);
export const agentRunStatusEnum = app.enum('agent_run_status', AGENT_RUN_STATUS);
export const agentStepKindEnum = app.enum('agent_step_kind', AGENT_STEP_KIND);
export const agentStepStatusEnum = app.enum('agent_step_status', AGENT_STEP_STATUS);
export const proposalStatusEnum = app.enum('proposal_status', PROPOSAL_STATUS);
export const approvalDecisionEnum = app.enum('approval_decision', APPROVAL_DECISION);
export const autonomyCeilingEnum = app.enum('autonomy_ceiling', AUTONOMY_CEILING);
export const draftKindEnum = app.enum('draft_kind', DRAFT_KIND);
export const auditActionEnum = app.enum('audit_action', AUDIT_ACTION);
export const jiraWriteOpEnum = app.enum('jira_write_op', JIRA_WRITE_OP);
export const jiraWriteStatusEnum = app.enum('jira_write_status', JIRA_WRITE_STATUS);

export const syncModeEnum = sync.enum('sync_mode', SYNC_MODE);
export const syncRunStatusEnum = sync.enum('sync_run_status', SYNC_RUN_STATUS);
