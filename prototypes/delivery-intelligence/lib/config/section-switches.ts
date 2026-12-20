/**
 * Which sections are on, off, in preview or on for chosen portfolios (work
 * packet 32, section 3). Read at build time; a change takes effect at the next
 * build until the Settings tab exists.
 *
 * An entry with no switch is OFF, so a new section starts hidden. Hiding is not
 * access control: the hidden section's code and data are still in the files.
 *
 * Profiles (`NEXT_PUBLIC_SECTIONS_PROFILE`, checked by scripts/sections-profile.mjs):
 *  - `sample`: everything on, as the app has always been. The default for a synthetic build.
 *  - `production`: must be named for a database build. Existing entries are listed
 *    as off until the product owner turns them on; new entries are left out.
 *  - `test`: for the browser tests, synthetic data only.
 */
import { SECTIONS, type SectionId } from './sections';

export type Switch =
  | { state: 'off' }
  | { state: 'preview' }
  | { state: 'chosen'; portfolios: string[] } // delivery portfolio ids
  | { state: 'on'; except: string[] };

export type SectionsProfile = 'sample' | 'production' | 'test';
export type SwitchTable = Partial<Record<SectionId, Switch>>;

export const SECTIONS_PROFILES: readonly SectionsProfile[] = ['sample', 'production', 'test'];

export const OFF: Switch = { state: 'off' };
const on = (except: string[] = []): Switch => ({ state: 'on', except });

/** Entries that can be switched: not `always`, not `fixed`. */
export const SWITCHABLE_IDS: readonly SectionId[] = SECTIONS.filter((s) => !s.always && !s.fixed).map((s) => s.id);

/**
 * Every switchable entry that exists today, written out. A new entry is not
 * here until someone adds it, and a test fails until they do, so nothing
 * appears or disappears by accident.
 */
const SAMPLE_ON: readonly SectionId[] = [
  'hierarchy', 'plan', 'global', 'lifecycle', 'workflow', 'roles', 'agents', 'deliverable', 'blueprint', 'evidence', 'slides', 'about',
  'portfolio.disagreements', 'portfolio.shape', 'portfolio.programmes', 'portfolio.stages', 'portfolio.findings', 'portfolio.comparison',
  'hierarchy.model', 'hierarchy.explorer',
  'deliverable.outcomes', 'deliverable.work', 'deliverable.evidence', 'deliverable.raid', 'deliverable.milestones', 'deliverable.pod', 'deliverable.why', 'deliverable.status-report',
  'plan.totals', 'plan.timeline', 'plan.dependencies',
  'global.map', 'global.list', 'global.regions',
  'lifecycle.cross-cutting',
  'agents.catalogue', 'agents.run',
  'workflow.agents', 'workflow.history',
  'roles.seat-gaps',
  'guided-demo',
  'slide.decisions', 'slide.portfolio-headline', 'slide.portfolio-rag', 'slide.portfolio-disagreements', 'slide.portfolio-programmes', 'slide.portfolio-stages', 'slide.portfolio-findings',
  'slide.portfolio-quarter', 'slide.portfolio-hubs', 'slide.portfolio-brief', 'slide.role-queue',
  'slide.node-overview', 'slide.node-deliverables', 'slide.node-plan', 'slide.node-risks', 'slide.node-disagreements',
  'slide.td-verdict', 'slide.td-readiness', 'slide.td-outcomes', 'slide.td-findings', 'slide.td-plan', 'slide.td-raid', 'slide.td-pdlc', 'slide.td-pod', 'slide.td-jira-map', 'slide.td-status',
  'slide.outcome-summary', 'slide.outcome-criteria', 'slide.outcome-work', 'slide.outcome-evidence',
  'slide.blueprint-templates', 'slide.blueprint-capabilities', 'slide.blueprint-hierarchy', 'slide.blueprint-mapping', 'slide.blueprint-fields', 'slide.blueprint-governance', 'slide.blueprint-workflows', 'slide.blueprint-autonomy', 'slide.blueprint-rollout',
  'agent.requirements-structuring', 'agent.outcome-mapping', 'agent.control-evidence-check', 'agent.release-readiness', 'agent.raid-quality', 'agent.dependency-discovery', 'agent.portfolio-reconciliation', 'agent.status-reporting', 'agent.executive-briefing',
];

const table = (ids: readonly SectionId[], make: () => Switch): SwitchTable => Object.fromEntries(ids.map((id) => [id, make()]));

const SAMPLE: SwitchTable = table(SAMPLE_ON, () => on());

/**
 * Production lists the existing entries as off. The product owner turns each on
 * (everywhere, for chosen portfolios or as a preview) when it is ready; going
 * live is a setting, not a release. Home and Approvals are always on.
 */
const PRODUCTION: SwitchTable = table(SAMPLE_ON, () => ({ state: 'off' }));

/**
 * The browser-test build: the sample book with one screen hidden (`evidence`),
 * one part hidden (`plan.dependencies`) and the map left out of one portfolio
 * (`pf-ccr`). 32.3 may change this to suit its browser tests.
 */
const TEST: SwitchTable = { ...SAMPLE, evidence: OFF, 'plan.dependencies': OFF, 'global.map': on(['pf-ccr']) };

export const SECTION_SWITCHES: Record<SectionsProfile, SwitchTable> = { sample: SAMPLE, production: PRODUCTION, test: TEST };
