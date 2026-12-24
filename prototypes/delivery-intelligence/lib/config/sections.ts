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

/** Screens: one for each `RouteId`, `approvals` (the always-on screen of section 5) included. */
export type ScreenSectionId = RouteId;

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
  /**
   * Parts only. The id of the one element that holds the part's heading and everything in it, so
   * 32.3 hides the part by hiding that element. A part drawn in two places has more than one.
   */
  rootTestId?: string | readonly string[];
  /** Parts only. Other `data-testid` values inside the part. */
  testIds?: readonly string[];
  /** Parts only. Starts of ids built from a template (for example `work-group-`) inside the part. */
  testIdPrefixes?: readonly string[];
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
  // Holds the audit trail and the decisions waiting, so it can never be hidden.
  approvals: { always: true },
  estate: {},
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
];

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

interface PartIds {
  root: string | string[];
  ids?: string[];
  prefixes?: string[];
}

const part = (id: PartSectionId, label: string, parent: SectionId | null, needs: SectionId[], ids: PartIds): SectionDefinition => ({
  id,
  kind: 'part',
  label,
  parent,
  needs,
  rootTestId: ids.root,
  ...(ids.ids?.length ? { testIds: ids.ids } : {}),
  ...(ids.prefixes?.length ? { testIdPrefixes: ids.prefixes } : {}),
});

const PARTS: SectionDefinition[] = [
  part('portfolio.disagreements', 'Home: where reported status and evidence disagree', 'portfolio', [], { root: 'disagreements-block', ids: ['disagreements', 'disagreement-row'] }),
  part('portfolio.shape', 'Home: hierarchy counts', 'portfolio', [], { root: 'hierarchy-counts', ids: ['count-requests', 'count-nodes', 'count-deliverables', 'count-epics', 'count-outcomes'] }),
  part('portfolio.programmes', 'Home: health by programme', 'portfolio', [], { root: 'programme-health', ids: ['programme-row'] }),
  part('portfolio.stages', 'Home: work across the lifecycle', 'portfolio', ['lifecycle'], { root: 'stage-distribution' }),
  part('portfolio.findings', 'Home: data-quality findings', 'portfolio', [], { root: 'top-findings', prefixes: ['rule-'] }),
  part('portfolio.comparison', 'Home: portfolio comparison', 'portfolio', [], { root: 'portfolio-comparison', ids: ['portfolio-comparison-row'] }),

  part('hierarchy.model', 'Hierarchy: the model', 'hierarchy', [], { root: 'hierarchy-diagram' }),
  part('hierarchy.explorer', 'Hierarchy: explorer', 'hierarchy', [], { root: 'hierarchy-explorer', ids: ['explorer-scroll', 'boundary-key', 'boundary-band', 'unlinked-work'] }),

  part('deliverable.outcomes', 'Deliverable: outcomes', 'deliverable', [], { root: 'deliverable-outcomes', ids: ['outcome-gap'], prefixes: ['outcome-'] }),
  part('deliverable.work', 'Deliverable: work', 'deliverable', [], { root: 'deliverable-work', prefixes: ['work-group-'] }),
  part('deliverable.evidence', 'Deliverable: evidence', 'deliverable', [], { root: 'deliverable-evidence', ids: ['evidence-matrix'] }),
  part('deliverable.raid', 'Deliverable: risks, issues and dependencies', 'deliverable', [], { root: 'deliverable-raid' }),
  part('deliverable.milestones', 'Deliverable: milestones', 'deliverable', [], { root: 'deliverable-milestones' }),
  part('deliverable.pod', 'Deliverable: pod', 'deliverable', [], {
    root: 'deliverable-pod',
    ids: ['core-four', 'pod-governance-mode', 'work-share', 'pod-core-team', 'pod-governance', 'pod-card', 'pod-people', 'pod-agents'],
    prefixes: ['core-seat-', 'core-seat-name-', 'core-seat-status-'],
  }),
  part('deliverable.why', 'Deliverable: why the evidence says this', 'deliverable', [], { root: 'why-evidence-block', ids: ['why-evidence', 'findings-list'] }),
  part('deliverable.status-report', 'Deliverable: status report', 'deliverable', ['agent.status-reporting'], { root: 'status-section', ids: ['status-draft', 'draft-status', 'copy-status', 'agent-steps'] }),

  part('plan.totals', 'Plan: totals', 'plan', [], { root: 'plan-summary' }),
  part('plan.timeline', 'Plan: timeline', 'plan', [], {
    root: 'plan-timeline',
    ids: ['plan-scroller', 'plan-today', 'plan-next', 'plan-prev', 'plan-window-title', 'plan-drawer-epics', 'unplotted-work'],
    prefixes: ['plan-drawer-block-', 'plan-ghost-', 'plan-slip-', 'plan-ms-shift-'],
  }),
  part('plan.dependencies', 'Plan: dependencies', 'plan', [], { root: 'plan-knock-ons', prefixes: ['plan-connector-', 'plan-in-', 'plan-out-'] }),

  part('global.map', 'Global: map', 'global', [], { root: 'global-map-view', ids: ['global-map'] }),
  part('global.list', 'Global: list', 'global', [], { root: 'global-list-view', ids: ['global-list'] }),
  part('global.regions', 'Global: regions', 'global', [], { root: 'region-strip' }),

  part('lifecycle.cross-cutting', 'Lifecycle: cross-cutting agents', 'lifecycle', [], { root: 'cross-cutting-band' }),

  part('agents.catalogue', 'Agent centre: catalogue', 'agents', [], { root: 'agents-catalogue-section', ids: ['agent-catalogue', 'governance-summary'], prefixes: ['agent-card-'] }),
  part('agents.run', 'Agent centre: run console', 'agents', [], {
    root: 'agents-run',
    ids: ['run-console', 'run-body', 'run-button', 'run-result', 'run-findings', 'run-summary', 'run-view', 'agent-select', 'skip-button', 'portfolio-findings-count'],
    prefixes: ['preset-'],
  }),

  part('workflow.agents', 'Workflow: agent panel', 'workflow', ['agents'], { root: 'agent-panel', ids: ['agent-draft', 'agent-output', 'agent-playing', 'proposal'] }),
  part('workflow.history', 'Workflow: history', 'workflow', [], { root: 'workflow-history-section', ids: ['workflow-history'] }),

  part('roles.seat-gaps', 'By role: seat gaps', 'roles', [], { root: 'roles-seat-gaps', ids: ['role-gaps', 'role-gap'] }),

  part('guided-demo', 'Guided demo', null, [], {
    root: ['demo-control', 'demo-overlay'],
    ids: ['demo-start', 'demo-start-dialog', 'demo-start-keep', 'demo-start-labels', 'demo-start-reset', 'demo-step-indicator', 'demo-collapse', 'demo-exit', 'demo-expand', 'demo-hint', 'demo-list-toggle', 'demo-next', 'demo-overlay-step', 'demo-point', 'demo-prev', 'demo-prompts', 'demo-return', 'demo-step-list', 'demo-step-title', 'demo-timing'],
  }),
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
  'portfolio-stages': { needs: ['lifecycle', 'portfolio.stages'] },
  'portfolio-findings': { needs: ['portfolio.findings'] },
  'portfolio-quarter': { needs: ['plan', 'plan.dependencies'] },
  'portfolio-hubs': { needs: ['global', 'global.regions'] },
  'portfolio-brief': { needs: ['agent.executive-briefing'] },
  'role-queue': { needs: ['roles', 'roles.seat-gaps'] },
  'node-overview': {},
  'node-deliverables': {},
  'node-plan': { needs: ['plan', 'plan.timeline', 'plan.dependencies', 'deliverable.milestones'] },
  'node-risks': { needs: ['deliverable.raid', 'plan.dependencies', 'deliverable.why'] },
  'node-disagreements': { needs: ['portfolio.disagreements'] },
  'td-verdict': {},
  'td-readiness': { needs: ['deliverable.evidence'] },
  'td-outcomes': { needs: ['deliverable.outcomes'] },
  'td-findings': { needs: ['deliverable.why'] },
  'td-plan': { needs: ['plan', 'deliverable.milestones', 'plan.dependencies'] },
  'td-raid': { needs: ['deliverable.raid'] },
  'td-pdlc': { needs: ['lifecycle', 'workflow.history'] },
  'td-pod': { needs: ['deliverable.pod'] },
  'td-jira-map': { needs: ['deliverable.work'] },
  'td-status': { needs: ['agent.status-reporting', 'deliverable.status-report'] },
  'outcome-summary': { needs: ['deliverable.outcomes'] },
  'outcome-criteria': { needs: ['deliverable.outcomes'] },
  'outcome-work': { needs: ['deliverable.outcomes', 'deliverable.work'] },
  'outcome-evidence': { needs: ['deliverable.outcomes', 'deliverable.evidence'] },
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
const GROUP = 'A heading and layout wrapper around switchable parts: 32.3 removes it when every part inside is hidden.';
const BOARD = 'The stage board of the workflow screen; the decision view shows only the blocks listed as decision parts.';
const FRESHNESS = 'Data freshness: the freshness label in the top bar of every screen and the freshness footer of Home. Hiding it would make old or partly read data look current, so it always shows (packet 12, section 5).';
const ESTATE = 'The body of the estate discovery screen: it goes when the screen is hidden, and not on its own.';
const APPROVAL = 'Drawn inside the approval queue, which can never be hidden (packet section 5).';

const group = (reason: string, ids: string[]): Array<[string, string]> => ids.map((id) => [id, reason]);

/**
 * Every other `data-testid` the screens render, with the reason it cannot be
 * switched on its own. A test requires each test id in the source to be in a
 * part's ids, in a part's prefixes, here, in `NOT_SWITCHABLE_PREFIXES` or in
 * `LINK_BLOCKS`, and each id listed to exist in the source.
 */
export const NOT_SWITCHABLE: Readonly<Record<string, string>> = Object.fromEntries([
  ...group(BODY, ['about-screen', 'agents-screen', 'blueprint-screen', 'deliverable-screen', 'evidence-screen', 'portfolio-screen', 'roles-screen', 'slides-screen', 'workflow-screen', 'hub-panel', 'hero-callout', 'lifecycle-card', 'core-gap', 'shown-count', 'stage-count', 'lifecycle-model', 'lifecycle-note']),
  // Estate discovery (08.8): every block is the body of its one screen, which is a preview in the sample build and off in production.
  ...group(ESTATE, ['estate-screen', 'estate-sample', 'estate-scan-info', 'estate-export', 'estate-rescan', 'estate-server-note', 'estate-notice', 'estate-warnings', 'estate-warning', 'estate-headline', 'estate-projects-scanned', 'estate-configurations', 'estate-ready', 'estate-classes', 'estate-class-bar', 'estate-class-legend', 'estate-configs', 'estate-silos', 'estate-set-aside', 'estate-notes', 'estate-detail', 'estate-detail-title', 'estate-detail-class', 'estate-detail-counts', 'estate-detail-reasons', 'estate-detail-scores', 'estate-detail-set-aside-only', 'estate-detail-gaps', 'estate-detail-maps', 'estate-detail-projects', 'estate-score-detail-usage', 'estate-usage-not-measured']),
  ...group(BODY, ['about-data-volumes', 'about-register', 'about-built', 'about-plugging-in', 'about-limits']),
  ...group(BODY, ['blueprint-templates', 'blueprint-hierarchy-section', 'blueprint-mapping-section', 'blueprint-fields-section', 'blueprint-governance-section', 'blueprint-autonomy-section', 'blueprint-rollout-section', 'blueprint-current-hierarchy', 'blueprint-target-additions', 'blueprint-rollout-today', 'blueprint-rollout-waves']),
  ...group(BODY, ['evidence-measures', 'evidence-baseline', 'evidence-gathering', 'evidence-pilot-shape', 'evidence-ask', 'evidence-criteria']),
  ...group(BODY, ['about-intro', 'blueprint-intro', 'evidence-intro', 'global-controls', 'roles-note', 'workflow-stage-board', 'global-headline', 'global-overview', 'hub-not-recorded', 'deliverable-detail-switcher', 'deliverable-records', 'roles-section-person', 'roles-section-waiting', 'roles-section-coming']),
  ...group(GROUP, ['book-shape']),
  ...group(HEADLINE, ['home-headline', 'rag-distribution', 'headline-sentence', 'disagreement-count', 'accepted-count', 'measure-accepted', 'measure-readiness', 'measure-work', 'work-percent', 'rag-evidence', 'rag-reported', 'missing-reports', 'weighted-rag', 'verdict', 'verdict-sentence', 'rag-pair', 'readiness-reasons', 'route-marker', 'programme-path', 'workflow-measures']),
  ...group(FRESHNESS, ['data-freshness', 'freshness-label', 'freshness-item', 'freshness-text', 'freshness-head', 'freshness-suffix', 'freshness-unreadable', 'freshness-unreadable-list', 'freshness-announcement']),
  ...group('Summary strip of the Agent centre: it goes with the screen.', ['agents-headline', 'headline-decided', 'headline-findings', 'headline-pending', 'headline-refused']),
  ...group(DECISION, ['agents-workspace', 'approval-queue', 'queue-body', 'queue-group', 'proposal-card', 'approve-button', 'approve-blocked-reason', 'reject-button', 'bulk-approve', 'attempt-approve', 'before-value', 'after-value', 'auto-applied-note', 'advisory-note', 'pending-count', 'governance-refusal', 'persona-select', 'persona-switch']),
  ...group(APPROVAL, ['agents-queue', 'effect-strip', 'effect-portfolio-findings']),
  ...group(DECISION, ['workflow-header', 'business-acceptance', 'review-panel', 'review-progress', 'acting-as', 'acting-as-note', 'evidence-panel', 'readiness-required', 'simulate-work', 'governance-mode', 'governance-mode-advice', 'governance-mode-advise', 'governance-mode-flag', 'governance-mode-select', 'governance-mode-set', 'governance-mode-set-by', 'governance-mode-value', 'workflow-governance-mode', 'workflow-notice', 'move-bar', 'move-back', 'move-back-offer', 'move-forward', 'forward-reason', 'deliverable-switcher']),
  // A slot held after a purge of a restricted issue (packet 13, 6.4): the mark cannot be switched off.
  ...group(DECISION, ['held-slot']),
  ...group(BOARD, ['stage-rail', 'rail-move-back', 'stage-workspace', 'next-step', 'next-step-label', 'stage-drawer-work-products', 'stage-drawer-agent-assists', 'stage-drawer-core-four', 'stage-drawer-evidence', 'stage-drawer-moves']),
  ...group(AUDIT, ['agents-audit', 'audit-trail', 'audit-list', 'audit-event', 'run-history']),
  ...group(RECORD, ['record-access', 'record-access-reason', 'record-back', 'record-cancel', 'record-changes', 'record-close', 'record-edit', 'record-fields', 'record-findings', 'record-form', 'record-guidance', 'record-not-sent', 'record-panel', 'record-portfolio', 'record-related', 'record-review', 'record-send', 'record-source', 'record-viewing-as', 'record-fields-section', 'record-findings-section', 'record-acceptances-section', 'record-related-section', 'record-changes-section', 'ref-panel', 'citation-marker', 'draft-document']),
  ...group('The role queues are the body of the By role screen; only the seat gaps are a part.', ['role-summary', 'role-counts', 'role-person', 'role-item', 'role-waiting', 'role-coming']),
  ...group(SHELL, ['labels-toggle', 'portfolio-menu', 'portfolio-preview', 'portfolio-preview-load', 'portfolio-preview-load-note', 'portfolio-preview-note', 'portfolio-preview-parent', 'portfolio-preview-return', 'portfolio-preview-status', 'portfolio-switcher', 'portfolio-switcher-name', 'portfolio-switcher-parent', 'scope-banner', 'scope-banner-count', 'scope-banner-name', 'scope-banner-partial', 'scope-banner-reset', 'page-title', 'prototype-marker', 'topbar-eyebrow', 'unloaded-deliverable', 'unloaded-deliverable-load']),
  ...group('Resets the local demo state: it must always be reachable.', ['reset-demo']),
  ...group(APPROVAL, ['approvals-screen', 'approvals-headline', 'approvals-proposal-count', 'approvals-review-count', 'approvals-hidden-count', 'approvals-proposals', 'approvals-reviews', 'approvals-review-row', 'approvals-move-row', 'approvals-review-blocked', 'approvals-open-decision', 'approvals-audit', 'workflow-decision-view']),
  ...group('Says how many decisions wait on a screen that is hidden, and links to the Approvals screen.', ['decisions-waiting']),
  ...group(SHELL, ['not-available', 'not-available-home', 'preview-badge', 'scope-banner-left-out', 'book-left-out']),
  ...group(SLIDE_TOOL, ['basket-item-unavailable', 'pack-left-out']),
  ...group(SLIDE_TOOL, ['add-to-slides', 'slide-hover-preview', 'basket-button', 'basket-clear', 'basket-count', 'basket-down', 'basket-export', 'basket-footer-text', 'basket-item', 'basket-item-title', 'basket-list', 'basket-live', 'basket-name', 'basket-remove', 'basket-thumb', 'basket-toast', 'basket-up', 'entity-list', 'entity-option', 'entity-search', 'export-pack', 'export-pack-go', 'pack-preview', 'export-done', 'export-status', 'order-item', 'order-list', 'opt-narrative', 'opt-outcome-summaries', 'opt-role-queue', 'opt-topn', 'opt-verdicts', 'slide-viewer', 'viewer-next', 'viewer-prev', 'viewer-title', 'builder-error', 'builder-export', 'builder-footer-text', 'builder-problem', 'deck-name', 'deck-preview', 'kind-list', 'dialog-footer', 'slides-builder', 'slides-section-build', 'slides-basket-card', 'slides-section-preview']),
]);

/**
 * Ids built from a template: the static start, with the reason (or the part that owns it
 * when a part lists the prefix itself).
 */
export const NOT_SWITCHABLE_PREFIXES: Readonly<Record<string, string>> = {
  'about-step-': BODY,
  'estate-class-': ESTATE,
  'estate-config-id-': ESTATE,
  'estate-config-projects-': ESTATE,
  'estate-config-class-': ESTATE,
  'estate-config-open-': ESTATE,
  'estate-score-': ESTATE,
  'estate-score-detail-': ESTATE,
  'estate-silo-projects-': ESTATE,
  'estate-silo-': ESTATE,
  'estate-gap-': ESTATE,
  'estate-map-': ESTATE,
  'estate-approve-': ESTATE,
  'estate-project-': ESTATE,
  'pilot-card-': BODY,
  'pilot-measure-': BODY,
  'stage-': 'Stage columns of the lifecycle board and the stage rows of Home: ' + BODY,
  'stage-reviews-': BOARD,
  'role-count-': BODY,
  'role-count-value-': BODY,
  'rail-': BOARD,
  'rail-dots-': BOARD,
  'readiness-': HEADLINE,
  'queue-filter-': DECISION,
  'audit-filter-': AUDIT,
  'evidence-': DECISION,
  'evidence-conditions-': DECISION,
  'evidence-conditional-': DECISION,
  'evidence-conditions-input-': DECISION,
  'review-': DECISION,
  'review-holder-': DECISION,
  'review-needs-': DECISION,
  'review-blocked-': DECISION,
  'review-reason-': DECISION,
  'portfolio-toggle-': SHELL,
  'portfolio-option-': SHELL,
  'nav-': SHELL,
  'theme-': SHELL,
  'placeholder-': SHELL,
  'mode-': SLIDE_TOOL,
  'scope-type-': SLIDE_TOOL,
  'pack-': SLIDE_TOOL,
  'pick-': SLIDE_TOOL,
};

/**
 * Blocks that are links, or that follow one switchable part, so 32.3 hides them
 * when that part is hidden: a `link` goes when the section it leads to is hidden
 * (a link in text becomes plain text); a block that `follows` a part goes with it.
 */
export type LinkBlock = { kind: 'link'; leadsTo: SectionId } | { kind: 'follows'; section: SectionId };

export const LINK_BLOCKS: Readonly<Record<string, LinkBlock>> = {
  'link-workflow': { kind: 'link', leadsTo: 'workflow' },
  'walkthrough-link': { kind: 'link', leadsTo: 'workflow' },
  'open-workflow-as': { kind: 'link', leadsTo: 'workflow' },
  'blueprint-open-builder': { kind: 'link', leadsTo: 'slides' },
  'basket-open-builder': { kind: 'link', leadsTo: 'slides' },
  'portfolio-preview-plan': { kind: 'link', leadsTo: 'about' },
  'effect-deliverable-link': { kind: 'link', leadsTo: 'deliverable' },
  'plan-late-tile': { kind: 'follows', section: 'plan.dependencies' },
  'plan-headline': { kind: 'follows', section: 'plan.totals' },
};

/** Every id a switchable part names, its root ids first. */
export const SWITCHABLE_TEST_IDS: readonly string[] = SECTIONS.flatMap((s) => [...(typeof s.rootTestId === 'string' ? [s.rootTestId] : s.rootTestId ?? []), ...(s.testIds ?? [])]);

/** Every id prefix a switchable part names. */
export const SWITCHABLE_ID_PREFIXES: readonly string[] = SECTIONS.flatMap((s) => s.testIdPrefixes ?? []);
