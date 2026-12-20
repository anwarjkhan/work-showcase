/**
 * Governance mode and requirements validation for the synthetic book (proposal
 * change 5, backlog B1). Runs after the PDLC runs are built and draws nothing from
 * the random streams, so every other record is unchanged.
 *
 * - Every deliverable gets a governance mode: the default for its risk tier, set by
 *   its Product Manager on the day the run started, with the In-Business Risk Lead's
 *   matching advice the same day (no advice when the seat is empty).
 * - Every deliverable that has left Ideation & Requirements gets a requirements
 *   validation, recorded by its Product Manager half an hour before the gate decision.
 *
 * Deliberate cases:
 *   TD-1008 (T4, already Red)  runs Light-touch against the Risk Lead's advice: rule R17.
 *   TD-1010 (T3, Green)        passed its requirements validation with conditions.
 */
import { defaultGovernanceMode } from '@/lib/config/governance-modes';
import type { Evidence, GovernanceMode, PdlcRun, TechDeliverable } from '@/lib/types';

/** Deliverables whose mode differs from the tier default, with the Risk Lead's advice. */
export const GOVERNANCE_OVERRIDES: Record<string, { mode: GovernanceMode; advice: GovernanceMode }> = {
  'td-1008': { mode: 'light', advice: 'standard' },
};

/** Requirements validations recorded as a Conditional pass, with their conditions. */
export const CONDITIONAL_VALIDATIONS: Record<string, string> = {
  'td-1010': 'Rewrite the two exposure acceptances so each can be tested, before the design review.',
};

const HALF_HOUR_MS = 1_800_000;

const trimTitle = (t: string) => (t.length > 48 ? `${t.slice(0, 47).trimEnd()}…` : t);

export function applyGovernance(deliverables: TechDeliverable[], runs: PdlcRun[]): Evidence[] {
  const runOf = new Map(runs.map((r) => [r.deliverableId, r]));
  const evidence: Evidence[] = [];
  let counter = 2100;
  for (const d of deliverables) {
    const run = runOf.get(d.id);
    const on = (run?.startedAt ?? `${d.plannedStart}T09:00:00.000Z`).slice(0, 10);
    const pm = d.coreTeam['product-manager']?.personId ?? null;
    const riskLead = d.coreTeam['risk-lead']?.personId ?? null;
    const override = GOVERNANCE_OVERRIDES[d.id];
    if (!d.riskTier) throw new Error('Synthetic deliverables require a risk tier.');
    const mode = override?.mode ?? defaultGovernanceMode(d.riskTier);
    d.governance = {
      mode,
      setById: pm,
      setOn: pm ? on : null,
      advice: riskLead ? { personId: riskLead, mode: override?.advice ?? mode, on } : null,
    };

    const ideation = run?.stages['ideation-requirements'];
    if (!run || !ideation?.exitedAt) continue;
    const conditions = CONDITIONAL_VALIDATIONS[d.id];
    counter += 1;
    const record: Evidence = {
      id: `ev-rv-${d.id}`,
      kind: 'requirements-validation',
      title: `Requirements validation — ${trimTitle(d.title)}`,
      deliverableId: d.id,
      outcomeId: null,
      workItemKey: null,
      stageId: 'ideation-requirements',
      result: conditions ? 'conditional' : 'pass',
      source: 'document-store',
      sourceRef: `RV-${counter}`,
      observedAt: new Date(Date.parse(ideation.exitedAt) - HALF_HOUR_MS).toISOString(),
      recordedById: pm,
      provenance: 'sample',
      ...(conditions ? { conditions } : {}),
    };
    evidence.push(record);
    ideation.evidenceIds = [record.id, ...ideation.evidenceIds];
  }
  return evidence;
}
