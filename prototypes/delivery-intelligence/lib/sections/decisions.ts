/**
 * Decisions that are waiting (work packet 32, section 5). Hiding a screen never hides a decision somebody has
 * to make: this module says which decisions wait, and whether each one's own screen is hidden, so the
 * Approvals screen, Home and the navigation can offer them.
 */
import { describeWorkflow, type NextReviewStep, type WorkflowView } from '@/lib/agents/workflow';
import type { EngineResult, PortfolioData, ProposedChange } from '@/lib/types';
import { evaluateForDeliverable, evaluateInScope, type SectionsConfig } from './scope';

export interface WaitingReview {
  deliverableId: string;
  step: NextReviewStep;
  /** The review is blocked (empty seat, one person in two seats): listed with its reason. */
  blocked: string | null;
  /** The workflow screen is hidden for this deliverable's portfolio, so the decision is only reachable here. */
  ownScreenHidden: boolean;
}

export interface WaitingProposal {
  proposal: ProposedChange;
  /** The Agent centre is hidden for this deliverable's portfolio. */
  ownScreenHidden: boolean;
}

export interface WaitingDecisions {
  proposals: WaitingProposal[];
  reviews: WaitingReview[];
  /** Decisions whose own screen is hidden: what Home counts. */
  hiddenCount: number;
}

/** The decision view opens while a review waits or a forward move is allowed (approving a gate does not move the stage by itself). */
export function decisionViewOpen(view: Pick<WorkflowView, 'nextReview' | 'forward'> | null): boolean {
  return view !== null && (view.nextReview !== null || view.forward.allowed);
}

/**
 * Every decision waiting for the deliverables in `ids`: proposals waiting for a named approver, and reviews
 * waiting on the current stage of each deliverable.
 */
export function waitingDecisions(
  data: PortfolioData,
  results: EngineResult,
  proposals: readonly ProposedChange[],
  actingAs: string,
  ids: ReadonlySet<string>,
  config: SectionsConfig,
  scopeId: string,
): WaitingDecisions {
  const agentsHiddenForScope = !evaluateInScope('agents', config, data, scopeId).visible;
  const waitingProposals: WaitingProposal[] = proposals
    .filter((p) => p.status === 'pending' && (p.deliverableId === null || ids.has(p.deliverableId)))
    .map((proposal) => ({
      proposal,
      ownScreenHidden: proposal.deliverableId === null ? agentsHiddenForScope : !evaluateForDeliverable('agents', config, data, proposal.deliverableId).visible,
    }));
  const reviews: WaitingReview[] = [];
  for (const d of data.deliverables) {
    if (!ids.has(d.id)) continue;
    const view = describeWorkflow(data, results, d.id, actingAs);
    if (!view?.nextReview) continue;
    reviews.push({ deliverableId: d.id, step: view.nextReview, blocked: view.nextReview.blocked, ownScreenHidden: !evaluateForDeliverable('workflow', config, data, d.id).visible });
  }
  const hiddenCount = waitingProposals.filter((p) => p.ownScreenHidden).length + reviews.filter((r) => r.ownScreenHidden).length;
  return { proposals: waitingProposals, reviews, hiddenCount };
}
