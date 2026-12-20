/**
 * The Jira Cloud template ("PM Simplification") as typed data: phase 0 of the
 * Jira Cloud data model spec. One definition drives three things:
 *
 *   1. the admin build guide (`npm run jira:template -- guide`),
 *   2. the sandbox check that is phase 0's gate (`npm run jira:template -- verify`),
 *   3. later, the sync's field and status maps (phase 2 reads the same names).
 *
 * Names here are the generic defaults. Nothing firm-internal belongs in this
 * file: it is committed to a public repository. Stage names, review order and
 * review roles come from `lib/config/pdlc.ts`, and select options come from the
 * unions in `lib/types.ts`, so the template cannot drift from the app.
 *
 * This file imports nothing at runtime except `lib/config/pdlc.ts`, so the
 * Node script can load it without the app's terminology layer.
 */
import { CORE_ROLES, GATE_ROLE, PDLC_STAGES } from '@/lib/config/pdlc';
import type {
  ActivityRisk,
  AssigneeType,
  CoreRole,
  EvidenceKind,
  EvidenceResult,
  GovernanceMode,
  PdlcStageId,
  RagStatus,
  RaidKind,
  RiskTier,
  Severity,
  SourceSystemId,
  StatusCategory,
  TemplateId,
} from '@/lib/types';

export const TEMPLATE_NAME = 'PM Simplification';
export const TEMPLATE_VERSION = '0.3.0';

// ---------------------------------------------------------------------------
// Issue types and hierarchy
// ---------------------------------------------------------------------------

/** Jira hierarchy levels, as `GET /rest/api/3/issuetype` reports them (`hierarchyLevel`). */
export type JiraLevel = 3 | 2 | 1 | 0 | -1;

export const LEVEL_NAMES: Record<JiraLevel, string> = {
  3: 'Theme level (custom, above Initiative)',
  2: 'Initiative level (custom, above Epic)',
  1: 'Epic level',
  0: 'Story level',
  [-1]: 'Sub-task level',
};

export type IssueTypeId =
  | 'theme'
  | 'initiative'
  | 'tech-deliverable'
  | 'epic'
  | 'story'
  | 'new-feature'
  | 'task'
  | 'bug'
  | 'improvement'
  | 'spike'
  | 'production-issue'
  | 'outcome'
  | 'raid'
  | 'dependency'
  | 'milestone'
  | 'evidence'
  | 'pdlc-review'
  | 'work-product'
  | 'sub-task'
  | 'acceptance-criterion';

export interface IssueTypeDefinition {
  id: IssueTypeId;
  /** Name in Jira. The sync matches on this name. */
  name: string;
  level: JiraLevel;
  /** Already in a standard Jira Cloud site; reuse it rather than create a second. */
  standard: boolean;
  /** Which issue types may be its parent. Empty: top of the tree. */
  parents: IssueTypeId[];
  /** The domain record it becomes in `PortfolioData`. */
  mapsTo: string;
  purpose: string;
}

export const ISSUE_TYPES: readonly IssueTypeDefinition[] = [
  { id: 'theme', name: 'Theme', level: 3, standard: false, parents: [], mapsTo: 'PmNode (level initiative)', purpose: 'Optional top-level grouping.' },
  { id: 'initiative', name: 'Initiative', level: 2, standard: false, parents: ['theme'], mapsTo: 'PmNode (level programme or project)', purpose: 'Programme or project that groups Tech Deliverables.' },
  { id: 'tech-deliverable', name: 'Tech Deliverable', level: 1, standard: false, parents: ['initiative'], mapsTo: 'TechDeliverable', purpose: 'The deliverable. Carries the Deliverable ID, the Core Four and the five PDLC stages as its workflow.' },
  { id: 'epic', name: 'Epic', level: 1, standard: true, parents: ['initiative'], mapsTo: 'Epic key on TechDeliverable.epicKeys; WorkItem', purpose: 'A body of work. Joined to one Tech Deliverable by carrying its Deliverable ID.' },
  { id: 'story', name: 'Story', level: 0, standard: true, parents: ['epic', 'tech-deliverable'], mapsTo: 'WorkItem', purpose: 'Delivery work.' },
  { id: 'new-feature', name: 'New Feature', level: 0, standard: false, parents: ['epic', 'tech-deliverable'], mapsTo: 'WorkItem', purpose: 'Delivery work that adds a capability.' },
  { id: 'task', name: 'Task', level: 0, standard: true, parents: ['epic', 'tech-deliverable'], mapsTo: 'WorkItem', purpose: 'Bounded work that is not a story.' },
  { id: 'bug', name: 'Bug', level: 0, standard: true, parents: ['epic', 'tech-deliverable'], mapsTo: 'WorkItem', purpose: 'A defect found before production.' },
  { id: 'improvement', name: 'Improvement', level: 0, standard: false, parents: ['epic', 'tech-deliverable'], mapsTo: 'WorkItem', purpose: 'A change to something that already works.' },
  { id: 'spike', name: 'Spike', level: 0, standard: false, parents: ['epic', 'tech-deliverable'], mapsTo: 'WorkItem', purpose: 'Time-boxed investigation.' },
  { id: 'production-issue', name: 'Production Issue', level: 0, standard: false, parents: ['epic', 'tech-deliverable'], mapsTo: 'WorkItem', purpose: 'A defect found in production.' },
  { id: 'outcome', name: 'Outcome', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'Outcome', purpose: 'What the deliverable must achieve. Work points at it through the Outcome ID field.' },
  { id: 'raid', name: 'RAID', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'RaidItem', purpose: 'Risk, assumption, issue or dependency note.' },
  { id: 'dependency', name: 'Dependency', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'Dependency', purpose: 'Something one deliverable provides and another needs by a date.' },
  { id: 'milestone', name: 'Milestone', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'Milestone', purpose: 'A dated point, regulatory or not, delivered by outcomes and work.' },
  { id: 'evidence', name: 'Evidence', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'Evidence', purpose: 'A test result, review or checklist. Created by integrations only.' },
  { id: 'pdlc-review', name: 'PDLC Review', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'PdlcReviewDecision', purpose: 'One Core Four role\'s decision at one stage. Created by automation, in the stage\'s order.' },
  { id: 'work-product', name: 'Work Product', level: 0, standard: false, parents: ['tech-deliverable'], mapsTo: 'PdlcWorkProductState', purpose: 'A document or record a PDLC stage expects, with an owner (the Assignee), a status and a link to where it lives. Created by people.' },
  { id: 'sub-task', name: 'Sub-task', level: -1, standard: true, parents: ['story', 'new-feature', 'task', 'bug', 'improvement', 'spike', 'production-issue'], mapsTo: 'WorkItem', purpose: 'Team-level breakdown.' },
  { id: 'acceptance-criterion', name: 'Acceptance Criterion', level: -1, standard: false, parents: ['outcome'], mapsTo: 'AcceptanceCriterion', purpose: 'One testable criterion of an Outcome, accepted by a named person.' },
];

/** Work-item types the engine counts as delivery work (`WorkItem` rows). */
export const WORK_ITEM_TYPES: readonly IssueTypeId[] = ['epic', 'story', 'new-feature', 'task', 'bug', 'improvement', 'spike', 'production-issue', 'sub-task'];

export const STORY_LEVEL_WORK: readonly IssueTypeId[] = ['story', 'new-feature', 'task', 'bug', 'improvement', 'spike', 'production-issue'];

// ---------------------------------------------------------------------------
// Custom fields
// ---------------------------------------------------------------------------

export type FieldKind = 'short-text' | 'paragraph' | 'select' | 'checkbox' | 'number' | 'date' | 'date-time' | 'user' | 'url' | 'issue-picker';

/** Jira's `schema.custom` key for each kind, as `GET /rest/api/3/field` reports it. */
export const FIELD_KIND_SCHEMA: Record<FieldKind, string[]> = {
  'short-text': ['com.atlassian.jira.plugin.system.customfieldtypes:textfield'],
  paragraph: ['com.atlassian.jira.plugin.system.customfieldtypes:textarea'],
  select: ['com.atlassian.jira.plugin.system.customfieldtypes:select'],
  checkbox: ['com.atlassian.jira.plugin.system.customfieldtypes:multicheckboxes'],
  number: ['com.atlassian.jira.plugin.system.customfieldtypes:float'],
  date: ['com.atlassian.jira.plugin.system.customfieldtypes:datepicker'],
  'date-time': ['com.atlassian.jira.plugin.system.customfieldtypes:datetime'],
  user: ['com.atlassian.jira.plugin.system.customfieldtypes:userpicker'],
  url: ['com.atlassian.jira.plugin.system.customfieldtypes:url'],
  // Jira Cloud has no native issue picker; a single-issue picker comes from an app,
  // so the check accepts a short-text key as the fallback (see FIELD_NOTES).
  'issue-picker': ['com.atlassian.jira.plugin.system.customfieldtypes:textfield'],
};

export const FIELD_KIND_LABEL: Record<FieldKind, string> = {
  'short-text': 'Short text (single line)',
  paragraph: 'Paragraph (multi-line)',
  select: 'Select list (single choice)',
  checkbox: 'Checkboxes (one option)',
  number: 'Number',
  date: 'Date picker',
  'date-time': 'Date time picker',
  user: 'User picker (single user)',
  url: 'URL',
  'issue-picker': 'Short text holding an issue key',
};

/** Who may write a field. Drives which screens it goes on. */
export type FieldWriter =
  | 'people'
  /** Set only by Jira Automation; on no create or edit screen. */
  | 'automation'
  /** Set only by an integration service account (CI, release tool). */
  | 'integration'
  /** Set only by the portfolio feed; read-only in Jira. */
  | 'portfolio-feed'
  /** Asked for on a transition screen only. */
  | 'transition';

export interface FieldDefinition {
  /** Logical name, used by the sync's field map (`lib/config/jira.ts`, phase 2). */
  key: string;
  /** Field name in Jira. The sync resolves the id from this name. */
  name: string;
  kind: FieldKind;
  /** Issue types in the field's context. */
  on: IssueTypeId[];
  options?: readonly string[];
  /** Regular expression the value must match, when validated. */
  pattern?: string;
  writer: FieldWriter;
  mapsTo: string;
  description: string;
}

// Option lists come from the type unions. `satisfies Record<Union, …>` makes the
// compiler fail if a union gains or loses a value and this list does not follow.
const RISK_TIER_OPTIONS = { T1: 'T1', T2: 'T2', T3: 'T3', T4: 'T4' } satisfies Record<RiskTier, string>;
const TEMPLATE_OPTIONS = { rapid: 'rapid', advanced: 'advanced', target: 'target' } satisfies Record<TemplateId, string>;
const ACTIVITY_RISK_OPTIONS = { low: 'low', moderate: 'moderate', high: 'high' } satisfies Record<ActivityRisk, string>;
const RAG_OPTIONS = { red: 'red', amber: 'amber', green: 'green' } satisfies Record<RagStatus, string>;
const ASSIGNEE_TYPE_OPTIONS = { human: 'human', agent: 'agent' } satisfies Record<AssigneeType, string>;
const EVIDENCE_KIND_OPTIONS = {
  'requirements-validation': 'requirements-validation',
  'requirements-sign-off': 'requirements-sign-off',
  'design-review': 'design-review',
  'control-assessment': 'control-assessment',
  'test-result': 'test-result',
  'business-acceptance': 'business-acceptance',
  'release-checklist': 'release-checklist',
} satisfies Record<EvidenceKind, string>;
const EVIDENCE_RESULT_OPTIONS = { pass: 'pass', conditional: 'conditional', fail: 'fail', pending: 'pending' } satisfies Record<EvidenceResult, string>;
const SOURCE_SYSTEM_OPTIONS = {
  'portfolio-system': 'portfolio-system',
  'work-tracker': 'work-tracker',
  'test-harness': 'test-harness',
  'document-store': 'document-store',
  'control-register': 'control-register',
  'release-tool': 'release-tool',
  'in-app': 'in-app',
} satisfies Record<SourceSystemId, string>;
const RAID_KIND_OPTIONS = { risk: 'risk', assumption: 'assumption', issue: 'issue', dependency: 'dependency' } satisfies Record<RaidKind, string>;
const SEVERITY_OPTIONS = { critical: 'critical', high: 'high', medium: 'medium', low: 'low' } satisfies Record<Severity, string>;
const OUTCOME_STATUS_OPTIONS = ['on-track', 'at-risk', 'off-track', 'complete'] as const;
const GOVERNANCE_MODE_OPTIONS = { standard: 'standard', light: 'light' } satisfies Record<GovernanceMode, string>;

/** Labels of the Core Four as Jira user fields. Generic on purpose (no internal role names). */
export const CORE_ROLE_FIELD_NAMES = {
  'product-manager': 'Product Manager',
  'tech-lead': 'Tech Lead',
  'risk-lead': 'Risk Lead',
  'ux-lead': 'UX Design Lead',
} satisfies Record<CoreRole, string>;

const STAGE_OPTIONS = PDLC_STAGES.map((s) => s.name);
const WORK_PRODUCT_OPTIONS = PDLC_STAGES.flatMap((s) => s.workProducts.map((wp) => wp.label));

export const CUSTOM_FIELDS: readonly FieldDefinition[] = [
  // Joins
  { key: 'deliverableId', name: 'Deliverable ID', kind: 'short-text', on: ['tech-deliverable', 'epic'], pattern: '^TD-\\d+$', writer: 'people', mapsTo: 'TechDeliverable.ref; Epic join', description: 'TD-number. Required on a Tech Deliverable; an Epic carries its deliverable\'s ID to join it.' },
  { key: 'outcomeId', name: 'Outcome ID', kind: 'issue-picker', on: [...STORY_LEVEL_WORK], writer: 'people', mapsTo: 'WorkItem.outcomeId', description: 'Key of the Outcome this work serves. May point across Epics of the same deliverable.' },
  // Deliverable
  { key: 'template', name: 'Template', kind: 'select', on: ['tech-deliverable'], options: Object.values(TEMPLATE_OPTIONS), writer: 'people', mapsTo: 'TechDeliverable.template', description: 'Which template profile the deliverable runs on.' },
  { key: 'riskTier', name: 'Risk Tier', kind: 'select', on: ['tech-deliverable', 'epic', ...STORY_LEVEL_WORK], options: Object.values(RISK_TIER_OPTIONS), writer: 'people', mapsTo: 'riskTier', description: 'T1 to T4. Sets the evidence required and the agent autonomy ceiling.' },
  { key: 'activityRisk', name: 'Activity Risk', kind: 'select', on: ['initiative', 'tech-deliverable'], options: Object.values(ACTIVITY_RISK_OPTIONS), writer: 'people', mapsTo: 'InvestmentRequest.activityRisk', description: 'Low takes the standalone route; moderate and high the formal route.' },
  { key: 'reportedRag', name: 'Reported RAG', kind: 'select', on: ['tech-deliverable', 'initiative'], options: Object.values(RAG_OPTIONS), writer: 'portfolio-feed', mapsTo: 'reportedRag', description: 'Reported status from the portfolio feed. Read-only in Jira; never edited by people or the app.' },
  { key: 'ragCommentary', name: 'RAG Commentary', kind: 'paragraph', on: ['tech-deliverable'], writer: 'people', mapsTo: 'reportedCommentary', description: 'The words behind the reported status.' },
  { key: 'forecastEnd', name: 'Forecast End', kind: 'date', on: ['tech-deliverable'], writer: 'people', mapsTo: 'reportedForecastEnd', description: 'Reported forecast completion.' },
  ...CORE_ROLES.map(
    (role): FieldDefinition => ({
      key: `core.${role}`,
      name: CORE_ROLE_FIELD_NAMES[role],
      kind: 'user',
      on: ['tech-deliverable'],
      writer: 'people',
      mapsTo: `TechDeliverable.coreTeam['${role}'] (joinedAt from the field's change history)`,
      description:
        role === GATE_ROLE
          ? 'Core Four seat. Decides the go / no-go at every stage gate, always last.'
          : 'Core Four seat. One person may hold two seats and then decides each review in turn.',
    }),
  ),
  { key: 'governanceMode', name: 'Governance Mode', kind: 'select', on: ['tech-deliverable'], options: Object.values(GOVERNANCE_MODE_OPTIONS), writer: 'people', mapsTo: "TechDeliverable.governance.mode (setById and setOn from the field's change history)", description: 'Set by the Product Manager, advised by the Risk Lead. Light is relaxed: rule R17 flags it on T3 and T4.' },
  { key: 'governanceModeAdvice', name: 'Governance Mode Advice', kind: 'select', on: ['tech-deliverable'], options: Object.values(GOVERNANCE_MODE_OPTIONS), writer: 'people', mapsTo: "TechDeliverable.governance.advice (personId and on from the field's change history)", description: "The Risk Lead's advice on the governance mode." },
  { key: 'stageGate', name: 'Stage Gate Cleared', kind: 'select', on: ['tech-deliverable'], options: STAGE_OPTIONS, writer: 'automation', mapsTo: 'Not read; enforces the gate in Jira', description: 'Set by automation when the Product Manager approves the current stage; cleared on every stage change. Forward moves require it.' },
  // People and agents on work
  { key: 'pod', name: 'Pod', kind: 'select', on: ['epic', ...STORY_LEVEL_WORK], options: [], writer: 'people', mapsTo: 'podId (hub from the pod table)', description: 'The team that owns the work. Options are your pods; the sync maps each to a hub.' },
  { key: 'assigneeType', name: 'Assignee Type', kind: 'select', on: [...STORY_LEVEL_WORK, 'sub-task'], options: Object.values(ASSIGNEE_TYPE_OPTIONS), writer: 'people', mapsTo: 'assigneeType', description: 'Human or agent. Empty falls back to the assignee\'s account type.' },
  { key: 'agentId', name: 'Agent ID', kind: 'short-text', on: [...STORY_LEVEL_WORK, 'sub-task'], pattern: '^[a-z][a-z0-9-]{2,63}$', writer: 'people', mapsTo: 'assigneeId when the assignee is an agent', description: 'Identifier from the agent register.' },
  { key: 'humanReviewer', name: 'Human Reviewer', kind: 'user', on: [...STORY_LEVEL_WORK, 'sub-task'], writer: 'people', mapsTo: 'reviewerId', description: 'The named person accountable for agent-assigned work.' },
  // Outcomes and acceptance
  { key: 'weight', name: 'Weight', kind: 'number', on: ['outcome'], writer: 'people', mapsTo: 'Outcome.weight', description: 'Relative weight of the outcome in its deliverable.' },
  { key: 'outcomeStatus', name: 'Outcome Status', kind: 'select', on: ['outcome'], options: OUTCOME_STATUS_OPTIONS, writer: 'people', mapsTo: 'Outcome.reportedStatus', description: 'Reported status of the outcome.' },
  { key: 'mandatory', name: 'Mandatory', kind: 'checkbox', on: ['acceptance-criterion'], options: ['Mandatory'], writer: 'people', mapsTo: 'AcceptanceCriterion.mandatory', description: 'Ticked when the outcome cannot be accepted without this criterion.' },
  { key: 'acceptedBy', name: 'Accepted By', kind: 'user', on: ['acceptance-criterion'], writer: 'automation', mapsTo: 'acceptedById', description: 'Set by automation to the person who accepted. Never an agent account.' },
  { key: 'rejectionReason', name: 'Rejection Reason', kind: 'paragraph', on: ['acceptance-criterion'], writer: 'transition', mapsTo: 'rejectionReason', description: 'Asked for on the Reject transition.' },
  // PDLC reviews
  { key: 'reviewRole', name: 'Review Role', kind: 'select', on: ['pdlc-review'], options: CORE_ROLES.map((r) => CORE_ROLE_FIELD_NAMES[r]), writer: 'automation', mapsTo: 'PdlcReviewDecision.roleId', description: 'Which Core Four role decides this review.' },
  { key: 'pdlcStage', name: 'PDLC Stage', kind: 'select', on: ['pdlc-review', 'evidence'], options: STAGE_OPTIONS, writer: 'automation', mapsTo: 'stageId', description: 'The stage a review or evidence item belongs to.' },
  { key: 'returnReason', name: 'Return Reason', kind: 'paragraph', on: ['pdlc-review', 'tech-deliverable'], writer: 'transition', mapsTo: 'PdlcReviewDecision.reason; PdlcMove.reason', description: 'Asked for when a review is returned or a deliverable moves back a stage.' },
  // Evidence
  { key: 'evidenceKind', name: 'Evidence Kind', kind: 'select', on: ['evidence'], options: Object.values(EVIDENCE_KIND_OPTIONS), writer: 'integration', mapsTo: 'Evidence.kind', description: 'What kind of evidence this is.' },
  { key: 'evidenceResult', name: 'Evidence Result', kind: 'select', on: ['evidence'], options: Object.values(EVIDENCE_RESULT_OPTIONS), writer: 'integration', mapsTo: 'Evidence.result', description: 'Pass, conditional pass, fail or pending.' },
  { key: 'evidenceConditions', name: 'Evidence Conditions', kind: 'paragraph', on: ['evidence'], writer: 'people', mapsTo: 'Evidence.conditions', description: 'The conditions of a conditional pass. Required when Evidence Result is conditional.' },
  { key: 'sourceSystem', name: 'Source System', kind: 'select', on: ['evidence'], options: Object.values(SOURCE_SYSTEM_OPTIONS), writer: 'integration', mapsTo: 'Evidence.source', description: 'The system the evidence came from.' },
  { key: 'sourceRef', name: 'Source Reference', kind: 'short-text', on: ['evidence'], writer: 'integration', mapsTo: 'Evidence.sourceRef', description: 'Identifier in the source system, such as a test run id.' },
  { key: 'observedAt', name: 'Observed At', kind: 'date-time', on: ['evidence'], writer: 'integration', mapsTo: 'Evidence.observedAt', description: 'When the source observed the result.' },
  // RAID, dependencies, milestones
  { key: 'raidKind', name: 'RAID Kind', kind: 'select', on: ['raid'], options: Object.values(RAID_KIND_OPTIONS), writer: 'people', mapsTo: 'RaidItem.kind', description: 'Risk, assumption, issue or dependency.' },
  { key: 'severity', name: 'Severity', kind: 'select', on: ['raid', 'dependency'], options: Object.values(SEVERITY_OPTIONS), writer: 'people', mapsTo: 'severity', description: 'Critical to low.' },
  { key: 'needBy', name: 'Need By', kind: 'date', on: ['dependency'], writer: 'people', mapsTo: 'Dependency.needBy', description: 'When the receiving deliverable needs it.' },
  { key: 'committed', name: 'Committed', kind: 'date', on: ['dependency'], writer: 'people', mapsTo: 'Dependency.committed', description: 'The date the providing deliverable has committed to.' },
  { key: 'critical', name: 'Critical', kind: 'checkbox', on: ['dependency'], options: ['Critical'], writer: 'people', mapsTo: 'Dependency.critical', description: 'Ticked when the dependency is on the critical path.' },
  { key: 'regulatory', name: 'Regulatory', kind: 'checkbox', on: ['milestone'], options: ['Regulatory'], writer: 'people', mapsTo: 'Milestone.regulatory', description: 'Ticked for a regulatory milestone.' },
  // Work products. No PDLC Stage field: the type already decides the stage.
  { key: 'workProductType', name: 'Work Product Type', kind: 'select', on: ['work-product'], options: WORK_PRODUCT_OPTIONS, writer: 'people', mapsTo: 'PdlcWorkProductState.id', description: 'Which expected work product this is. Decides the PDLC stage it belongs to.' },
  { key: 'documentLink', name: 'Document Link', kind: 'url', on: ['work-product'], writer: 'people', mapsTo: 'PdlcWorkProductState.ref', description: 'Web address of the document, board or repository.' },
];

/** System fields the sync reads. Already in every site; listed so the guide puts them on screens. */
export const SYSTEM_FIELDS = [
  { name: 'Start date', mapsTo: 'plannedStart', note: 'Built-in in sites with Plans; otherwise create it as a Date picker.' },
  { name: 'Due date', mapsTo: 'plannedEnd, due; RAID mitigation due' },
  { name: 'Story point estimate', mapsTo: 'WorkItem.points', note: 'Named "Story Points" in some sites. The sync accepts either.' },
  { name: 'Sprint', mapsTo: 'WorkItem.sprintId' },
  { name: 'Assignee', mapsTo: 'assigneeId; RAID owner; review decider', note: 'Also the owner of a Work Product.' },
];

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

/** How a rule is enforced, so the admin knows what to build and what to test. */
export type Enforcement =
  /** A transition validator: Jira refuses the move. */
  | 'validator'
  /** A transition condition: the button is not shown. */
  | 'condition'
  /** A screen on the transition asks for the field and the validator requires it. */
  | 'transition-screen'
  /** Jira Automation reacts after the event, reverts it and comments. It cannot block. */
  | 'automation'
  /** Enforced by the shape of the workflow: the transition does not exist. */
  | 'structure';

export interface WorkflowStatus {
  name: string;
  category: StatusCategory;
  /** Domain value the sync maps this status to, where the domain has one. */
  mapsTo?: string;
}

export interface Rule {
  enforcement: Enforcement;
  text: string;
}

export interface WorkflowTransition {
  name: string;
  from: string;
  to: string;
  rules: Rule[];
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  issueTypes: IssueTypeId[];
  statuses: WorkflowStatus[];
  transitions: WorkflowTransition[];
  /** Rules on the Create transition. */
  createRules?: Rule[];
  /** No transition may be global (from any status). */
  noGlobalTransitions: boolean;
}

const pdlcStatuses: WorkflowStatus[] = [
  ...PDLC_STAGES.map((s, i): WorkflowStatus => ({ name: s.name, category: i === 0 ? 'to-do' : 'in-progress', mapsTo: `PdlcStageId '${s.id}'` })),
  { name: 'Closed', category: 'done', mapsTo: 'Run complete' },
];

const pdlcTransitions: WorkflowTransition[] = PDLC_STAGES.flatMap((stage, i): WorkflowTransition[] => {
  const next = PDLC_STAGES[i + 1];
  const forward: WorkflowTransition = {
    name: next ? `Advance to ${next.shortName}` : 'Close',
    from: stage.name,
    to: next ? next.name : 'Closed',
    rules: [
      { enforcement: 'validator', text: `Field required: Stage Gate Cleared. Automation sets it only when the ${CORE_ROLE_FIELD_NAMES[GATE_ROLE]} approves the ${stage.shortName} gate, after ${stage.reviews.filter((r) => r !== GATE_ROLE).map((r) => CORE_ROLE_FIELD_NAMES[r]).join(' and ')}.` },
      ...(i === 0
        ? [{ enforcement: 'validator' as const, text: `Fields required: ${CORE_ROLES.map((r) => CORE_ROLE_FIELD_NAMES[r]).join(', ')}. All four Core Four seats are named before the deliverable leaves the first stage (rules R15 and R16).` }]
        : []),
    ],
  };
  const back: WorkflowTransition[] =
    i > 0
      ? [
          {
            name: `Return to ${PDLC_STAGES[i - 1]!.shortName}`,
            from: stage.name,
            to: PDLC_STAGES[i - 1]!.name,
            rules: [{ enforcement: 'transition-screen', text: 'Return Reason is asked for and required.' }],
          },
        ]
      : [];
  return [forward, ...back];
});

export const WORKFLOWS: readonly WorkflowDefinition[] = [
  {
    id: 'pdlc',
    name: 'PDLC',
    issueTypes: ['tech-deliverable'],
    statuses: pdlcStatuses,
    transitions: pdlcTransitions,
    createRules: [
      { enforcement: 'validator', text: 'Field required: Deliverable ID.' },
      { enforcement: 'validator', text: 'Regular expression check: Deliverable ID matches ^TD-\\d+$.' },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'outcome',
    name: 'Outcome',
    issueTypes: ['outcome'],
    statuses: [
      { name: 'Defined', category: 'to-do' },
      { name: 'In delivery', category: 'in-progress' },
      { name: 'Awaiting acceptance', category: 'in-progress' },
      { name: 'Accepted', category: 'done' },
    ],
    transitions: [
      { name: 'Start delivery', from: 'Defined', to: 'In delivery', rules: [] },
      { name: 'Request acceptance', from: 'In delivery', to: 'Awaiting acceptance', rules: [] },
      { name: 'Back to delivery', from: 'Awaiting acceptance', to: 'In delivery', rules: [] },
      { name: 'Accept', from: 'Awaiting acceptance', to: 'Accepted', rules: [{ enforcement: 'automation', text: 'If any mandatory Acceptance Criterion under the outcome is not Accepted, move it back to Awaiting acceptance and comment.' }] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'criterion',
    name: 'Criterion',
    issueTypes: ['acceptance-criterion'],
    statuses: [
      { name: 'Open', category: 'to-do', mapsTo: "CriterionState 'open'" },
      { name: 'Accepted', category: 'done', mapsTo: "CriterionState 'accepted'" },
      { name: 'Rejected', category: 'done', mapsTo: "CriterionState 'rejected'" },
    ],
    transitions: [
      { name: 'Accept', from: 'Open', to: 'Accepted', rules: [{ enforcement: 'automation', text: 'Set Accepted By to the person who moved it. If that account is an app (agent) account, move it back to Open, clear Accepted By and comment.' }] },
      { name: 'Reject', from: 'Open', to: 'Rejected', rules: [{ enforcement: 'transition-screen', text: 'Rejection Reason is asked for and required.' }] },
      { name: 'Reopen', from: 'Rejected', to: 'Open', rules: [] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'delivery',
    name: 'Delivery',
    issueTypes: ['story', 'new-feature', 'improvement'],
    statuses: [
      { name: 'To do', category: 'to-do' },
      { name: 'In progress', category: 'in-progress' },
      { name: 'In review', category: 'in-progress' },
      { name: 'In test', category: 'in-progress' },
      { name: 'Done', category: 'done' },
    ],
    transitions: [
      { name: 'Start', from: 'To do', to: 'In progress', rules: [{ enforcement: 'validator', text: 'Field required: Outcome ID.' }] },
      { name: 'Submit for review', from: 'In progress', to: 'In review', rules: [] },
      { name: 'Start test', from: 'In review', to: 'In test', rules: [] },
      { name: 'Rework', from: 'In review', to: 'In progress', rules: [] },
      { name: 'Fail test', from: 'In test', to: 'In progress', rules: [] },
      { name: 'Done', from: 'In test', to: 'Done', rules: [{ enforcement: 'automation', text: 'At Risk Tier T2, T3 or T4: if no linked Evidence item has Evidence Result pass, move it back to In test and comment.' }] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'task',
    name: 'Task',
    issueTypes: ['theme', 'initiative', 'epic', 'task', 'spike', 'sub-task'],
    statuses: [
      { name: 'To do', category: 'to-do' },
      { name: 'In progress', category: 'in-progress' },
      { name: 'Done', category: 'done' },
    ],
    transitions: [
      { name: 'Start', from: 'To do', to: 'In progress', rules: [] },
      { name: 'Done', from: 'In progress', to: 'Done', rules: [] },
      { name: 'Reopen', from: 'Done', to: 'In progress', rules: [] },
    ],
    noGlobalTransitions: false,
  },
  {
    id: 'defect',
    name: 'Defect',
    issueTypes: ['bug', 'production-issue'],
    statuses: [
      { name: 'Raised', category: 'to-do' },
      { name: 'Triaged', category: 'to-do' },
      { name: 'Fixing', category: 'in-progress' },
      { name: 'Verified', category: 'in-progress' },
      { name: 'Closed', category: 'done' },
    ],
    transitions: [
      { name: 'Triage', from: 'Raised', to: 'Triaged', rules: [] },
      { name: 'Start fix', from: 'Triaged', to: 'Fixing', rules: [] },
      { name: 'Verify', from: 'Fixing', to: 'Verified', rules: [] },
      { name: 'Fix failed', from: 'Verified', to: 'Fixing', rules: [] },
      { name: 'Close', from: 'Verified', to: 'Closed', rules: [{ enforcement: 'automation', text: 'If no linked Evidence item of kind test-result has Evidence Result pass, move it back to Verified and comment.' }] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'risk',
    name: 'Risk',
    issueTypes: ['raid'],
    statuses: [
      { name: 'Identified', category: 'to-do', mapsTo: "RaidStatus 'open'" },
      { name: 'Assessed', category: 'in-progress', mapsTo: "RaidStatus 'open'" },
      { name: 'Mitigating', category: 'in-progress', mapsTo: "RaidStatus 'mitigating'" },
      { name: 'Closed', category: 'done', mapsTo: "RaidStatus 'closed'" },
    ],
    transitions: [
      { name: 'Assess', from: 'Identified', to: 'Assessed', rules: [{ enforcement: 'validator', text: 'Fields required: Assignee (the owner) and Severity.' }] },
      { name: 'Start mitigation', from: 'Assessed', to: 'Mitigating', rules: [{ enforcement: 'validator', text: 'Field required: Due date (the mitigation due date).' }] },
      { name: 'Close', from: 'Mitigating', to: 'Closed', rules: [] },
      { name: 'Close without mitigation', from: 'Assessed', to: 'Closed', rules: [] },
      { name: 'Reopen', from: 'Closed', to: 'Assessed', rules: [] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'dependency',
    name: 'Dependency',
    issueTypes: ['dependency'],
    statuses: [
      { name: 'Requested', category: 'to-do', mapsTo: "DependencyStatus from dates (on-track, at-risk or late)" },
      { name: 'Committed', category: 'to-do', mapsTo: 'DependencyStatus from dates' },
      { name: 'In progress', category: 'in-progress', mapsTo: 'DependencyStatus from dates' },
      { name: 'Blocked', category: 'in-progress', mapsTo: "DependencyStatus 'blocked'" },
      { name: 'Delivered', category: 'done', mapsTo: "DependencyStatus 'delivered'" },
    ],
    transitions: [
      { name: 'Commit', from: 'Requested', to: 'Committed', rules: [{ enforcement: 'validator', text: 'Fields required: Committed and Need By.' }] },
      { name: 'Start', from: 'Committed', to: 'In progress', rules: [] },
      { name: 'Deliver', from: 'In progress', to: 'Delivered', rules: [] },
      { name: 'Block', from: 'In progress', to: 'Blocked', rules: [] },
      { name: 'Block', from: 'Committed', to: 'Blocked', rules: [] },
      { name: 'Unblock', from: 'Blocked', to: 'In progress', rules: [] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'milestone',
    name: 'Milestone',
    issueTypes: ['milestone'],
    statuses: [
      { name: 'Planned', category: 'to-do', mapsTo: "'planned'" },
      { name: 'Met', category: 'done', mapsTo: "'met'" },
      { name: 'Missed', category: 'done', mapsTo: "'missed'" },
    ],
    transitions: [
      { name: 'Met', from: 'Planned', to: 'Met', rules: [] },
      { name: 'Missed', from: 'Planned', to: 'Missed', rules: [] },
      { name: 'Replan', from: 'Missed', to: 'Planned', rules: [{ enforcement: 'validator', text: 'Field required: Due date (the new date).' }] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'evidence',
    name: 'Evidence',
    issueTypes: ['evidence'],
    statuses: [{ name: 'Recorded', category: 'done' }],
    transitions: [],
    noGlobalTransitions: true,
  },
  {
    id: 'review',
    name: 'Review',
    issueTypes: ['pdlc-review'],
    statuses: [
      { name: 'Pending', category: 'to-do', mapsTo: "ReviewState 'pending'" },
      { name: 'Approved', category: 'done', mapsTo: "decision 'approved'" },
      { name: 'Returned', category: 'done', mapsTo: "decision 'returned'" },
    ],
    transitions: [
      { name: 'Approve', from: 'Pending', to: 'Approved', rules: [{ enforcement: 'condition', text: 'Only the assignee (the seat holder automation assigned) may move it.' }] },
      { name: 'Return', from: 'Pending', to: 'Returned', rules: [
        { enforcement: 'condition', text: 'Only the assignee may move it.' },
        { enforcement: 'transition-screen', text: 'Return Reason is asked for and required.' },
      ] },
    ],
    noGlobalTransitions: true,
  },
  {
    id: 'work-product',
    name: 'Work Product',
    issueTypes: ['work-product'],
    statuses: [
      { name: 'To do', category: 'to-do', mapsTo: "WorkProductState 'missing'" },
      { name: 'Drafted', category: 'in-progress', mapsTo: "WorkProductState 'drafted'" },
      { name: 'Complete', category: 'done', mapsTo: "WorkProductState 'complete'" },
    ],
    transitions: [
      { name: 'Draft', from: 'To do', to: 'Drafted', rules: [] },
      { name: 'Complete', from: 'Drafted', to: 'Complete', rules: [{ enforcement: 'validator', text: 'Fields required: Assignee (the owner) and Document Link.' }] },
      { name: 'Reopen', from: 'Complete', to: 'Drafted', rules: [] },
    ],
    createRules: [{ enforcement: 'validator', text: 'Field required: Work Product Type.' }],
    noGlobalTransitions: true,
  },
];

// ---------------------------------------------------------------------------
// Issue links
// ---------------------------------------------------------------------------

export interface LinkTypeDefinition {
  name: string;
  outward: string;
  inward: string;
  from: IssueTypeId[];
  to: IssueTypeId[];
  mapsTo: string;
}

/**
 * The spec's single "depends on" link cannot say which deliverable provides and
 * which receives. Two link types make the direction explicit (CONTRACTS.md:
 * `from` provides, `to` receives).
 */
export const LINK_TYPES: readonly LinkTypeDefinition[] = [
  { name: 'Provides', outward: 'provides', inward: 'is provided by', from: ['tech-deliverable'], to: ['dependency'], mapsTo: 'Dependency.from' },
  { name: 'Needs', outward: 'needs', inward: 'is needed by', from: ['tech-deliverable'], to: ['dependency'], mapsTo: 'Dependency.to' },
  { name: 'Evidences', outward: 'evidences', inward: 'is evidenced by', from: ['evidence'], to: [...WORK_ITEM_TYPES, 'outcome'], mapsTo: 'Evidence.workItemKey, Evidence.outcomeId' },
  { name: 'Delivers', outward: 'delivers', inward: 'is delivered by', from: ['outcome', ...STORY_LEVEL_WORK], to: ['milestone'], mapsTo: 'milestone_outcome, milestone_work_item' },
];

// ---------------------------------------------------------------------------
// Automation rules (Jira Automation, project or multi-project scope)
// ---------------------------------------------------------------------------

export interface AutomationDefinition {
  id: string;
  name: string;
  trigger: string;
  conditions: string[];
  actions: string[];
  /** The rule this automation stands behind. */
  why: string;
}

const firstReviewer = (stageIndex: number) => CORE_ROLE_FIELD_NAMES[PDLC_STAGES[stageIndex]!.reviews[0]!];

export const AUTOMATIONS: readonly AutomationDefinition[] = [
  {
    id: 'A1',
    name: 'Open the first review of a stage',
    trigger: 'Work item transitioned (Tech Deliverable), to any PDLC stage status',
    conditions: ['Issue type is Tech Deliverable'],
    actions: [
      'Clear Stage Gate Cleared.',
      `Create one PDLC Review under the deliverable for the first role of the new stage (for ${PDLC_STAGES[0]!.shortName}: ${firstReviewer(0)}), with Review Role and PDLC Stage set, assigned to the user in that role's seat field.`,
      'If that seat is empty, comment on the deliverable naming the empty seat instead.',
    ],
    why: 'Every review is decided by the holder of that Core Four role, in the stage\'s order.',
  },
  {
    id: 'A2',
    name: 'Open the next review in order',
    trigger: 'Work item transitioned (PDLC Review), to Approved',
    conditions: [`Review Role is not ${CORE_ROLE_FIELD_NAMES[GATE_ROLE]}`],
    actions: [
      'Look up the next role for this stage in the review order (table below) and create its PDLC Review under the same deliverable, assigned to that seat.',
      'One person holding two seats gets two reviews, one after the other.',
    ],
    why: `Specialist confirmations come first; the ${CORE_ROLE_FIELD_NAMES[GATE_ROLE]}'s gate decision is always last.`,
  },
  {
    id: 'A3',
    name: 'Clear the gate when the Product Manager approves',
    trigger: 'Work item transitioned (PDLC Review), to Approved',
    conditions: [`Review Role is ${CORE_ROLE_FIELD_NAMES[GATE_ROLE]}`, 'PDLC Stage equals the parent deliverable\'s current status'],
    actions: ['Set Stage Gate Cleared on the parent Tech Deliverable to the PDLC Stage of the review.'],
    why: 'The forward transition\'s validator requires Stage Gate Cleared, so a deliverable moves forward only after the gate decision.',
  },
  {
    id: 'A4',
    name: 'Accepted By is a person',
    trigger: 'Work item transitioned (Acceptance Criterion), to Accepted',
    conditions: [],
    actions: [
      'If the initiator\'s account type is app: transition back to Open, clear Accepted By and comment "[Delivery Intelligence] An agent cannot accept a criterion."',
      'Otherwise set Accepted By to the initiator.',
    ],
    why: 'Acceptance is always by a named person, never an agent.',
  },
  {
    id: 'A5',
    name: 'Outcome accepted only when its mandatory criteria are',
    trigger: 'Work item transitioned (Outcome), to Accepted',
    conditions: ['Related work items (sub-tasks) of type Acceptance Criterion with Mandatory ticked: any not in status Accepted'],
    actions: ['Transition back to Awaiting acceptance and comment naming the open criteria.'],
    why: 'An outcome is accepted when every mandatory criterion is.',
  },
  {
    id: 'A6',
    name: 'Done needs passing evidence at T2 and above',
    trigger: 'Work item transitioned (Story, New Feature, Improvement), to Done',
    conditions: ['Risk Tier is T2, T3 or T4', 'No linked work item (link Evidences) has Evidence Result pass'],
    actions: ['Transition back to In test and comment.'],
    why: 'Evidence before Done at higher risk tiers.',
  },
  {
    id: 'A7',
    name: 'Defect closes on a passing test',
    trigger: 'Work item transitioned (Bug, Production Issue), to Closed',
    conditions: ['No linked Evidence item with Evidence Kind test-result and Evidence Result pass'],
    actions: ['Transition back to Verified and comment.'],
    why: 'A defect is closed by a verifying test.',
  },
  {
    id: 'A8',
    name: 'Evidence comes from integrations only',
    trigger: 'Work item created (Evidence)',
    conditions: ['Initiator is not in the group delivery-intel-integrations'],
    actions: ['Add the label evidence-not-from-integration and comment. The sync treats such evidence as untrusted.'],
    why: 'Hand-typed evidence overstates readiness.',
  },
  {
    id: 'A9',
    name: 'Agent work names a person and an agent',
    trigger: 'Field value changed: Assignee Type, Assignee, Human Reviewer or Agent ID',
    conditions: ['Assignee Type is agent', 'Human Reviewer is empty or Agent ID is empty'],
    actions: ['Comment naming the missing field and add the label agent-work-incomplete.'],
    why: 'Every agent-assigned item has an accountable person and an attributable agent.',
  },
  {
    id: 'A10',
    name: 'Deliverable ID is well formed',
    trigger: 'Work item created or Field value changed: Deliverable ID (Epic)',
    conditions: ['Deliverable ID is not empty and does not match ^TD-\\d+$'],
    actions: ['Comment and add the label bad-deliverable-id. The sync keeps the value out and logs it.'],
    why: 'Epics join their deliverable only through a valid Deliverable ID.',
  },
];

/** The order of reviews in each stage, for automations A1 and A2. */
export const REVIEW_ORDER: ReadonlyArray<{ stage: string; stageId: PdlcStageId; order: string[] }> = PDLC_STAGES.map((s) => ({
  stage: s.name,
  stageId: s.id,
  order: s.reviews.map((r) => CORE_ROLE_FIELD_NAMES[r]),
}));

// ---------------------------------------------------------------------------
// Screens (derived) and sandbox tests
// ---------------------------------------------------------------------------

/** Fields a person can set on the create and edit screens of an issue type. */
export function editableFieldsFor(type: IssueTypeId): FieldDefinition[] {
  return CUSTOM_FIELDS.filter((f) => f.on.includes(type) && f.writer === 'people');
}

/** Fields shown read-only (view screen only) for an issue type. */
export function readOnlyFieldsFor(type: IssueTypeId): FieldDefinition[] {
  return CUSTOM_FIELDS.filter((f) => f.on.includes(type) && (f.writer === 'automation' || f.writer === 'portfolio-feed' || f.writer === 'integration'));
}

export interface SandboxTest {
  id: string;
  /** What to do in the sandbox. */
  steps: string;
  /** What must happen. */
  expect: string;
}

/** Hand-run checks that close phase 0, alongside `verify`. */
export const SANDBOX_TESTS: readonly SandboxTest[] = [
  { id: 'T1', steps: 'Create a Tech Deliverable with Deliverable ID "TD-9001" under an Initiative.', expect: 'Created at the Epic level under the Initiative; status Ideation & Requirements; A1 opens a Risk Lead review.' },
  { id: 'T2', steps: 'Try to create a Tech Deliverable with Deliverable ID "9001".', expect: 'Refused by the create validator (regular expression).' },
  { id: 'T3', steps: 'Leave the UX Design Lead seat empty and try Advance to Design.', expect: 'Refused: field required.' },
  { id: 'T4', steps: 'Fill all four seats. Approve the Risk Lead review as someone other than its assignee.', expect: 'No Approve button (condition).' },
  { id: 'T5', steps: 'Approve the Risk Lead review as its assignee.', expect: 'A2 opens the UX Design Lead review; Stage Gate Cleared stays empty.' },
  { id: 'T6', steps: 'Try Advance to Design before the Product Manager approves.', expect: 'Refused: Stage Gate Cleared required.' },
  { id: 'T7', steps: 'Approve the UX Design Lead review, then the Product Manager review.', expect: 'A3 sets Stage Gate Cleared; Advance to Design succeeds; A1 clears the gate and opens the Tech Lead review.' },
  { id: 'T8', steps: 'Name one person as both Tech Lead and Product Manager; walk the Design stage.', expect: 'That person gets the Tech Lead review, then the Product Manager review, in turn.' },
  { id: 'T9', steps: 'Try to move a deliverable from Design straight to Build.', expect: 'No such transition (structure).' },
  { id: 'T10', steps: 'Return to Requirements without a reason.', expect: 'Refused: Return Reason required.' },
  { id: 'T11', steps: 'Accept an Acceptance Criterion using an app (agent) account.', expect: 'A4 moves it back to Open and comments.' },
  { id: 'T12', steps: 'Accept an Outcome with a mandatory criterion still Open.', expect: 'A5 moves it back to Awaiting acceptance.' },
  { id: 'T13', steps: 'Move a T3 Story to Done with no passing evidence linked.', expect: 'A6 moves it back to In test.' },
  { id: 'T14', steps: 'Start a Story with no Outcome ID.', expect: 'Refused: field required.' },
  { id: 'T15', steps: 'Create an Evidence item as yourself (not the integration account).', expect: 'A8 labels it evidence-not-from-integration.' },
  { id: 'T16', steps: 'Commit a Dependency without a Committed date.', expect: 'Refused: field required.' },
  { id: 'T17', steps: 'Open a Tech Deliverable\'s edit screen.', expect: 'Reported RAG and Stage Gate Cleared are shown read-only or not at all; neither can be edited.' },
  { id: 'T18', steps: 'Try to create a Work Product under a Tech Deliverable with no Work Product Type.', expect: 'Refused: field required.' },
  { id: 'T19', steps: 'Move a Work Product to Drafted, set its Assignee, leave Document Link empty and try Complete.', expect: 'Refused: field required.' },
  { id: 'T20', steps: 'Try to move a Work Product from To do straight to Complete.', expect: 'No such transition (structure).' },
];

/** The spec text this template changes, so the spec can be brought in line. */
export const SPEC_CHANGES: readonly string[] = [
  'PDLC Review is a story-level type under the Tech Deliverable, not a sub-task: Jira does not allow sub-tasks under Epic-level issues.',
  'Review Role has 4 options (the Core Four), not 6.',
  'The Core Four are four user fields on the Tech Deliverable (needed for R15 and R16 before any review exists); joinedAt comes from each field\'s change history.',
  'The PDLC gate is enforced by a hidden Stage Gate Cleared field that automation sets and clears, plus a field-required validator. Review order is enforced by automation creating each review only after the one before it is approved.',
  '"depends on" becomes two link types, Provides and Needs, so a dependency\'s direction is explicit.',
  'Added: Outcome Status (Outcome.reportedStatus has no other home), Source Reference on Evidence, Return Reason, Rejection Reason, a Milestone workflow and a one-status Evidence workflow.',
  'Theme, Initiative and Epic use the Task workflow; Sub-task uses the Task workflow.',
  'Gates that Jira cannot block natively (Outcome acceptance, evidence before Done, defect closure, agent acceptance) are automation rules that move the item back and comment. The engine flags the same conditions regardless.',
  'Added: a Work Product type under the Tech Deliverable, with Work Product Type, Document Link and its own workflow. It has no PDLC Stage field, because the type decides the stage.',
];
