'use client';

/**
 * The approval desk: approving, rejecting, bulk approving and refusing, with the refusal sentences and the
 * effect strip. Both the Agent centre and the Approvals screen use it (inside `RefPanelProvider`), so a
 * decision is made by the same code with the same governance checks wherever it is made (work packet 32, section 5).
 *
 * Local state is tagged with the first audit event it was written under; when the store is reset that event
 * disappears and the desk falls back to its initial state (no stale refusal or effect). State written before
 * there was any event (a filter chosen before the first run) is kept when the first one arrives.
 */
import { useCallback, useMemo, useState } from 'react';
import { useActingAs, useDemoActions, useDemoState, useDemoStore, usePortfolioData, useProposals } from '@/lib/store';
import type { AgentId, AuditEvent } from '@/lib/types';
import type { ApprovalEffect } from './EffectStrip';
import { findingDiff, personaOptions, snapshot, type Persona, type QueueFilter } from './model';

interface DeskState {
  marker: AuditEvent | undefined;
  refusals: Record<string, string>;
  effect: ApprovalEffect | null;
  filter: QueueFilter;
}

const selectFirstAudit = (s: { audit: AuditEvent[] }) => s.audit[0];

export interface ApprovalDesk {
  actingAs: string;
  personas: Persona[];
  personName: (id: string) => string;
  refusals: Record<string, string>;
  effect: ApprovalEffect | null;
  filter: QueueFilter;
  onFilter: (f: QueueFilter) => void;
  onActAs: (id: string) => void;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  /** Tries the pending proposals given, which are those the queue lists: approves what it may and logs a refusal for the rest. Never any other. */
  onBulkApprove: (runId: string, ids: readonly string[]) => void;
  /** Forgets the effect strip (a new run starts). */
  clearEffect: () => void;
}

export function useApprovalDesk({ agentId, initialFilter = 'open' }: { agentId: AgentId | null; initialFilter?: QueueFilter }): ApprovalDesk {
  const store = useDemoStore();
  const actions = useDemoActions();
  const data = usePortfolioData();
  const proposals = useProposals();
  const actingAs = useActingAs();
  const firstAudit = useDemoState(selectFirstAudit);
  const [raw, setRaw] = useState<DeskState>(() => ({ marker: undefined, refusals: {}, effect: null, filter: initialFilter }));
  // A reset (or the first render) invalidates local state; derive the effective state.
  const fresh = useCallback((marker: AuditEvent | undefined, filter: QueueFilter): DeskState => ({ marker, refusals: {}, effect: null, filter }), []);
  const state = raw.marker === firstAudit ? raw : raw.marker === undefined ? { ...raw, marker: firstAudit } : fresh(firstAudit, initialFilter);
  if (state !== raw) setRaw(state);

  /** Writes local state, keeping it valid across store changes made by the same handler. */
  const write = useCallback(
    (before: AuditEvent | undefined, patch: (d: DeskState) => Partial<DeskState>) => {
      const after = store.getState().audit[0];
      setRaw((prev) => {
        const base = prev.marker === before || prev.marker === undefined ? prev : fresh(before, initialFilter);
        return { ...base, ...patch(base), marker: after };
      });
    },
    [store, fresh, initialFilter],
  );
  const markerNow = () => store.getState().audit[0];

  const people = useMemo(() => new Map(data.people.map((p) => [p.id, p.name])), [data.people]);
  const personName = useCallback((id: string) => people.get(id) ?? data.agentIdentities.find((a) => a.id === id)?.handle ?? id, [people, data.agentIdentities]);
  const personas = useMemo(() => personaOptions(data, proposals, actingAs, agentId), [data, proposals, actingAs, agentId]);

  const onApprove = (id: string) => {
    const s0 = store.getState();
    const p = s0.proposals.find((x) => x.id === id);
    if (!p) return;
    const m0 = s0.audit[0];
    const before = snapshot(s0.results, p.deliverableId);
    const r = actions.approveProposal(id, store.getState().actingAsPersonId);
    if (!r.ok) {
      write(m0, (u) => ({ refusals: { ...u.refusals, [id]: r.reason } }));
      return;
    }
    const s1 = store.getState();
    const after = snapshot(s1.results, p.deliverableId);
    const diff = findingDiff(before, after);
    const effect: ApprovalEffect = {
      proposalId: id,
      title: p.title,
      approverName: personName(s1.actingAsPersonId),
      at: s1.audit[s1.audit.length - 1]?.at ?? '',
      before,
      after,
      cleared: s0.results.findings.filter((f) => diff.cleared.includes(f.id)),
      raised: s1.results.findings.filter((f) => diff.raised.includes(f.id)),
    };
    write(m0, (u) => {
      const refusals = { ...u.refusals };
      delete refusals[id];
      return { effect, refusals };
    });
  };

  const onReject = (id: string) => {
    const m0 = markerNow();
    const r = actions.rejectProposal(id, store.getState().actingAsPersonId);
    write(m0, (u) => (r.ok ? {} : { refusals: { ...u.refusals, [id]: r.reason } }));
  };

  const onBulkApprove = (runId: string, ids: readonly string[]) => {
    const s0 = store.getState();
    const m0 = s0.audit[0];
    const me = s0.actingAsPersonId;
    const targets = s0.proposals.filter((p) => ids.includes(p.id) && p.runId === runId && p.status === 'pending');
    const deliverables = [...new Set(targets.map((p) => p.deliverableId))];
    const dId = deliverables.length === 1 ? (deliverables[0] ?? null) : null;
    const before = snapshot(s0.results, dId);
    const refusals: Record<string, string> = {};
    let approved = 0;
    for (const p of targets) {
      const r = actions.approveProposal(p.id, me);
      if (r.ok) approved += 1;
      else refusals[p.id] = r.reason;
    }
    const s1 = store.getState();
    const after = snapshot(s1.results, dId);
    const diff = findingDiff(before, after);
    write(m0, (u) => ({
      refusals: { ...u.refusals, ...refusals },
      effect:
        approved > 0
          ? {
              proposalId: `bulk-${runId}-${s1.audit.length}`,
              title: `${approved} change${approved === 1 ? '' : 's'} from ${runId}`,
              approverName: personName(me),
              at: s1.audit[s1.audit.length - 1]?.at ?? '',
              before,
              after,
              cleared: s0.results.findings.filter((f) => diff.cleared.includes(f.id)),
              raised: s1.results.findings.filter((f) => diff.raised.includes(f.id)),
            }
          : u.effect,
    }));
  };

  const onActAs = (id: string) => {
    const m0 = markerNow();
    actions.setActingAs(id);
    write(m0, () => ({ refusals: {} }));
  };

  return {
    actingAs,
    personas,
    personName,
    refusals: state.refusals,
    effect: state.effect,
    filter: state.filter,
    onFilter: (f) => write(markerNow(), () => ({ filter: f })),
    onActAs,
    onApprove,
    onReject,
    onBulkApprove,
    clearEffect: () => write(markerNow(), () => ({ effect: null })),
  };
}
