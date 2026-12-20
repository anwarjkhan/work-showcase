/**
 * The list of every screen and every switchable part of the app (work packet 32,
 * section 2). One function decides what a person sees (`lib/sections/evaluate.ts`)
 * and the switches themselves are in `section-switches.ts`.
 *
 * HIDING IS NOT ACCESS CONTROL. In the static build a hidden screen's code and
 * data are still in the files that are served. A switch decides what the app
 * shows; it does not keep anyone from reading the files. Server-side
 * enforcement comes later (tasks 32.4 to 32.7).
 *
 * Adding something: a new `RouteId` is a compile error until it has an entry
 * here; a new slide kind or agent is a compile error until it has its rules
 * below. Every top-level block the screens render is either a switchable entry
 * (with its `testIds`) or in `NOT_SWITCHABLE` with a reason; a test compares
 * both with the test ids found in the screens' source.
 */
import { AGENT_CATALOGUE, AGENT_IDS } from '@/lib/agents/catalogue';
import { CATALOGUE_LIST } from '@/lib/slides/catalogue';
import type { SlideKind } from '@/lib/slides/types';
import type { AgentId } from '@/lib/types';
import { ROUTES, type RouteId } from './routes';

/** Screens. `approvals` is the new always-on screen of section 5; its route is added by 32.3, after which this becomes plain `RouteId`. */
export type ScreenSectionId = RouteId | 'approvals';

export type PartSectionId =
  | 'portfolio.disagreements'
  | 'portfolio.shape'
  | 'portfolio.programmes'
  | 'portfolio.stages'
  | 'portfolio.findings'
  | 'portfolio.comparison'
  | 'hierarchy.model'
  | 'hierarchy.explorer'
  | 'deliverable.outcomes'
  | 'deliverable.work'
  | 'deliverable.evidence'
  | 'deliverable.raid'
  | 'deliverable.milestones'
  | 'deliverable.pod'
  | 'deliverable.why'
  | 'deliverable.status-report'
  | 'plan.totals'
  | 'plan.timeline'
  | 'plan.dependencies'
  | 'global.map'
  | 'global.list'
  | 'global.regions'
  | 'lifecycle.cross-cutting'
  | 'agents.catalogue'
  | 'agents.run'
  | 'workflow.agents'
  | 'workflow.history'
  | 'roles.seat-gaps'
  | 'guided-demo';

export type SlideSectionId = `slide.${SlideKind}`;
export type AgentSectionId = `agent.${AgentId}`;

export type SectionId = ScreenSectionId | PartSectionId | SlideSectionId | AgentSectionId;

export interface SectionDefinition {
  id: SectionId;
  kind: 'screen' | 'part' | 'slide' | 'agent';
  label: string;
  /** Hiding the parent hides this. */
  parent: SectionId | null;
  /** Also hidden when any of these is hidden. */
  needs: readonly SectionId[];
  /** Can never be switched. Only for entries with no parent. */
  always?: true;
  /** Cannot be switched on its own: its view is its parent's view. */
  fixed?: true;
  /** Holds decisions that must stay reachable (section 5). */
  waiting?: 'reviews' | 'proposals';
  /** `data-testid` values this part renders (parts only). 32.3 uses them when it gates the part. */
  testIds?: readonly string[];
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

/** One rule for each `RouteId`: a missing one is a compile error. */
const SCREEN_RULES: Record<RouteId, { always?: true; waiting?: 'reviews' | 'proposals' }> = {
  portfolio: { always: true },
  hierarchy: {},
  plan: {},
  global: {},
  lifecycle: {},
  workflow: { waiting: 'reviews' },
  roles: {},
  agents: { waiting: 'proposals' },
  deliverable: {},
  blueprint: {},
  evidence: {},
  slides: {},
  about: {},
};

const SCREENS: SectionDefinition[] = [
  ...ROUTES.map((r): SectionDefinition => ({
    id: r.id,
    kind: 'screen',
    label: r.navLabel,
    parent: null,
    needs: [],
    ...SCREEN_RULES[r.id],
  })),
  // Holds the audit trail and the decisions waiting, so it can never be hidden.
  { id: 'approvals', kind: 'screen', label: 'Approvals and audit', parent: null, needs: [], always: true },
];

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

const part = (id: PartSectionId, label: string, parent: SectionId | null, needs: SectionId[] = [], testIds: string[] = []): SectionDefinition => ({
  id,
  kind: 'part',
  label,
  parent,
  needs,
  ...(testIds.length ? { testIds } : {}),
});

const PARTS: SectionDefinition[] = [
  part('portfolio.disagreements', 'Home: where reported status and evidence disagree', 'portfolio', [], ['disagreement-row']),
  part('portfolio.shape', 'Home: hierarchy counts', 'portfolio', [], ['count-requests', 'count-nodes', 'count-deliverables', 'count-epics', 'count-outcomes']),
  part('portfolio.programmes', 'Home: health by programme', 'portfolio', [], ['programme-row']),
  part('portfolio.stages', 'Home: work across the lifecycle', 'portfolio', ['lifecycle']),
  part('portfolio.findings', 'Home: data-quality findings', 'portfolio'),
  part('portfolio.comparison', 'Home: portfolio comparison', 'portfolio', [], ['portfolio-comparison', 'portfolio-comparison-row']),

  part('hierarchy.model', 'Hierarchy: the model', 'hierarchy', [], ['hierarchy-diagram']),
  part('hierarchy.explorer', 'Hierarchy: explorer', 'hierarchy', [], ['hierarchy-explorer', 'explorer-scroll', 'boundary-key', 'boundary-band', 'unlinked-work']),

  part('deliverable.outcomes', 'Deliverable: outcomes', 'deliverable', [], ['outcome-gap']),
  part('deliverable.work', 'Deliverable: work', 'deliverable'),
  part('deliverable.evidence', 'Deliverable: evidence', 'deliverable', [], ['evidence-matrix']),
  part('deliverable.raid', 'Deliverable: risks, issues and dependencies', 'deliverable'),
  part('deliverable.milestones', 'Deliverable: milestones', 'deliverable'),
  part('deliverable.pod', 'Deliverable: pod', 'deliverable', [], ['core-four', 'pod-governance-mode', 'work-share']),
  part('deliverable.why', 'Deliverable: why the evidence says this', 'deliverable', [], ['why-evidence', 'findings-list']),
  part('deliverable.status-report', 'Deliverable: status report', 'deliverable', ['agent.status-reporting'], ['status-section', 'status-draft', 'draft-status', 'copy-status', 'agent-steps']),

  part('plan.totals', 'Plan: totals', 'plan', [], ['plan-summary']),
  part('plan.timeline', 'Plan: timeline', 'plan', [], ['plan-scroller', 'plan-today', 'plan-next', 'plan-prev', 'plan-window-title', 'plan-drawer-epics', 'unplotted-work']),
  part('plan.dependencies', 'Plan: dependencies', 'plan', [], ['plan-knock-ons']),

  part('global.map', 'Global: map', 'global', [], ['global-map']),
  part('global.list', 'Global: list', 'global', [], ['global-list']),
  part('global.regions', 'Global: regions', 'global', [], ['region-strip']),

  part('lifecycle.cross-cutting', 'Lifecycle: cross-cutting agents', 'lifecycle'),

  part('agents.catalogue', 'Agent centre: catalogue', 'agents', [], ['agent-catalogue', 'governance-summary']),
  part('agents.run', 'Agent centre: run console', 'agents', [], ['run-console', 'run-body', 'run-button', 'run-result', 'run-findings', 'run-summary', 'run-view', 'agent-select', 'skip-button', 'portfolio-findings-count', 'effect-strip', 'effect-deliverable-link', 'effect-portfolio-findings']),

  part('workflow.agents', 'Workflow: agent panel', 'workflow', ['agents'], ['agent-panel', 'agent-draft', 'agent-output', 'agent-playing', 'proposal']),
  part('workflow.history', 'Workflow: history', 'workflow', [], ['workflow-history']),

  part('roles.seat-gaps', 'By role: seat gaps', 'roles', [], ['role-gaps', 'role-gap']),

  part('guided-demo', 'Guided demo', null, [], ['demo-control', 'demo-start', 'demo-start-dialog', 'demo-start-keep', 'demo-start-labels', 'demo-start-reset', 'demo-step-indicator', 'demo-collapse', 'demo-exit', 'demo-expand', 'demo-hint', 'demo-list-toggle', 'demo-next', 'demo-overlay', 'demo-overlay-step', 'demo-point', 'demo-prev', 'demo-prompts', 'demo-return', 'demo-step-list', 'demo-step-title', 'demo-timing']),
];

// ---------------------------------------------------------------------------
// Slides
// ---------------------------------------------------------------------------

/** One rule for each `SlideKind`: a missing one is a compile error. */
const SLIDE_RULES: Record<SlideKind, { fixed?: true; needs?: SectionId[] }> = {
  cover: { fixed: true },
  contents: { fixed: true },
  'how-to-read': { fixed: true },
  decisions: {},
  'record-index': { fixed: true },
  'portfolio-headline': {},
  'portfolio-rag': {},
  'portfolio-disagreements': { needs: ['portfolio.disagreements'] },
  'portfolio-programmes': { needs: ['portfolio.programmes'] },
  'portfolio-stages': { needs: ['lifecycle'] },
  'portfolio-findings': { needs: ['portfolio.findings'] },
  'portfolio-quarter': { needs: ['plan'] },
  'portfolio-hubs': { needs: ['global'] },
  'portfolio-brief': { needs: ['agent.executive-briefing'] },
  'role-queue': { needs: ['roles'] },
  'node-overview': {},
  'node-deliverables': {},
  'node-plan': { needs: ['plan'] },
  'node-risks': {},
  'node-disagreements': {},
  'td-verdict': {},
  'td-readiness': { needs: ['deliverable.evidence'] },
  'td-outcomes': { needs: ['deliverable.outcomes'] },
  'td-findings': { needs: ['deliverable.why'] },
  'td-plan': { needs: ['plan', 'deliverable.milestones'] },
  'td-raid': { needs: ['deliverable.raid'] },
  'td-pdlc': { needs: ['lifecycle'] },
  'td-pod': { needs: ['deliverable.pod'] },
  'td-jira-map': {},
  'td-status': { needs: ['agent.status-reporting'] },
  'outcome-summary': { needs: ['deliverable.outcomes'] },
  'outcome-criteria': { needs: ['deliverable.outcomes'] },
  'outcome-work': { needs: ['deliverable.outcomes'] },
  'outcome-evidence': { needs: ['deliverable.outcomes'] },
  'blueprint-templates': { needs: ['blueprint'] },
  'blueprint-capabilities': { needs: ['blueprint'] },
  'blueprint-hierarchy': { needs: ['blueprint'] },
  'blueprint-mapping': { needs: ['blueprint'] },
  'blueprint-fields': { needs: ['blueprint'] },
  'blueprint-governance': { needs: ['blueprint'] },
  'blueprint-workflows': { needs: ['blueprint'] },
  'blueprint-autonomy': { needs: ['blueprint'] },
  'blueprint-rollout': { needs: ['blueprint'] },
};

const SLIDES: SectionDefinition[] = CATALOGUE_LIST.map((e): SectionDefinition => {
  const rule = SLIDE_RULES[e.kind];
  return { id: `slide.${e.kind}`, kind: 'slide', label: `Slide: ${e.title}`, parent: 'slides', needs: rule.needs ?? [], ...(rule.fixed ? { fixed: true } : {}) };
});

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

const AGENTS: SectionDefinition[] = AGENT_IDS.map((id): SectionDefinition => ({ id: `agent.${id}`, kind: 'agent', label: `Agent: ${AGENT_CATALOGUE[id].name}`, parent: 'agents', needs: [] }));

// ---------------------------------------------------------------------------

/** Every entry, in the order: screens, parts, slides, agents. */
export const SECTIONS: readonly SectionDefinition[] = [...SCREENS, ...PARTS, ...SLIDES, ...AGENTS];

export const SECTION_IDS: readonly SectionId[] = SECTIONS.map((s) => s.id);

const BY_ID: ReadonlyMap<string, SectionDefinition> = new Map(SECTIONS.map((s) => [s.id, s]));

export function isSectionId(value: string): value is SectionId {
  return BY_ID.has(value);
}

export function sectionById(id: SectionId): SectionDefinition {
  const found = BY_ID.get(id);
  if (!found) throw new Error(`Unknown section: ${id}`);
  return found;
}

// ---------------------------------------------------------------------------
// Blocks that are deliberately not switchable
// ---------------------------------------------------------------------------

const BODY = 'The body of its screen: it goes when the screen is hidden, and not on its own.';
const HEADLINE = 'Headline status is never switchable: the reported and evidence status and the disagreement count always show on Home and on a deliverable, because hiding them would hide bad news.';
const DECISION = 'Part of the decision view and the approval desk: it must stay reachable so a waiting decision can be made, and required evidence and governance checks are never relaxed.';
const AUDIT = 'The audit trail and run history: never hidden, and shown on the always-on Approvals screen.';
const SHELL = 'Part of the app shell (top bar, switcher, banner, toggles), not of a screen.';
const SLIDE_TOOL = 'Part of the slide builder or basket: it goes with the slides screen, and is judged by the same rule as the slides it holds (32.3).';
const RECORD = 'The record panel and citations: how any cited record opens. It keeps evidence trails working, so it is not switchable.';

const group = (reason: string, ids: string[]): Array<[string, string]> => ids.map((id) => [id, reason]);

/**
 * Every other `data-testid` the screens render, with the reason it cannot be
 * switched on its own. A test requires each test id in the source to be in a
 * part's `testIds` or here, and each id listed to exist in the source.
 */
export const NOT_SWITCHABLE: Readonly<Record<string, string>> = Object.fromEntries([
  ...group(BODY, ['about-screen', 'agents-screen', 'blueprint-screen', 'deliverable-screen', 'evidence-screen', 'portfolio-screen', 'roles-screen', 'slides-screen', 'workflow-screen', 'hub-panel', 'hero-callout', 'blueprint-open-builder', 'lifecycle-card', 'core-gap', 'shown-count', 'walkthrough-link', 'stage-count']),
  ...group(HEADLINE, ['headline-sentence', 'disagreement-count', 'accepted-count', 'measure-accepted', 'measure-readiness', 'measure-work', 'work-percent', 'rag-evidence', 'rag-reported', 'missing-reports', 'weighted-rag', 'verdict', 'verdict-sentence', 'rag-pair', 'readiness-reasons', 'route-marker', 'programme-path', 'link-workflow', 'workflow-measures']),
  ...group('Summary strip of the Agent centre: it goes with the screen.', ['headline-decided', 'headline-findings', 'headline-pending', 'headline-refused']),
  ...group(DECISION, ['approval-queue', 'queue-body', 'queue-group', 'proposal-card', 'approve-button', 'approve-blocked-reason', 'reject-button', 'bulk-approve', 'attempt-approve', 'before-value', 'after-value', 'auto-applied-note', 'advisory-note', 'pending-count', 'governance-refusal', 'persona-select', 'persona-switch']),
  ...group(DECISION, ['review-panel', 'review-progress', 'acting-as', 'acting-as-note', 'evidence-panel', 'readiness-required', 'simulate-work', 'governance-mode', 'governance-mode-advice', 'governance-mode-advise', 'governance-mode-flag', 'governance-mode-select', 'governance-mode-set', 'governance-mode-set-by', 'governance-mode-value', 'workflow-governance-mode', 'workflow-notice', 'move-bar', 'move-back', 'move-back-offer', 'move-forward', 'forward-reason', 'deliverable-switcher']),
  ...group('The stage board of the workflow screen; the decision view shows only the blocks listed as decision parts.', ['stage-rail', 'rail-move-back', 'stage-workspace', 'next-step', 'next-step-label']),
  ...group(AUDIT, ['audit-trail', 'audit-list', 'audit-event', 'run-history']),
  ...group(RECORD, ['record-access', 'record-access-reason', 'record-back', 'record-cancel', 'record-changes', 'record-close', 'record-edit', 'record-fields', 'record-findings', 'record-form', 'record-guidance', 'record-not-sent', 'record-panel', 'record-portfolio', 'record-related', 'record-review', 'record-send', 'record-source', 'record-viewing-as', 'ref-panel', 'citation-marker', 'draft-document']),
  ...group('The role queues are the body of the By role screen; only the seat gaps are a part.', ['role-summary', 'role-counts', 'role-person', 'role-item', 'role-waiting', 'role-coming', 'open-workflow-as']),
  ...group(SHELL, ['labels-toggle', 'portfolio-menu', 'portfolio-preview', 'portfolio-preview-load', 'portfolio-preview-load-note', 'portfolio-preview-note', 'portfolio-preview-parent', 'portfolio-preview-plan', 'portfolio-preview-return', 'portfolio-preview-status', 'portfolio-switcher', 'portfolio-switcher-name', 'portfolio-switcher-parent', 'scope-banner', 'scope-banner-count', 'scope-banner-name', 'scope-banner-partial', 'scope-banner-reset', 'page-title', 'prototype-marker', 'topbar-eyebrow', 'unloaded-deliverable', 'unloaded-deliverable-load']),
  ...group('Resets the local demo state: it must always be reachable.', ['reset-demo']),
  ...group(SLIDE_TOOL, ['add-to-slides', 'slide-hover-preview', 'basket-button', 'basket-clear', 'basket-count', 'basket-down', 'basket-export', 'basket-footer-text', 'basket-item', 'basket-item-title', 'basket-list', 'basket-live', 'basket-name', 'basket-open-builder', 'basket-remove', 'basket-thumb', 'basket-toast', 'basket-up', 'entity-list', 'entity-option', 'entity-search', 'export-pack', 'export-pack-go', 'pack-preview', 'export-done', 'export-status', 'order-item', 'order-list', 'opt-narrative', 'opt-outcome-summaries', 'opt-role-queue', 'opt-topn', 'opt-verdicts', 'slide-viewer', 'viewer-next', 'viewer-prev', 'viewer-title', 'builder-error', 'builder-export', 'builder-footer-text', 'builder-problem', 'deck-name', 'deck-preview', 'kind-list']),
]);

/** Every test id a switchable part names. */
export const SWITCHABLE_TEST_IDS: readonly string[] = SECTIONS.flatMap((s) => s.testIds ?? []);
