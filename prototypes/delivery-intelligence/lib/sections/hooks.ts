'use client';

/**
 * Hooks that answer "what may this show?" (work packet 32, section 6).
 * They read the build's switches (or a `SectionsProvider` override) and the store's scope.
 * Hiding is not access control: hidden code and data still ship in the files.
 */
import { useCallback, useMemo } from 'react';
import { AGENT_IDS } from '@/lib/agents/catalogue';
import { ROUTES, type RouteId } from '@/lib/config/routes';
import { SECTIONS, type SectionId } from '@/lib/config/sections';
import { useSectionScope, useSectionsConfig } from './context';
import { useActingAs, useEngineResult, usePortfolioData, useProposals, useScope, useScopeId } from '@/lib/store/hooks';
import { waitingDecisions, type WaitingDecisions } from './decisions';
import type { SectionView } from './evaluate';
import { targetOfHref, type HrefTarget } from './href';
import { evaluateFacts, evaluateForBook, evaluateForDeliverable, evaluateInScope, scopeFacts, type SectionsConfig } from './scope';
import type { AgentId, PortfolioData } from '@/lib/types';

/** The view of one entry for the current scope. */
export function useSection(id: SectionId): SectionView {
  const data = usePortfolioData();
  const scopeId = useScopeId();
  return evaluateInScope(id, useSectionsConfig(), data, scopeId);
}

/** The view of one entry for the whole loaded book (for lists that read every portfolio). */
export function useBookSection(id: SectionId): SectionView {
  return evaluateForBook(id, useSectionsConfig(), usePortfolioData());
}

/** A test for any entry: is it shown somewhere in the whole loaded book? */
export function useBookVisible(): (id: SectionId) => boolean {
  const data = usePortfolioData();
  const config = useSectionsConfig();
  return useCallback((id) => evaluateForBook(id, config, data).visible, [data, config]);
}

/** The view of one entry for one deliverable: judged by that deliverable's own portfolio, not the scope chosen in the switcher. */
export function useSectionFor(id: SectionId, deliverableId: string): SectionView {
  return evaluateForDeliverable(id, useSectionsConfig(), usePortfolioData(), deliverableId);
}

/** A test for any deliverable id: is it shown by this entry? Judged by each deliverable's own portfolio. */
export function useDeliverableAllowed(id: SectionId): (deliverableId: string) => boolean {
  const data = usePortfolioData();
  const config = useSectionsConfig();
  return useCallback((deliverableId: string) => evaluateForDeliverable(id, config, data, deliverableId).visible, [id, config, data]);
}

/** The agents that may be offered: in the scope in view, or (`book`) somewhere in the whole book, as the Agent centre lists them. */
export function useShownAgents(where: 'scope' | 'book'): AgentId[] {
  const data = usePortfolioData();
  const scopeId = useScopeId();
  const config = useSectionsConfig();
  return useMemo(() => AGENT_IDS.filter((id) => evaluateInScope(`agent.${id}`, config, data, where === 'book' ? 'all' : scopeId).visible), [where, data, scopeId, config]);
}

/** May this agent be offered for this deliverable? Judged by the deliverable's own portfolio. */
export function useAgentAllowed(deliverableId: string): (agentId: AgentId) => boolean {
  const data = usePortfolioData();
  const config = useSectionsConfig();
  return useCallback((agentId) => evaluateForDeliverable(`agent.${agentId}`, config, data, deliverableId).visible, [config, data, deliverableId]);
}

/** Visible when the address leads to a screen or part that is shown (a fragment or another site always is). Pure; no hook. */
export function hrefVisible(href: string, config: SectionsConfig, data: PortfolioData, scopeId: string, opts: { allowWorkflowDecision?: boolean } = {}): boolean {
  const target = targetOfHref(href);
  if (!target) return true;
  return targetVisible(target, config, data, scopeId, opts);
}

export function targetVisible(target: HrefTarget, config: SectionsConfig, data: PortfolioData, scopeId: string, opts: { allowWorkflowDecision?: boolean } = {}): boolean {
  if (target.deliverableId !== undefined) {
    const view = evaluateForDeliverable(target.section, config, data, target.deliverableId);
    if (view.visible) return true;
    return target.screen === 'workflow' && opts.allowWorkflowDecision === true;
  }
  return evaluateInScope(target.section, config, data, scopeId).visible;
}

/** Is this address shown? Used by links and by anything that would push an address. */
export function useHrefVisible(): (href: string, opts?: { allowWorkflowDecision?: boolean }) => boolean {
  const data = usePortfolioData();
  const scopeId = useScopeId();
  const config = useSectionsConfig();
  return useCallback((href, opts) => hrefVisible(href, config, data, scopeId, opts), [config, data, scopeId]);
}


/**
 * The decisions waiting in the current scope (or, with `ids`, in a chosen set of deliverables).
 * Always the scope as chosen in the switcher: a decision is never narrowed away by a switch.
 */
export function useWaitingDecisions(): WaitingDecisions {
  const data = usePortfolioData();
  const results = useEngineResult();
  const proposals = useProposals();
  const actingAs = useActingAs();
  const scope = useScope(null);
  const config = useSectionsConfig();
  return useMemo(
    () => waitingDecisions(data, results, proposals, actingAs, scope.deliverableIds, config, scope.id),
    [data, results, proposals, actingAs, scope.deliverableIds, scope.id, config],
  );
}

/** True when the Approvals screen should be offered in the navigation: a waiting decision has a hidden own screen, or the Agent centre is hidden. */
export function useShowApprovals(): boolean {
  const waiting = useWaitingDecisions();
  const agents = useSection('agents');
  return waiting.hiddenCount > 0 || !agents.visible;
}

/** The view of every screen for the current scope, in one pass (the navigation). */
export function useScreenViews(): Record<RouteId, SectionView> {
  const data = usePortfolioData();
  const scopeId = useScopeId();
  const config = useSectionsConfig();
  return useMemo(() => Object.fromEntries(ROUTES.map((r) => [r.id, evaluateInScope(r.id, config, data, scopeId)])) as Record<RouteId, SectionView>, [data, scopeId, config]);
}

/**
 * Which deliverable the "Deliverable detail" and "PDLC workflow" navigation items open: the pinned one when its own
 * portfolio is included (whatever the scope in the switcher), else the first included one, those in the scope first,
 * else none (then the item is not offered).
 */
export function useNavDeliverable(screen: 'deliverable' | 'workflow', pinnedId: string | null | undefined): string | null {
  const data = usePortfolioData();
  const allowed = useDeliverableAllowed(screen);
  const inScope = useScope(null).deliverableIds;
  return useMemo(() => {
    const included = data.deliverables.filter((d) => allowed(d.id));
    return (included.find((d) => d.id === pinnedId) ?? included.find((d) => inScope.has(d.id)) ?? included[0])?.id ?? null;
  }, [data, allowed, inScope, pinnedId]);
}

/**
 * What the screen in view leaves out of the current scope, for the scope banner: the portfolios (and, last,
 * "deliverables in no portfolio") that the screen or any shown part of it leaves out. Empty when nothing is.
 */
export function useLeftOut(): string[] {
  return useLeftOutOf(useScopeId());
}

/** The same for a screen that reads the whole book whatever the scope. */
export function useBookLeftOut(): string[] {
  return useLeftOutOf('all');
}

function useLeftOutOf(scopeId: string): string[] {
  const data = usePortfolioData();
  const config = useSectionsConfig();
  const nearest = useSectionScope();
  return useMemo(() => {
    if (!nearest) return [];
    const facts = scopeFacts(data, scopeId);
    const ids: SectionId[] = [nearest.id, ...SECTIONS.filter((s) => s.parent === nearest.id).map((s) => s.id)];
    const out = new Set<string>();
    let unassigned = false;
    for (const id of ids) {
      const view = evaluateFacts(id, config, facts);
      if (!view.visible) continue;
      for (const p of view.leftOut) out.add(p);
      if (facts.hasUnassigned && !view.includesUnassigned) unassigned = true;
    }
    return [...data.portfolios.filter((p) => out.has(p.id)).map((p) => p.name), ...(unassigned ? ['deliverables in no portfolio'] : [])];
  }, [data, scopeId, config, nearest]);
}
