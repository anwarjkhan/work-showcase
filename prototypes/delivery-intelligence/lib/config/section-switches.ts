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

// Estate discovery (08.8) is a preview in the sample build and has no entry in production, which means off.
const SAMPLE: SwitchTable = { ...table(SAMPLE_ON, () => on()), estate: { state: 'preview' } };

/**
 * Production is written out by hand. Existing entries are listed as off; the
 * product owner turns each on (everywhere, for chosen portfolios or as a
 * preview) when it is ready, so going live is a setting, not a release. An entry
 * left out is off too, so a new section starts hidden until someone adds it
 * here. Home and Approvals are always on.
 */
const PRODUCTION: SwitchTable = {
  'hierarchy': OFF, 'plan': OFF, 'global': OFF,
  'lifecycle': OFF, 'workflow': OFF, 'roles': OFF,
  'agents': OFF, 'deliverable': OFF, 'blueprint': OFF,
  'evidence': OFF, 'slides': OFF, 'about': OFF,
  'portfolio.disagreements': OFF, 'portfolio.shape': OFF, 'portfolio.programmes': OFF,
  'portfolio.stages': OFF, 'portfolio.findings': OFF, 'portfolio.comparison': OFF,
  'hierarchy.model': OFF, 'hierarchy.explorer': OFF,
  'deliverable.outcomes': OFF, 'deliverable.work': OFF, 'deliverable.evidence': OFF,
  'deliverable.raid': OFF, 'deliverable.milestones': OFF, 'deliverable.pod': OFF,
  'deliverable.why': OFF, 'deliverable.status-report': OFF,
  'plan.totals': OFF, 'plan.timeline': OFF, 'plan.dependencies': OFF,
  'global.map': OFF, 'global.list': OFF, 'global.regions': OFF,
  'lifecycle.cross-cutting': OFF,
  'agents.catalogue': OFF, 'agents.run': OFF,
  'workflow.agents': OFF, 'workflow.history': OFF,
  'roles.seat-gaps': OFF,
  'guided-demo': OFF,
  'slide.decisions': OFF, 'slide.portfolio-headline': OFF, 'slide.portfolio-rag': OFF,
  'slide.portfolio-disagreements': OFF, 'slide.portfolio-programmes': OFF, 'slide.portfolio-stages': OFF,
  'slide.portfolio-findings': OFF, 'slide.portfolio-quarter': OFF, 'slide.portfolio-hubs': OFF,
  'slide.portfolio-brief': OFF, 'slide.role-queue': OFF, 'slide.node-overview': OFF,
  'slide.node-deliverables': OFF, 'slide.node-plan': OFF, 'slide.node-risks': OFF,
  'slide.node-disagreements': OFF, 'slide.td-verdict': OFF, 'slide.td-readiness': OFF,
  'slide.td-outcomes': OFF, 'slide.td-findings': OFF, 'slide.td-plan': OFF,
  'slide.td-raid': OFF, 'slide.td-pdlc': OFF, 'slide.td-pod': OFF,
  'slide.td-jira-map': OFF, 'slide.td-status': OFF, 'slide.outcome-summary': OFF,
  'slide.outcome-criteria': OFF, 'slide.outcome-work': OFF, 'slide.outcome-evidence': OFF,
  'slide.blueprint-templates': OFF, 'slide.blueprint-capabilities': OFF, 'slide.blueprint-hierarchy': OFF,
  'slide.blueprint-mapping': OFF, 'slide.blueprint-fields': OFF, 'slide.blueprint-governance': OFF,
  'slide.blueprint-workflows': OFF, 'slide.blueprint-autonomy': OFF, 'slide.blueprint-rollout': OFF,
  'agent.requirements-structuring': OFF, 'agent.outcome-mapping': OFF, 'agent.control-evidence-check': OFF,
  'agent.release-readiness': OFF, 'agent.raid-quality': OFF, 'agent.dependency-discovery': OFF,
  'agent.portfolio-reconciliation': OFF, 'agent.status-reporting': OFF, 'agent.executive-briefing': OFF,
};

/**
 * The browser-test build: the sample book with one screen hidden (`evidence`),
 * one part hidden (`plan.dependencies`) and the map left out of one portfolio
 * (`pf-ccr`). 32.3 may change this to suit its browser tests.
 */
const TEST: SwitchTable = { ...SAMPLE, evidence: OFF, 'plan.dependencies': OFF, 'global.map': on(['pf-ccr']) };

export const SECTION_SWITCHES: Record<SectionsProfile, SwitchTable> = { sample: SAMPLE, production: PRODUCTION, test: TEST };
