/**
 * Postgres enums. Each value list lives once, here, as an `as const` array; the
 * `pgEnum` is built from it, and a compile-time check ties the array to the
 * string-literal union in `lib/types.ts` in both directions. Adding a value to a
 * union without updating the array (and generating a migration) fails
 * `npm run typecheck`.
 *
 * All enums live in the `core` Postgres schema (the `sync` tables use some of them).
 */
import { pgSchema } from 'drizzle-orm/pg-core';
import type {
  ActivityRisk,
  Actor,
  AgentId,
  AssigneeType,
  Continent,
  CoreRole,
  CriterionState,
  DeliveryRoute,
  Dependency,
  DependencyStatus,
  EntityKind,
  EvidenceKind,
  EvidenceResult,
  GovernanceMode,
  InvestmentRequest,
  Milestone,
  Outcome,
  PdlcMove,
  PdlcReviewDecision,
  PdlcStageId,
  PdlcStageStatus,
  PersonRole,
  PmNodeLevel,
  PortfolioMeta,
  Provenance,
  RagStatus,
  RaidKind,
  RaidStatus,
  ReviewState,
  RiskTier,
  Severity,
  SourceSystemId,
  StatusCategory,
  TemplateId,
  WorkItemType,
  WorkProductState,
} from '@/lib/types';

export const coreSchema = pgSchema('core');

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const check = <T extends true>() => undefined as unknown as T;

export const RISK_TIER = ['T1', 'T2', 'T3', 'T4'] as const;
check<Same<(typeof RISK_TIER)[number], RiskTier>>();
export const riskTier = coreSchema.enum('risk_tier', RISK_TIER);

export const SEVERITY = ['critical', 'high', 'medium', 'low'] as const;
check<Same<(typeof SEVERITY)[number], Severity>>();
export const severity = coreSchema.enum('severity', SEVERITY);

export const RAG_STATUS = ['red', 'amber', 'green'] as const;
check<Same<(typeof RAG_STATUS)[number], RagStatus>>();
export const ragStatus = coreSchema.enum('rag_status', RAG_STATUS);

export const ACTIVITY_RISK = ['low', 'moderate', 'high'] as const;
check<Same<(typeof ACTIVITY_RISK)[number], ActivityRisk>>();
export const activityRisk = coreSchema.enum('activity_risk', ACTIVITY_RISK);

export const DELIVERY_ROUTE = ['formal', 'standalone'] as const;
check<Same<(typeof DELIVERY_ROUTE)[number], DeliveryRoute>>();
export const deliveryRoute = coreSchema.enum('delivery_route', DELIVERY_ROUTE);

export const PROVENANCE = ['sample', 'computed', 'scripted-agent', 'reported', 'planned', 'simulated'] as const;
check<Same<(typeof PROVENANCE)[number], Provenance>>();
export const provenance = coreSchema.enum('provenance', PROVENANCE);

export const TEMPLATE_ID = ['rapid', 'advanced', 'target'] as const;
check<Same<(typeof TEMPLATE_ID)[number], TemplateId>>();
export const templateId = coreSchema.enum('template_id', TEMPLATE_ID);

export const SOURCE_SYSTEM_ID = ['portfolio-system', 'work-tracker', 'test-harness', 'document-store', 'control-register', 'release-tool', 'in-app'] as const;
check<Same<(typeof SOURCE_SYSTEM_ID)[number], SourceSystemId>>();
export const sourceSystemId = coreSchema.enum('source_system_id', SOURCE_SYSTEM_ID);

export const CONTINENT = ['europe', 'north-america', 'south-america', 'asia', 'africa', 'oceania'] as const;
check<Same<(typeof CONTINENT)[number], Continent>>();
export const continent = coreSchema.enum('continent', CONTINENT);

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
check<Same<(typeof ENTITY_KIND)[number], EntityKind>>();
export const entityKind = coreSchema.enum('entity_kind', ENTITY_KIND);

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
check<Same<(typeof PERSON_ROLE)[number], PersonRole>>();
export const personRole = coreSchema.enum('person_role', PERSON_ROLE);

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
check<Same<(typeof AGENT_ID)[number], AgentId>>();
export const agentId = coreSchema.enum('agent_id', AGENT_ID);

export const PM_NODE_LEVEL = ['initiative', 'programme', 'project'] as const;
check<Same<(typeof PM_NODE_LEVEL)[number], PmNodeLevel>>();
export const pmNodeLevel = coreSchema.enum('pm_node_level', PM_NODE_LEVEL);

export const PDLC_STAGE_ID = ['ideation-requirements', 'design-specifications', 'risk-control-compliance', 'build-test-validate', 'delivery-launch'] as const;
check<Same<(typeof PDLC_STAGE_ID)[number], PdlcStageId>>();
export const pdlcStageId = coreSchema.enum('pdlc_stage_id', PDLC_STAGE_ID);

export const CORE_ROLE = ['product-manager', 'tech-lead', 'risk-lead', 'ux-lead'] as const;
check<Same<(typeof CORE_ROLE)[number], CoreRole>>();
export const coreRole = coreSchema.enum('core_role', CORE_ROLE);

export const GOVERNANCE_MODE = ['standard', 'light'] as const;
check<Same<(typeof GOVERNANCE_MODE)[number], GovernanceMode>>();
export const governanceMode = coreSchema.enum('governance_mode', GOVERNANCE_MODE);

export const CRITERION_STATE = ['open', 'accepted', 'rejected'] as const;
check<Same<(typeof CRITERION_STATE)[number], CriterionState>>();
export const criterionState = coreSchema.enum('criterion_state', CRITERION_STATE);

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
check<Same<(typeof WORK_ITEM_TYPE)[number], WorkItemType>>();
export const workItemType = coreSchema.enum('work_item_type', WORK_ITEM_TYPE);

export const STATUS_CATEGORY = ['to-do', 'in-progress', 'done'] as const;
check<Same<(typeof STATUS_CATEGORY)[number], StatusCategory>>();
export const statusCategory = coreSchema.enum('status_category', STATUS_CATEGORY);

export const ASSIGNEE_TYPE = ['human', 'agent'] as const;
check<Same<(typeof ASSIGNEE_TYPE)[number], AssigneeType>>();
export const assigneeType = coreSchema.enum('assignee_type', ASSIGNEE_TYPE);

export const EVIDENCE_KIND = [
  'requirements-validation',
  'requirements-sign-off',
  'design-review',
  'control-assessment',
  'test-result',
  'business-acceptance',
  'release-checklist',
] as const;
check<Same<(typeof EVIDENCE_KIND)[number], EvidenceKind>>();
export const evidenceKind = coreSchema.enum('evidence_kind', EVIDENCE_KIND);

export const EVIDENCE_RESULT = ['pass', 'conditional', 'fail', 'pending'] as const;
check<Same<(typeof EVIDENCE_RESULT)[number], EvidenceResult>>();
export const evidenceResult = coreSchema.enum('evidence_result', EVIDENCE_RESULT);

export const RAID_KIND = ['risk', 'assumption', 'issue', 'dependency'] as const;
check<Same<(typeof RAID_KIND)[number], RaidKind>>();
export const raidKind = coreSchema.enum('raid_kind', RAID_KIND);

export const RAID_STATUS = ['open', 'mitigating', 'closed'] as const;
check<Same<(typeof RAID_STATUS)[number], RaidStatus>>();
export const raidStatus = coreSchema.enum('raid_status', RAID_STATUS);

export const DEPENDENCY_STATUS = ['on-track', 'at-risk', 'late', 'blocked', 'delivered'] as const;
check<Same<(typeof DEPENDENCY_STATUS)[number], DependencyStatus>>();
export const dependencyStatus = coreSchema.enum('dependency_status', DEPENDENCY_STATUS);

export const PDLC_STAGE_STATUS = ['not-started', 'in-progress', 'in-review', 'approved', 'returned'] as const;
check<Same<(typeof PDLC_STAGE_STATUS)[number], PdlcStageStatus>>();
export const pdlcStageStatus = coreSchema.enum('pdlc_stage_status', PDLC_STAGE_STATUS);

export const REVIEW_STATE = ['not-requested', 'pending', 'approved', 'returned'] as const;
check<Same<(typeof REVIEW_STATE)[number], ReviewState>>();
export const reviewState = coreSchema.enum('review_state', REVIEW_STATE);

export const WORK_PRODUCT_STATE = ['missing', 'drafted', 'complete'] as const;
check<Same<(typeof WORK_PRODUCT_STATE)[number], WorkProductState>>();
export const workProductState = coreSchema.enum('work_product_state', WORK_PRODUCT_STATE);

// ---- Inline unions, named after their field ------------------------------

export const INVESTMENT_REQUEST_STATUS = ['proposed', 'approved', 'in-delivery', 'closed'] as const;
check<Same<(typeof INVESTMENT_REQUEST_STATUS)[number], InvestmentRequest['status']>>();
export const investmentRequestStatus = coreSchema.enum('investment_request_status', INVESTMENT_REQUEST_STATUS);

export const OUTCOME_REPORTED_STATUS = ['on-track', 'at-risk', 'off-track', 'complete'] as const;
check<Same<(typeof OUTCOME_REPORTED_STATUS)[number], NonNullable<Outcome['reportedStatus']>>>();
export const outcomeReportedStatus = coreSchema.enum('outcome_reported_status', OUTCOME_REPORTED_STATUS);

export const MILESTONE_STATUS = ['planned', 'met', 'missed'] as const;
check<Same<(typeof MILESTONE_STATUS)[number], Milestone['status']>>();
export const milestoneStatus = coreSchema.enum('milestone_status', MILESTONE_STATUS);

export const DEPENDENCY_ORIGIN = ['reported', 'agent-proposed'] as const;
check<Same<(typeof DEPENDENCY_ORIGIN)[number], Dependency['origin']>>();
export const dependencyOrigin = coreSchema.enum('dependency_origin', DEPENDENCY_ORIGIN);

export const REVIEW_DECISION = ['approved', 'returned'] as const;
check<Same<(typeof REVIEW_DECISION)[number], PdlcReviewDecision['decision']>>();
export const reviewDecision = coreSchema.enum('review_decision', REVIEW_DECISION);

export const MOVE_DIRECTION = ['forward', 'back'] as const;
check<Same<(typeof MOVE_DIRECTION)[number], PdlcMove['direction']>>();
export const moveDirection = coreSchema.enum('move_direction', MOVE_DIRECTION);

export const ACTOR_KIND = ['human', 'agent', 'system'] as const;
check<Same<(typeof ACTOR_KIND)[number], Actor['kind']>>();
export const actorKind = coreSchema.enum('actor_kind', ACTOR_KIND);

export const META_SOURCE_KIND = ['synthetic', 'stub', 'jira'] as const;
check<Same<(typeof META_SOURCE_KIND)[number], PortfolioMeta['sourceKind']>>();
export const metaSourceKind = coreSchema.enum('meta_source_kind', META_SOURCE_KIND);

// ---- Database-only enums (no TypeScript union in lib/types.ts) -----------

export const ROW_SOURCE = ['synthetic', 'jira', 'portfolio-csv'] as const;
export const rowSource = coreSchema.enum('row_source', ROW_SOURCE);

export const SYNC_STATUS = ['running', 'succeeded', 'failed', 'paused', 'rejected'] as const;
export const syncStatus = coreSchema.enum('sync_status', SYNC_STATUS);

export const SYNC_MODE = ['seed', 'backfill', 'incremental', 'reconcile', 'import'] as const;
export const syncMode = coreSchema.enum('sync_mode', SYNC_MODE);

/** Every database enum with its TypeScript value list, for the `pg_enum` contract test. */
export const ALL_ENUMS: ReadonlyArray<{ name: string; values: readonly string[] }> = [
  riskTier,
  severity,
  ragStatus,
  activityRisk,
  deliveryRoute,
  provenance,
  templateId,
  sourceSystemId,
  continent,
  entityKind,
  personRole,
  agentId,
  pmNodeLevel,
  pdlcStageId,
  coreRole,
  governanceMode,
  criterionState,
  workItemType,
  statusCategory,
  assigneeType,
  evidenceKind,
  evidenceResult,
  raidKind,
  raidStatus,
  dependencyStatus,
  pdlcStageStatus,
  reviewState,
  workProductState,
  investmentRequestStatus,
  outcomeReportedStatus,
  milestoneStatus,
  dependencyOrigin,
  reviewDecision,
  moveDirection,
  actorKind,
  metaSourceKind,
  rowSource,
  syncStatus,
  syncMode,
].map((e) => ({ name: e.enumName, values: e.enumValues }));
