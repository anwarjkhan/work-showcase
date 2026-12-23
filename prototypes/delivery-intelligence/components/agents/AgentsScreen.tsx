'use client';

/**
 * Agent centre (D12, route /agents).
 *
 * Deep links (URL hash). Each preselects an agent and a scope, or a tab; nothing
 * is run until the presenter presses Run. The workspace scrolls into view.
 *   #run-<agent-id>          any agent with its default scope, e.g.
 *                            #run-raid-quality (RAID quality, the portfolio),
 *                            #run-status-reporting (Status reporting, HERO_DELIVERABLE_ID),
 *                            #run-outcome-mapping, #run-dependency-discovery,
 *                            #run-portfolio-reconciliation, #run-executive-briefing,
 *                            #run-control-evidence-check, #run-release-readiness,
 *                            #run-requirements-structuring (workflow deliverable)
 *   #status-hero             Status reporting on HERO_DELIVERABLE_ID
 *   #outcomes-portfolio      Outcome mapping across the portfolio (shows T1 auto-applied and T4 advisory)
 *   #brief-portfolio         Executive briefing across the portfolio
 *   #reconcile-portfolio     Portfolio reconciliation across the portfolio
 *   #readiness-hero          Release readiness on HERO_DELIVERABLE_ID
 *   #requirements-workflow   Requirements structuring on WORKFLOW_DELIVERABLE_ID
 *   #audit, #history         open the audit trail or the run history tab
 *
 * Test ids for scripted demos: run-button, skip-button, run-view[data-done],
 * run-summary, portfolio-findings-count, headline-findings, proposal-card
 * [data-proposal-id][data-status], approve-button, attempt-approve,
 * governance-refusal, persona-select, effect-strip, audit-event[data-action].
 *
 * Reset demo: local state is tagged with the first audit event it was created
 * under; when the store is reset that event disappears and the screen falls
 * back to its initial state (no stale run, effect or refusal).
 */
import { Bot, Scale, ScrollText, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ProvenanceBadge } from '@/components/shell';
import { DemoNote, Section, SectionHeading, StatTile, TabPanel, Tabs } from '@/components/ui';
import { playbackAt, playbackDuration, type AgentRunScope } from '@/lib/agents';
import { RULE_DESCRIPTIONS } from '@/lib/config/thresholds';
import { PRESENTER_PERSON_ID } from '@/lib/config/story';
import { BookLeavesOut } from '@/components/sections/LeavesOut';
import { SectionGate, SectionPart } from '@/components/sections/SectionGate';
import { useBookSection, useShownAgents } from '@/lib/sections/hooks';
import { useActingAs, useAgentRuns, useAuditTrail, useBookOf, useBookSnapshot, useDemoActions, useDemoState, useDemoStore, useProposals, useStatusDrafts } from '@/lib/store';
import type { AgentId, AuditEvent, PortfolioData } from '@/lib/types';
import { subscribeHash } from '@/lib/nav/hash';
import { ApprovalQueue, proposersAmong } from './ApprovalQueue';
import { AuditTrail, RunHistory } from './AuditTrail';
import { Catalogue, GovernanceSummary } from './Catalogue';
import { capital, countWord, defaultScope, isAgentIdentity, isScopeValid, parseHash, presets as buildPresets, runCheck, type Preset } from './model';
import { RefPanelProvider } from './RefPanel';
import { RunConsole } from './RunConsole';
import { useApprovalDesk } from './useApprovalDesk';

interface Ui {
  /** First audit event when this state was written (see header). */
  marker: AuditEvent | undefined;
  /** Hash this state has taken into account. */
  appliedHash: string;
  agentId: AgentId;
  scope: AgentRunScope;
  activeRunId: string | null;
  /** Playback of a run just started from the console; null shows it complete. */
  play: { runId: string; startMs: number } | null;
  runError: string | null;
  tab: 'audit' | 'history';
}

const DEFAULT_AGENT: AgentId = 'raid-quality';

function initialUi(data: PortfolioData, agents: readonly AgentId[], hash: string, marker: AuditEvent | undefined): Ui {
  const target = parseHash(hash, data, agents);
  const agentId = target?.agentId ?? DEFAULT_AGENT;
  return {
    marker,
    appliedHash: hash,
    agentId,
    scope: target?.scope ?? defaultScope(agentId, data),
    activeRunId: null,
    play: null,
    runError: null,
    tab: target?.tab ?? 'audit',
  };
}

// Location hash as an external store, so deep links work after hydration and on later hash changes.
const readHash = () => window.location.hash;
const serverHash = () => '';

const selectFirstAudit = (s: { audit: AuditEvent[] }) => s.audit[0];

/** The Agent centre. The approval desk (queue, refusals, effect) is shared with the Approvals screen. */
export function AgentsScreen() {
  return (
    <SectionGate id="agents">
      <RefPanelProvider>
        <AgentsBody />
      </RefPanelProvider>
    </SectionGate>
  );
}

function AgentsBody() {
  const store = useDemoStore();
  const actions = useDemoActions();
  // The whole loaded book, with whatever this section leaves out taken away (unchanged when nothing is left out).
  const { data, results, deliverableIds } = useBookSnapshot('agents');
  // The agents offered, and the book the run console may start them on.
  const agents = useShownAgents('book');
  const bookOf = useBookOf();
  const consoleData = bookOf(['agents.run']).data;
  const consoleShown = useBookSection('agents.run').visible && agents.length > 0;
  const runs = useAgentRuns();
  const allProposals = useProposals();
  // A proposal about a deliverable the section leaves out is not listed or counted here.
  const proposals = useMemo(() => allProposals.filter((p) => p.deliverableId === null || deliverableIds.has(p.deliverableId)), [allProposals, deliverableIds]);
  const drafts = useStatusDrafts();
  const audit = useAuditTrail();
  const actingAs = useActingAs();
  const firstAudit = useDemoState(selectFirstAudit);
  const hash = useSyncExternalStore(subscribeHash, readHash, serverHash);
  const reduce = useReducedMotion() ?? false;

  const [raw, setRaw] = useState<Ui>(() => initialUi(consoleData, agents, '', undefined));
  // A reset (or the first render) invalidates local state; derive the effective state.
  let ui = raw.marker === firstAudit ? raw : initialUi(consoleData, agents, hash, firstAudit);
  if (ui.appliedHash !== hash) {
    const target = parseHash(hash, consoleData, agents);
    ui = { ...ui, appliedHash: hash, ...(target?.agentId ? { agentId: target.agentId, scope: target.scope } : {}), ...(target?.tab ? { tab: target.tab } : {}) };
  }
  if (ui !== raw) setRaw(ui);

  /** Writes local state, keeping it valid across store changes made by the same handler. */
  const write = useCallback(
    (before: AuditEvent | undefined, patch: (u: Ui) => Partial<Ui>) => {
      const after = store.getState().audit[0];
      setRaw((prev) => {
        const base = prev.marker === before ? prev : initialUi(consoleData, agents, prev.appliedHash, before);
        return { ...base, ...patch(base), marker: after };
      });
    },
    [store, consoleData, agents],
  );
  const markerNow = () => store.getState().audit[0];

  // Scroll a deep-linked target into view (no state change).
  useEffect(() => {
    const target = parseHash(hash, consoleData, agents);
    if (!target) return;
    const el = document.getElementById(target.tab ? 'agent-audit' : 'agent-workspace');
    el?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    // Only when the hash changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hash]);

  // If the presenter leaves while acting as an agent identity, hand the persona back.
  const actingRef = useRef(actingAs);
  useEffect(() => {
    actingRef.current = actingAs;
  }, [actingAs]);
  useEffect(
    () => () => {
      if (isAgentIdentity(store.getState().data, actingRef.current)) actions.setActingAs(PRESENTER_PERSON_ID);
    },
    [actions, store],
  );

  // --- Playback clock -----------------------------------------------------------
  const activeRun = ui.activeRunId ? runs.find((r) => r.id === ui.activeRunId) : undefined;
  const [now, setNow] = useState(0);
  const play = ui.play && activeRun && ui.play.runId === activeRun.id && !reduce ? ui.play : null;
  const total = activeRun ? playbackDuration(activeRun) : 0;
  useEffect(() => {
    if (!play) return;
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      if (t - play.startMs > total + 100) window.clearInterval(id);
    }, 50);
    return () => window.clearInterval(id);
  }, [play, total]);
  const elapsed = play ? Math.max(0, now - play.startMs) : Number.POSITIVE_INFINITY;
  const playback = activeRun ? playbackAt(activeRun, elapsed) : null;
  const playing = Boolean(play && playback && !playback.done);

  // --- Derived --------------------------------------------------------------------
  // The agent and scope chosen, or the first that is offered: each agent may leave out portfolios of its own.
  const agentId = agents.includes(ui.agentId) ? ui.agentId : (agents[0] ?? ui.agentId);
  const choicesFor = (id: AgentId) => bookOf(['agents.run', `agent.${id}`]).data;
  const choices = choicesFor(agentId);
  const scope = agentId === ui.agentId && isScopeValid(agentId, ui.scope, choices) ? ui.scope : defaultScope(agentId, choices);
  const presetList = buildPresets(consoleData, agents).filter((p) => isScopeValid(p.agentId, p.scope, choicesFor(p.agentId)));
  const desk = useApprovalDesk({ agentId });
  const runProposals = activeRun ? proposals.filter((p) => p.runId === activeRun.id) : [];
  const runDraft = activeRun?.draftId ? drafts.find((d) => d.id === activeRun.draftId) : undefined;
  const runGate = runCheck(data, actingAs);
  const pendingCount = proposals.filter((p) => p.status === 'pending' && p.runId !== (playing ? activeRun?.id : null)).length;
  const decidedCount = proposals.filter((p) => p.status === 'approved' || p.status === 'rejected').length;
  const refusedCount = audit.filter((e) => e.action === 'governance.blocked').length;
  const autoCount = proposals.filter((p) => p.status === 'auto-applied').length;

  // --- Handlers ------------------------------------------------------------------
  const selectAgent = (id: AgentId) => {
    const m = markerNow();
    write(m, (u) => ({ agentId: id, scope: isScopeValid(id, u.scope, choicesFor(id)) && u.agentId === id ? u.scope : defaultScope(id, choicesFor(id)), runError: null }));
  };
  const selectAgentFromCatalogue = (id: AgentId) => {
    selectAgent(id);
    document.getElementById('agent-workspace')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };
  const selectScope = (scope: AgentRunScope) => write(markerNow(), () => ({ scope, runError: null }));
  const applyPreset = (p: Preset) => write(markerNow(), () => ({ agentId: p.agentId, scope: p.scope, runError: null }));

  const onRun = () => {
    const m0 = markerNow();
    const r = actions.startAgentRun(agentId, scope, actingAs);
    if (!r.ok) {
      write(m0, () => ({ runError: r.reason }));
      return;
    }
    const startMs = performance.now();
    desk.clearEffect();
    write(m0, () => ({ activeRunId: r.value.runId, play: { runId: r.value.runId, startMs }, runError: null }));
  };

  const reopen = (runId: string) => {
    write(markerNow(), () => ({ activeRunId: runId, play: null, runError: null }));
    document.getElementById('agent-workspace')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <>
      <div className="flex flex-col gap-8" data-testid="agents-screen">
        <BookLeavesOut />
        <section data-testid="agents-headline" aria-label="Agent centre headline" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          <h2 className="sr-only">What the agents have found and done</h2>
          <StatTile
            label="Open findings across the portfolio"
            value={<span data-testid="headline-findings">{results.findings.length}</span>}
            caption={`Engine rules R1 to R${Object.keys(RULE_DESCRIPTIONS).length}, recomputed after every approval`}
            icon={<Scale />}
            provenance="computed"
          />
          <StatTile label="Awaiting a named approver" value={<span data-testid="headline-pending">{pendingCount}</span>} caption={`${autoCount} auto-applied under the T1 policy`} icon={<ShieldCheck />} />
          <StatTile label="Decided by people" value={<span data-testid="headline-decided">{decidedCount}</span>} caption="Approvals and rejections, each logged" icon={<ScrollText />} />
          <StatTile label="Refused by governance" value={<span data-testid="headline-refused">{refusedCount}</span>} caption="Assignee, agent or advisory-only attempts" icon={<ShieldAlert />} />
        </section>

        {agents.length > 0 ? (
        <SectionPart id="agents.catalogue">
        <Section data-testid="agents-catalogue-section"
          id="agents-frame-h"
          title={`${capital(countWord(agents.length))} scripted agent${agents.length === 1 ? '' : 's'}, one set of rules`}
          description="Each agent is a deterministic script computing over the delivery records. It reads, checks and drafts; it can only propose changes, within the ceiling of each item's risk tier, and a named person decides."
          actions={<ProvenanceBadge kind="scripted-agent" />}
        >
          <GovernanceSummary agentCount={agents.length} />
          <Catalogue agents={agents} selectedId={consoleShown ? agentId : null} onSelect={selectAgentFromCatalogue} />
        </Section>
        </SectionPart>
        ) : null}

        <section data-testid="agents-workspace" id="agent-workspace" aria-labelledby="workspace-h" className="flex scroll-mt-[calc(var(--di-topbar-height)+12px)] flex-col gap-4">
          <SectionHeading
            id="workspace-h"
            title={consoleShown ? 'Run, review and approve' : 'Review and approve'}
            description={`${consoleShown ? 'Run an agent, watch each step and the records it used, then decide its proposed changes.' : 'Decide the changes agents have proposed.'} Approving writes to the in-app data only, standing in for a work-tracker update.`}
            actions={
              <DemoNote className="inline-flex items-center gap-2 text-xs text-fg-muted">
                <Bot aria-hidden className="size-4 text-prov-scripted" />
                Scripted agent, no live model
                <ProvenanceBadge kind="scripted-agent" size="sm" />
              </DemoNote>
            }
          />
          <div className="grid grid-cols-1 gap-4 2xl:h-[calc(100vh-var(--di-topbar-height)-40px)] 2xl:min-h-[720px] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {consoleShown ? (
            <SectionPart id="agents.run">
            <div className="flex min-h-0 flex-col max-2xl:max-h-[880px]" data-testid="agents-run">
              <RunConsole
                data={data}
                agents={agents}
                choices={choices}
                agentId={agentId}
                scope={scope}
                onAgentChange={selectAgent}
                onScopeChange={selectScope}
                presets={presetList}
                onPreset={applyPreset}
                onRun={onRun}
                runBlockedReason={runGate.ok ? null : runGate.reason}
                runError={ui.runError}
                run={activeRun}
                playback={playback}
                playing={playing}
                onSkip={() => write(markerNow(), () => ({ play: null }))}
                proposals={runProposals}
                draft={runDraft}
                personName={desk.personName}
                portfolioFindings={results.findings.length}
              />
            </div>
            </SectionPart>
            ) : null}
            <div className="flex min-h-0 flex-col max-2xl:max-h-[880px]" data-testid="agents-queue">
              <ApprovalQueue
                data={data}
                proposals={proposals}
                runs={runs}
                actingAs={desk.actingAs}
                personas={desk.personas}
                onActAs={desk.onActAs}
                onApprove={desk.onApprove}
                onReject={desk.onReject}
                onBulkApprove={desk.onBulkApprove}
                refusals={desk.refusals}
                effect={desk.effect}
                filter={desk.filter}
                onFilter={desk.onFilter}
                personName={desk.personName}
                heldRunId={playing ? (activeRun?.id ?? null) : null}
                proposers={consoleShown ? proposersAmong(agents) : []}
              />
            </div>
          </div>
        </section>

        <section data-testid="agents-audit" id="agent-audit" aria-labelledby="audit-h" className="flex scroll-mt-[calc(var(--di-topbar-height)+12px)] flex-col gap-4">
          <SectionHeading
            id="audit-h"
            title="Audit trail"
            description="Every run, step, proposal, approval, rejection, automatic application and governance refusal, with who did it and when on the demo clock."
            actions={<ProvenanceBadge kind="computed" size="sm" />}
          />
          <Tabs
            items={[
              { id: 'audit', label: 'Events', count: audit.length },
              { id: 'history', label: 'Run history', count: runs.length },
            ]}
            value={ui.tab}
            onChange={(t) => write(markerNow(), () => ({ tab: t as Ui['tab'] }))}
            ariaLabel="Audit trail and run history"
          >
            <TabPanel id="audit">
              <AuditTrail audit={audit} runs={runs} data={data} />
            </TabPanel>
            <TabPanel id="history">
              <RunHistory runs={runs} proposals={proposals} data={data} activeRunId={ui.activeRunId} onReopen={consoleShown ? reopen : undefined} personName={desk.personName} />
            </TabPanel>
          </Tabs>
        </section>
      </div>
    </>
  );
}
