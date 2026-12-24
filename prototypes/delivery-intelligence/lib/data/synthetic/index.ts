/**
 * Synthetic portfolio generator (deliverable D2).
 *
 * `createSyntheticPortfolio(seed)` is deterministic: the same seed always gives
 * deeply equal data. There is no `Math.random` and no wall-clock time; every
 * date derives from the demo clock (8 March 2027).
 *
 * Layout of this folder:
 *   random.ts     seeded random helper
 *   dates.ts      date and sprint helpers
 *   reference.ts  hubs, people, pods, agent identities, sprints
 *   catalogue.ts  hand-written investment requests, programmes and deliverables
 *   hierarchy.ts  book-of-record records built from the catalogue
 *   outcomes.ts   outcomes and acceptances
 *   workitems.ts  Epics, story-level items and sub-tasks
 *   evidence.ts   evidence records that follow each deliverable's PDLC stage
 *   raid.ts       RAID items, dependencies and milestones
 *   story.ts      the pinned hero and workflow-story records
 *   core-team.ts  Core Four join dates and the deliberate gaps (rules R15, R16)
 *   runs.ts       PDLC runs
 */
import { DEMO_CLOCK } from '@/lib/config/clock';
import { HERO_DELIVERABLE_ID, WORKFLOW_DELIVERABLE_ID } from '@/lib/config/story';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import type { PortfolioData, SourceFreshness, SourceSystemId } from '@/lib/types';
import { settleCoreTeamDates } from './core-team';
import { buildEvidence } from './evidence';
import { catalogueFor, LOADABLE_FUNCTIONS } from './catalogue';
import { buildHierarchy } from './hierarchy';
import { buildOutcomes, finalizeAcceptance } from './outcomes';
import { buildRaidAndDependencies } from './raid';
import { Rng } from './random';
import { buildReference } from './reference';
import { applyGovernance } from './governance';
import { buildPdlcRuns } from './runs';
import { buildStoryRecords } from './story';
import { buildWorkItems } from './workitems';

export const DEFAULT_SEED = 20270308;

/** Functions the synthetic source can add to the default book on request (design section 17). */
export const SYNTHETIC_LOADABLE_FUNCTIONS: readonly string[] = Object.keys(LOADABLE_FUNCTIONS);

export interface SyntheticOptions {
  /**
   * Node ids of functions to include beyond the default book, e.g. `['treasury']`.
   * Their records come after the default ones and draw from their own seeded
   * streams, so every default record is identical with or without them (tested).
   */
  functions?: readonly string[];
}

/**
 * A sample source's freshness: as of its sync time, with no projects, failures or unreadable records. Sample data is
 * never called stale (packet 12, section 5, rule 7); the limits only keep the shape the database build has.
 * Jira's 15 is `JIRA_CONFIG.staleAfterMinutes`, written out so the static app never bundles the sync config; a test
 * checks the two agree.
 */
export function sampleFreshness(system: SourceSystemId, lastSyncedAt: string, recordCount: number): SourceFreshness {
  const limitMinutes = system === 'work-tracker' ? 15 : PORTFOLIO_FEED.staleAfterMinutes;
  return { system, asOf: lastSyncedAt, lastSyncedAt, recordCount, projects: [], lastFailure: null, unreadable: [], waitingForPerson: [], limitMinutes };
}

export function createSyntheticPortfolio(seed: number = DEFAULT_SEED, options: SyntheticOptions = {}): PortfolioData {
  const catalogue = catalogueFor(options.functions);
  const root = new Rng(seed);
  const ref = buildReference(root);
  const hierarchy = buildHierarchy(root, ref, catalogue);
  const outcomePlan = buildOutcomes(root, hierarchy);
  const story = buildStoryRecords(ref);
  const generated = buildWorkItems(root, hierarchy, ref, outcomePlan);
  const acceptance = finalizeAcceptance(root, outcomePlan, hierarchy, generated.items);
  const workItems = [...story.workItems, ...generated.items];
  settleCoreTeamDates(hierarchy.deliverables, workItems);
  const builtEvidence = [...story.evidence, ...buildEvidence(root, hierarchy, outcomePlan, acceptance, generated.items)];
  const raidPlan = buildRaidAndDependencies(root, hierarchy, ref, outcomePlan, workItems);
  const raid = [...story.raid, ...raidPlan.raid];
  const pdlcRuns = buildPdlcRuns(hierarchy, builtEvidence);
  // Draws no random numbers, so it changes nothing above.
  const evidence = [...builtEvidence, ...applyGovernance(hierarchy.deliverables, pdlcRuns)];

  return {
    meta: {
      sourceId: 'synthetic',
      sourceKind: 'synthetic',
      seed,
      generatedAt: DEMO_CLOCK.now,
      asOf: DEMO_CLOCK.today,
      freshness: [
        sampleFreshness('portfolio-system', '2027-03-07T22:00:00.000Z', hierarchy.deliverables.length + hierarchy.pmNodes.length + hierarchy.investmentRequests.length),
        sampleFreshness('work-tracker', '2027-03-08T06:00:00.000Z', workItems.length + raid.length),
        sampleFreshness('test-harness', '2027-03-08T06:30:00.000Z', evidence.filter((e) => e.source === 'test-harness').length),
        sampleFreshness('document-store', '2027-03-07T20:00:00.000Z', evidence.filter((e) => e.source === 'document-store').length),
        sampleFreshness('control-register', '2027-03-07T18:00:00.000Z', evidence.filter((e) => e.source === 'control-register').length),
        sampleFreshness('release-tool', '2027-03-07T18:30:00.000Z', evidence.filter((e) => e.source === 'release-tool').length),
      ],
      heroDeliverableId: HERO_DELIVERABLE_ID,
      workflowDeliverableId: WORKFLOW_DELIVERABLE_ID,
    },
    portfolios: catalogue.portfolios.map((p) => ({ ...p })),
    investmentRequests: hierarchy.investmentRequests,
    pmNodes: hierarchy.pmNodes,
    deliverables: hierarchy.deliverables,
    outcomes: [...story.outcomes, ...outcomePlan.outcomes],
    criteria: [...story.criteria, ...outcomePlan.criteria],
    workItems,
    evidence,
    raid,
    dependencies: raidPlan.dependencies,
    milestones: [...story.milestones, ...raidPlan.milestones],
    hubs: ref.hubs,
    pods: ref.pods,
    people: ref.people,
    agentIdentities: ref.agentIdentities,
    sprints: ref.sprints,
    pdlcRuns,
  };
}
