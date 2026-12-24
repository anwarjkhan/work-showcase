'use client';

import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeWorkflow } from '@/lib/agents/workflow';
import { WORKFLOW_DELIVERABLE_ID } from '@/lib/config/story';
import { terms } from '@/lib/config/terminology';
import { usePageMeta } from '@/components/shell';
import { EmptyState } from '@/components/ui';
import {
  useActingAs,
  useAuditTrail,
  useDemoActions,
  useDemoStore,
  useEngineResult,
  usePortfolioData,
  usePortfolioIndex,
  useProposals,
} from '@/lib/store';
import type { ActionResult } from '@/lib/types';
import { subscribeHash, takeMissedHash } from '@/lib/nav/hash';
import { UnloadedDeliverable } from '@/components/shell/UnloadedDeliverable';
import { SectionScopeProvider } from '@/lib/sections/context';
import { NotAvailable } from '@/components/sections/NotAvailable';
import { SectionPart, useView } from '@/components/sections/SectionGate';
import { useAgentAllowed } from '@/lib/sections/hooks';
import { decisionViewOpen } from '@/lib/sections/decisions';
import { WorkflowContext, type Notice, type WorkflowContextValue } from './context';
import { HistorySection } from './HistorySection';
import { buildHistory, deriveNextStep } from './model';
import { NextStepStrip } from './NextStepStrip';
import { StageRail } from './StageRail';
import { StageWorkspace } from './StageWorkspace';
import { WorkflowHeader } from './WorkflowHeader';

/**
 * Changes whenever the demo is reset, so the screen remounts with no stale
 * local state (playback, open forms, notices).
 */
function useResetEpoch(): number {
  const store = useDemoStore();
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    let prev = store.getState();
    return store.subscribe(() => {
      const s = store.getState();
      if (s.audit.length < prev.audit.length || (s.data === s.seed && prev.data !== prev.seed)) setEpoch((e) => e + 1);
      prev = s;
    });
  }, [store]);
  return epoch;
}

/** Persona preselected by a link such as `/lifecycle/<id>/#act-as=<personId>` (the By role screen uses it). */
export function parseActAsHash(hash: string): string | null {
  const m = /(?:^#|&)act-as=([^&]+)/.exec(hash);
  return m ? decodeURIComponent(m[1]!) : null;
}

function useActAsHash(): void {
  const actions = useDemoActions();
  const store = useDemoStore();
  useEffect(() => {
    // On arrival and on a hash change only, so a persona chosen by hand afterwards is not overridden.
    const apply = (hash: string = window.location.hash) => {
      const pid = parseActAsHash(hash);
      if (pid && store.getState().data.people.some((p) => p.id === pid)) actions.setActingAs(pid);
    };
    // A link that came while the page hydrated, which the router's first URL write has erased from the address (B12).
    const missed = takeMissedHash((h) => parseActAsHash(h) !== null);
    if (missed) apply(missed);
    apply();
    return subscribeHash(() => apply());
  }, [actions, store]);
}

/** PDLC workflow for one deliverable (`/lifecycle/[id]`). */
export function WorkflowScreen({ id }: { id: string }) {
  const epoch = useResetEpoch();
  useActAsHash();
  return <WorkflowBody key={`${id}:${epoch}`} id={id} />;
}

function WorkflowBody({ id }: { id: string }) {
  const data = usePortfolioData();
  const results = useEngineResult();
  const idx = usePortfolioIndex();
  const actions = useDemoActions();
  const actingAs = useActingAs();
  const allProposals = useProposals();
  const audit = useAuditTrail();
  const reducedMotion = Boolean(useReducedMotion());
  const screenShown = useView('workflow', id).visible;
  const agentsPartShown = useView('workflow.agents', id).visible;
  const agentAllowed = useAgentAllowed(id);

  const deliverable = idx.deliverables.get(id);
  const view = useMemo(() => describeWorkflow(data, results, id, actingAs), [data, results, id, actingAs]);
  const measures = results.deliverables[id];
  const stageAgent = view?.stages.find((s) => s.current)?.agentId ?? null;
  const agentPanel = agentsPartShown && (stageAgent === null || agentAllowed(stageAgent));
  const proposals = useMemo(() => allProposals.filter((p) => p.deliverableId === id), [allProposals, id]);
  const outcomes = useMemo(() => idx.outcomesByDeliverable.get(id) ?? [], [idx, id]);
  const evidence = useMemo(() => idx.evidenceByDeliverable.get(id) ?? [], [idx, id]);

  const [notice, setNotice] = useState<Notice | null>(null);
  const [playing, setPlaying] = useState<{ runId: string; startedAt: number } | null>(null);

  usePageMeta({ subtitle: deliverable ? `${deliverable.ref} ${deliverable.title}` : undefined, provenance: ['computed', 'scripted-agent', 'simulated'] });

  const act = useCallback(<T,>(fn: () => ActionResult<T>): ActionResult<T> => {
    const r = fn();
    setNotice(r.ok ? null : { tone: 'refused', text: r.reason });
    return r;
  }, []);

  const person = useCallback((pid: string | null | undefined) => (pid ? idx.people.get(pid) : undefined), [idx]);
  const personName = useCallback((pid: string | null | undefined) => (pid ? (idx.people.get(pid)?.name ?? 'an unassigned viewer') : 'nobody'), [idx]);

  const walkthrough = id === WORKFLOW_DELIVERABLE_ID;
  const next = useMemo(
    () =>
      view && measures
        ? deriveNextStep({
            view,
            measures,
            proposals,
            outcomes,
            criteriaByOutcome: idx.criteriaByOutcome,
            evidence,
            actingAs,
            personName: (p) => personName(p),
            walkthrough,
            playing: playing !== null,
            agentPanel,
          })
        : null,
    [view, measures, proposals, outcomes, idx, evidence, actingAs, personName, walkthrough, playing, agentPanel],
  );

  const actorFor = useCallback(
    (target: string) => {
      if (next && next.target === target && next.actAs && next.actAs !== actingAs) {
        actions.setActingAs(next.actAs);
        return next.actAs;
      }
      return actingAs;
    },
    [next, actingAs, actions],
  );

  // The orchestrated moment: all three measures complete, reached during this session.
  const complete =
    !!measures &&
    measures.readiness.state === 'ready' &&
    measures.workCompletion.computable &&
    measures.workCompletion.value.percent === 100 &&
    measures.acceptedOutcomes.computable &&
    measures.acceptedOutcomes.value.percent === 100;
  const wasComplete = useRef(complete);
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    if (complete && !wasComplete.current) setCelebrate(true);
    wasComplete.current = complete;
  }, [complete]);

  const history = useMemo(() => buildHistory({ data, deliverableId: id, run: view?.run, audit, proposals: allProposals }), [data, id, view, audit, allProposals]);

  const ctx = useMemo<WorkflowContextValue | null>(
    () =>
      deliverable && view && measures
        ? {
            id,
            deliverable,
            view,
            measures,
            outcomes,
            evidence,
            actingAs,
            person,
            personName,
            next,
            agentPanel,
            actions,
            actorFor,
            act,
            notice,
            clearNotice: () => setNotice(null),
            playing,
            startPlayback: (runId) => setPlaying({ runId, startedAt: performance.now() }),
            finishPlayback: () => setPlaying(null),
            reducedMotion,
          }
        : null,
    [deliverable, view, measures, id, outcomes, evidence, actingAs, person, personName, next, agentPanel, actions, actorFor, act, notice, playing, reducedMotion],
  );

  if (!deliverable || !ctx) {
    const missing = (
      <EmptyState
        variant="boxed"
        title={deliverable ? 'No PDLC workflow for this deliverable' : 'Deliverable not found'}
        description={`${terms.hierarchy.deliverableShort} ${id} has no workflow in the current data.`}
      />
    );
    return deliverable ? missing : <UnloadedDeliverable id={id} fallback={missing} />;
  }

  if (!screenShown) {
    // The screen is hidden for this portfolio, but a decision that waits can still be taken here: the review
    // and the evidence it needs, and the move. Nothing else of the screen.
    if (!decisionViewOpen(view)) return <NotAvailable what="The workflow" />;
    return (
      <WorkflowContext.Provider value={ctx}>
        <div className="flex flex-col gap-8" data-testid="workflow-decision-view" data-deliverable={id} data-stage={view?.run.currentStage}>
          <div className="flex flex-col gap-3">
            <WorkflowHeader celebrate={celebrate} complete={complete} />
            <StageWorkspace />
          </div>
        </div>
      </WorkflowContext.Provider>
    );
  }

  return (
    <WorkflowContext.Provider value={ctx}>
      <SectionScopeProvider scope={{ id: 'workflow', deliverableId: id }}>
      <div className="flex flex-col gap-8" data-testid="workflow-screen" data-deliverable={id} data-stage={view?.run.currentStage}>
        <div className="flex flex-col gap-3" data-testid="workflow-stage-board">
          <WorkflowHeader celebrate={celebrate} complete={complete} />
          <StageRail />
          {walkthrough || next ? <NextStepStrip celebrate={celebrate} /> : null}
          <StageWorkspace />
        </div>
        <SectionPart id="workflow.history" deliverableId={id}>
          <HistorySection items={history} runAgent={agentPanel && stageAgent !== null} />
        </SectionPart>
      </div>
      </SectionScopeProvider>
    </WorkflowContext.Provider>
  );
}
