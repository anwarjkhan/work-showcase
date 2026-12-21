/**
 * Every label for a system, template, tool, level or status. Components never
 * hard-code these words: import `terms` (or a helper below) instead.
 *
 * The values are deliberately generic. Inside the firm, create the git-ignored
 * `lib/config/terminology.local.ts` (copy `terminology.local.fallback.ts`) and
 * override any subset. The build resolves the alias `@local/terminology` to that
 * file when it exists and to the empty fallback when it does not.
 */
import localOverride from '@local/terminology';
import type {
  ActivityRisk,
  AgentMode,
  AutonomyCeiling,
  CoreRole,
  CriterionState,
  DeliveryRoute,
  DependencyStatus,
  EvidenceHeldState,
  EvidenceKind,
  EvidenceRagStatus,
  EvidenceResult,
  Outcome,
  PdlcStageStatus,
  PmNodeLevel,
  Provenance,
  RaidKind,
  RaidStatus,
  ReadinessState,
  ReviewState,
  RiskTier,
  Severity,
  SourceSystemId,
  StatusCategory,
  TemplateId,
  WorkItemType,
} from '@/lib/types';

export const baseTerminology = {
  app: {
    name: 'Delivery Intelligence',
    tagline: 'Evidence-based delivery insight across the portfolio',
    /** Short line under the product name in the navigation. */
    navSubtitle: 'Evidence-based delivery',
    /** Name for the simplified project-management hierarchy model. */
    hierarchyModel: 'Simplified delivery hierarchy',
    lifecycleModel: 'AI-first product delivery lifecycle',
    lifecycleShort: 'PDLC',
    demoNotice: 'Synthetic data for demonstration only',
  },
  systems: {
    'portfolio-system': 'Portfolio system',
    'work-tracker': 'Jira',
    'test-harness': 'Test automation',
    'document-store': 'Document store',
    'control-register': 'Control register',
    'release-tool': 'Release tooling',
    'in-app': 'This prototype',
  } satisfies Record<SourceSystemId, string>,
  /** Short forms for tight spaces (badges, table headers). */
  systemsShort: {
    'portfolio-system': 'Portfolio',
    'work-tracker': 'Jira',
    'test-harness': 'Tests',
    'document-store': 'Docs',
    'control-register': 'Controls',
    'release-tool': 'Release',
    'in-app': 'App',
  } satisfies Record<SourceSystemId, string>,
  bookOfRecord: 'Book of record',
  bookOfRecordBoundary: 'Book-of-record boundary',
  modelPlatform: 'Approved model platform',
  templates: {
    rapid: 'Rapid template',
    advanced: 'Advanced template',
    target: 'Target template',
  } satisfies Record<TemplateId, string>,
  hierarchy: {
    portfolio: 'Portfolio',
    investmentRequest: 'Investment request',
    initiative: 'Initiative',
    programme: 'Programme',
    project: 'Project',
    deliverable: 'Technology deliverable',
    deliverableShort: 'Deliverable',
    outcome: 'Outcome',
    criterion: 'Acceptance',
    criterionPlural: 'Acceptances',
    epic: 'Epic',
    story: 'Story',
    subTask: 'Sub-task',
    deliverableIdField: 'Deliverable ID',
    outcomeIdField: 'Outcome ID',
  },
  pmNodeLevels: {
    initiative: 'Initiative',
    programme: 'Programme',
    project: 'Project',
  } satisfies Record<PmNodeLevel, string>,
  routes: {
    formal: 'Formal route',
    standalone: 'Standalone deliverable',
  } satisfies Record<DeliveryRoute, string>,
  activityRisk: {
    low: 'Low',
    moderate: 'Moderate',
    high: 'High',
  } satisfies Record<ActivityRisk, string>,
  riskTiers: {
    T1: 'T1 Low',
    T2: 'T2 Moderate',
    T3: 'T3 High',
    T4: 'T4 Critical / Regulated',
  } satisfies Record<RiskTier, string>,
  workItemTypes: {
    theme: 'Theme',
    initiative: 'Initiative',
    epic: 'Epic',
    'tech-deliverable': 'Tech Deliverable',
    story: 'Story',
    'new-feature': 'New Feature',
    task: 'Task',
    bug: 'Bug',
    improvement: 'Improvement',
    raid: 'RAID',
    'production-issue': 'Production Issue',
    spike: 'Spike',
    'sub-task': 'Sub-task',
  } satisfies Record<WorkItemType, string>,
  statusCategories: {
    'to-do': 'To do',
    'in-progress': 'In progress',
    done: 'Done',
  } satisfies Record<StatusCategory, string>,
  measures: {
    workCompletion: 'Work completion',
    acceptedOutcomes: 'Accepted outcomes',
    readiness: 'Delivery readiness',
    notComputable: 'Not computable',
  },
  readiness: {
    ready: 'Ready',
    'not-ready': 'Not ready',
    unknown: 'Unknown',
  } satisfies Record<ReadinessState, string>,
  rag: {
    red: 'Red',
    amber: 'Amber',
    green: 'Green',
    unknown: 'Unknown',
  } satisfies Record<EvidenceRagStatus, string>,
  ragKinds: {
    reported: 'Reported',
    evidence: 'Evidence-based',
    /** A parent's evidence-based status weighted by deliverable size, beside the worst-child status. */
    weighted: 'Weighted',
  },
  severity: {
    critical: 'Critical',
    high: 'High',
    medium: 'Medium',
    low: 'Low',
  } satisfies Record<Severity, string>,
  evidenceKinds: {
    'requirements-validation': 'Requirements validation',
    'requirements-sign-off': 'Requirements sign-off',
    'design-review': 'Design review',
    'control-assessment': 'Control assessment',
    'test-result': 'Test result',
    'business-acceptance': 'Business acceptance',
    'release-checklist': 'Release checklist',
  } satisfies Record<EvidenceKind, string>,
  evidenceResults: {
    pass: 'Pass',
    conditional: 'Conditional pass',
    fail: 'Fail',
    pending: 'Pending',
  } satisfies Record<EvidenceResult, string>,
  evidenceHeld: {
    passing: 'Held, passing',
    failing: 'Held, failing',
    pending: 'Pending',
    stale: 'Stale',
    undated: 'Date not recorded',
    missing: 'Missing',
  } satisfies Record<EvidenceHeldState, string>,
  criterionStates: {
    open: 'Open',
    accepted: 'Accepted',
    rejected: 'Rejected',
  } satisfies Record<CriterionState, string>,
  raidKinds: {
    risk: 'Risk',
    assumption: 'Assumption',
    issue: 'Issue',
    dependency: 'Dependency',
  } satisfies Record<RaidKind, string>,
  /** Outcome status as reported in the portfolio system. */
  outcomeStatus: {
    'on-track': 'On track',
    'at-risk': 'At risk',
    'off-track': 'Off track',
    complete: 'Complete',
  } satisfies Record<NonNullable<Outcome['reportedStatus']>, string>,
  /** Acceptance state of an outcome (accepted outcomes measure). */
  acceptance: {
    accepted: 'Accepted',
    notAccepted: 'Not accepted',
  },
  raidStatus: {
    open: 'Open',
    mitigating: 'Mitigating',
    closed: 'Closed',
  } satisfies Record<RaidStatus, string>,
  pdlcStageStatus: {
    'not-started': 'Not started',
    'in-progress': 'In progress',
    'in-review': 'In review',
    approved: 'Approved',
    returned: 'Returned',
  } satisfies Record<PdlcStageStatus, string>,
  /** A past stage whose reviews are not all approved now. */
  pdlcStagePassed: { refused: 'Moved on although returned', unapproved: 'Moved on without approval' },
  reviewStates: {
    'not-requested': 'Not requested',
    pending: 'Pending',
    approved: 'Approved',
    returned: 'Returned',
  } satisfies Record<ReviewState, string>,
  milestones: {
    milestone: 'Milestone',
    regulatory: 'Regulatory milestone',
  },
  dependencyStatus: {
    'on-track': 'On track',
    'at-risk': 'At risk',
    late: 'Late',
    blocked: 'Blocked',
    delivered: 'Delivered',
  } satisfies Record<DependencyStatus, string>,
  /** The Core Four pod roles (full labels). Every PDLC review is decided by one of them. */
  coreRoles: {
    'product-manager': 'Product Manager',
    'tech-lead': 'Tech Lead',
    'risk-lead': 'In-Business Risk Lead',
    'ux-lead': 'UX Design Lead',
  } satisfies Record<CoreRole, string>,
  /** Short forms for chips and narrow columns. */
  coreRolesShort: {
    'product-manager': 'PM',
    'tech-lead': 'Tech Lead',
    'risk-lead': 'Risk Lead',
    'ux-lead': 'UX Lead',
  } satisfies Record<CoreRole, string>,
  coreTeam: {
    name: 'Core Four',
    missing: 'Not named',
    twoRoles: 'Holds two core roles',
    joined: 'Joined',
    joinedLate: 'Joined late',
    inPlace: 'In place',
  },
  governanceMode: {
    name: 'Governance mode',
    notSet: 'Not set',
    advice: 'Risk Lead advice',
  },
  agentModes: {
    'read-only': 'Read only',
    'propose-change': 'Propose change',
    draft: 'Draft',
  } satisfies Record<AgentMode, string>,
  autonomy: {
    'auto-apply': 'May auto-apply allowed changes',
    'propose-only': 'Propose only',
    'advisory-only': 'Advisory only',
  } satisfies Record<AutonomyCeiling, string>,
  /** Provenance badge labels (design section 4, plus simulated evidence). */
  provenance: {
    sample: 'Sample data',
    computed: 'Computed from data',
    'scripted-agent': 'Scripted agent',
    reported: 'Portfolio system (reported)',
    planned: 'Planned',
    simulated: 'Simulated evidence',
  } satisfies Record<Provenance, string>,
  provenanceHelp: {
    sample: 'Synthetic records generated for this demonstration.',
    computed: 'Calculated in the browser from the records shown, by deterministic rules.',
    'scripted-agent': 'Produced by a deterministic scripted agent, not a language model.',
    reported: 'As recorded in the portfolio system, the book of record.',
    planned: 'Not built or measured yet; shown to describe the intended pilot.',
    simulated: 'Created by a demo control to stand in for evidence arriving. Nothing was executed.',
  } satisfies Record<Provenance, string>,
  shell: {
    navLabel: 'Main navigation',
    resetDemo: 'Reset demo',
    resetDone: 'Demo reset',
    resetConfirm: 'Restore the seeded data and clear agent runs, approvals and the audit trail?',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeSwitch: 'Switch theme',
    demoClock: 'Demo clock',
    dataSource: 'Data source',
    comingSoon: 'Coming in this build',
  },
  /** Portfolio switcher (visual stub): wording for the control, menu and preview panel. */
  portfolioSwitch: {
    label: 'Portfolio',
    menuLabel: 'Switch portfolio',
    search: 'Search portfolios',
    noMatch: 'No portfolio matches',
    current: 'Current',
    notLoaded: 'Not loaded in this prototype',
    loaded: 'Loaded',
    partlyLoaded: 'Partly loaded',
    showing: 'Showing',
    deliverablesInScope: 'deliverables',
    backToDefault: 'Show all of',
    previewEyebrow: 'Portfolio preview',
    partOf: 'Part of',
    willShow: 'What the app would show once connected',
    estateHeading: 'Expected estate (round placeholder figures)',
    projects: 'Projects on the standard templates',
    activeEpics: 'Active Epics',
    placeholder: 'Placeholder',
    sourcesHeading: 'Data it would read',
    readOnlyFirst: 'Read-only first',
    note: 'This prototype holds the Risk and Capital Technology portfolios and the Finance Ledger portfolio. Switching to this one would load its records through the same screens.',
    rollupHeading: 'How the roll-up works',
    rollupBody:
      'Every screen reads the combined records, so figures are computed once across portfolios, never averaged from portfolio summaries. Each programme carries its portfolio tag.',
    returnTo: 'Return to',
    connectionPlan: 'View the connection plan',
    /** On the preview of a function the data source can add on request (backlog B14). */
    loadSample: 'Load its sample data',
    loadSampleNote: 'This prototype’s data source holds sample data for it. Loading it adds its portfolios to the switcher as loaded; Reset demo or a reload unloads them.',
  },
  /** Record panel (Epic, story-level item, sub-task, outcome): wording for the view and the prototype edit mode. */
  recordPanel: {
    source: 'Source',
    sourceOfRecord: 'system of record',
    openHint: 'Open record',
    viewingAs: 'Viewing as',
    canEdit: 'Can edit',
    viewOnly: 'View only',
    edit: 'Edit',
    editIn: 'Edit in',
    cancel: 'Cancel',
    review: 'Review changes',
    backToEdit: 'Back to editing',
    sendTo: 'Send to',
    close: 'Close',
    fields: 'Fields',
    related: 'Related records',
    findings: 'What the checks found',
    noFindings: 'No findings on this record.',
    noChanges: 'No changes yet. Change a field to review it.',
    changesHeading: 'Changes to send',
    lockedHint: 'Cannot be changed here',
    fieldIdsPlaceholder: 'Field ids are placeholders until mapped to the firm’s configuration.',
    guidance:
      'Prototype: nothing you change here is saved. Edits are thrown away when you close the panel or send them, nothing is written to the source system, and the screens do not change.',
    notSentTitle: 'Not sent: this is a prototype',
    notSentDiscarded: 'Your changes have been thrown away. The record and every figure in the app are unchanged.',
    notSentInFirm: 'Inside the firm, this step would write the changes through the approved write path, with an entry in the audit trail.',
    notFound: 'This record no longer exists in the current data.',
  },
};

export type Terminology = typeof baseTerminology;

/** Recursive partial used by the local override. */
export type TerminologyOverride = DeepPartial<Terminology>;

type DeepPartial<T> = { [K in keyof T]?: T[K] extends string ? string : T[K] extends object ? DeepPartial<T[K]> : T[K] };

/** Deep-merges `override` onto `base`. Only string leaves are replaced; unknown keys are ignored. */
export function mergeTerminology<T extends object>(base: T, override: DeepPartial<T> | undefined | null): T {
  if (!override) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(override as Record<string, unknown>)) {
    if (!(key in out) || value === undefined || value === null) continue;
    const current = out[key];
    if (typeof current === 'string' && typeof value === 'string') {
      out[key] = value;
    } else if (current && typeof current === 'object' && typeof value === 'object') {
      out[key] = mergeTerminology(current as object, value as DeepPartial<object>);
    }
  }
  return out as T;
}

/** The labels to use everywhere: base terminology with the optional local override applied. */
export const terms: Terminology = mergeTerminology(baseTerminology, localOverride);

/** Convenience: label for a system id. */
export function systemLabel(id: SourceSystemId, short = false): string {
  return short ? terms.systemsShort[id] : terms.systems[id];
}

/** Convenience: provenance badge label. */
export function provenanceLabel(p: Provenance): string {
  return terms.provenance[p];
}
