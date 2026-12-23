/**
 * B1 (proposal change 5): governance mode and requirements validation as evidence.
 * Covers the seeded data, rule R17, the G7 checks and the store actions.
 */
import { describe, expect, it } from 'vitest';
import { DEMO_CLOCK } from '@/lib/config/clock';
import { defaultGovernanceMode, relaxedOnFlaggedTier } from '@/lib/config/governance-modes';
import { WORKFLOW_DELIVERABLE_ID as TD } from '@/lib/config/story';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { computeAll } from '@/lib/engine';
import { createDemoActions } from '@/lib/store/actions';
import { createDemoStore } from '@/lib/store/store';
import type { PortfolioData, TechDeliverable } from '@/lib/types';
import { checkEvidenceBeforeReview, checkGovernanceModeChange } from './governance';

const data = createSyntheticPortfolio();
const byId = (d: PortfolioData, id: string) => d.deliverables.find((x) => x.id === id)!;
const nameOf = (id: string) => data.people.find((p) => p.id === id)!.name;

describe('seeded governance mode and requirements validation', () => {
  it('gives every deliverable a mode set by its Product Manager, the tier default unless overridden', () => {
    for (const d of data.deliverables) {
      expect(d.governance, d.ref).toBeDefined();
      expect(d.governance!.setById).toBe(d.coreTeam['product-manager']?.personId ?? null);
      expect(d.governance!.advice?.personId ?? null).toBe(d.coreTeam['risk-lead']?.personId ?? null);
      if (d.id !== 'td-1008') expect(d.governance!.mode, d.ref).toBe(defaultGovernanceMode(d.riskTier!));
    }
    expect(byId(data, 'td-1008').governance).toMatchObject({ mode: 'light', advice: { mode: 'standard' } });
    // TD-1014 has no Risk Lead, so no advice.
    expect(byId(data, 'td-1014').governance!.advice).toBeNull();
  });

  it('records a requirements validation for every deliverable past the first stage, before its gate decision', () => {
    for (const run of data.pdlcRuns) {
      const rv = data.evidence.filter((e) => e.deliverableId === run.deliverableId && e.kind === 'requirements-validation');
      const ideation = run.stages['ideation-requirements'];
      if (run.currentStage === 'ideation-requirements') {
        expect(rv, run.deliverableId).toHaveLength(0);
        continue;
      }
      expect(rv, run.deliverableId).toHaveLength(1);
      const gate = ideation.reviews.find((r) => r.roleId === 'product-manager')!.decisions[0]!;
      expect(rv[0]!.observedAt! < gate.decidedAt).toBe(true);
      expect(ideation.evidenceIds).toContain(rv[0]!.id);
    }
    const conditional = data.evidence.filter((e) => e.result === 'conditional');
    expect(conditional.map((e) => [e.deliverableId, e.kind])).toEqual([['td-1010', 'requirements-validation']]);
    expect(conditional[0]!.conditions).toMatch(/\S/);
  });

  it('leaves every other record and the headline figures as they were', () => {
    const results = computeAll(data, DEMO_CLOCK);
    const rag = { red: 0, amber: 0, green: 0, unknown: 0 };
    for (const d of data.deliverables) rag[results.deliverableRag[d.id]!.evidence]++;
    expect(rag).toEqual({ green: 14, amber: 6, red: 4, unknown: 2 });
    expect(results.portfolio.readiness).toEqual({ ready: 8, 'not-ready': 3, unknown: 15 });
  });
});

describe('rule R17: relaxed governance on T3 or T4 work', () => {
  it('fires once on the default book, on TD-1008, naming the Product Manager and the advice not followed', () => {
    const results = computeAll(data, DEMO_CLOCK);
    const r17 = results.findings.filter((f) => f.ruleId === 'R17');
    expect(r17).toHaveLength(1);
    const d = byId(data, 'td-1008');
    expect(r17[0]).toMatchObject({ deliverableId: 'td-1008', severity: 'high' });
    expect(r17[0]!.message).toBe(
      `TD-1008 is T4 Critical / Regulated work but runs in Light-touch governance, set by the Product Manager (${nameOf(d.governance!.setById!)}) on ${formatOn(d.governance!.setOn!)}; the In-Business Risk Lead (${nameOf(d.governance!.advice!.personId)}) advised Standard.`,
    );
    // TD-1008 was already Red, so its status does not move.
    expect(results.deliverableRag['td-1008']!.evidence).toBe('red');
  });

  it('flags only relaxed modes on T3 and T4, and never a deliverable without a mode', () => {
    expect(relaxedOnFlaggedTier('light', 'T3')).toBe(true);
    expect(relaxedOnFlaggedTier('light', 'T4')).toBe(true);
    expect(relaxedOnFlaggedTier('light', 'T2')).toBe(false);
    expect(relaxedOnFlaggedTier('standard', 'T4')).toBe(false);
    const without: PortfolioData = { ...data, deliverables: data.deliverables.map(({ governance: _g, ...d }): TechDeliverable => d) };
    expect(computeAll(without, DEMO_CLOCK).findings.filter((f) => f.ruleId === 'R17')).toHaveLength(0);
  });
});

describe('G7 and the governance mode actions', () => {
  it('lets only the Product Manager set the mode and only the Risk Lead advise, both audited', () => {
    const store = createDemoStore();
    const a = createDemoActions(store);
    const s = () => store.getState();
    const d = byId(s().data, 'td-1008');
    const pm = d.coreTeam['product-manager']!.personId;
    const rl = d.coreTeam['risk-lead']!.personId;
    const before = s().results.findings.filter((f) => f.ruleId === 'R17').length;

    expect(a.setGovernanceMode('td-1008', 'standard', rl)).toEqual({ ok: false, reason: `Only the Product Manager of TD-1008, ${nameOf(pm)}, can set a governance mode for it; ${nameOf(rl)} cannot.` });
    expect(a.adviseGovernanceMode('td-1008', 'light', pm)).toEqual({ ok: false, reason: `Only the In-Business Risk Lead of TD-1008, ${nameOf(rl)}, can advise on a governance mode for it; ${nameOf(pm)} cannot.` });
    const agent = s().data.agentIdentities[0]!.id;
    expect(a.setGovernanceMode('td-1008', 'standard', agent).ok).toBe(false);
    expect(s().audit.slice(-3).map((e) => [e.action, e.details.code])).toEqual([
      ['governance.blocked', 'not-role-holder'],
      ['governance.blocked', 'not-role-holder'],
      ['governance.blocked', 'agent-actor'],
    ]);

    expect(a.setGovernanceMode('td-1008', 'standard', pm).ok).toBe(true);
    expect(byId(s().data, 'td-1008').governance).toMatchObject({ mode: 'standard', setById: pm, setOn: s().clock.today });
    expect(s().audit.at(-1)).toMatchObject({ action: 'governance.mode-set', details: { mode: 'standard', previous: 'light' } });
    expect(s().results.findings.filter((f) => f.ruleId === 'R17')).toHaveLength(before - 1);
    expect(a.setGovernanceMode('td-1008', 'standard', pm).ok).toBe(false);

    expect(a.adviseGovernanceMode('td-1008', 'light', rl).ok).toBe(true);
    expect(byId(s().data, 'td-1008').governance!.advice).toMatchObject({ personId: rl, mode: 'light' });
    expect(s().audit.at(-1)?.action).toBe('governance.mode-advised');

    // Reset puts the seeded mode back.
    store.reset();
    expect(byId(s().data, 'td-1008').governance!.mode).toBe('light');
  });

  it('refuses advice when the Risk Lead seat is empty', () => {
    const check = checkGovernanceModeChange(data, 'td-1014', 'advise', byId(data, 'td-1014').coreTeam['product-manager']!.personId, 'standard');
    expect(check).toEqual({ ok: false, code: 'role-unfilled', reason: 'TD-1014 has no In-Business Risk Lead named, so nobody can advise on a governance mode until one joins the Core Four.' });
  });

  it('needs the requirements validation, as a Pass or Conditional pass, only before the Ideation & Requirements gate', () => {
    expect(checkEvidenceBeforeReview(data, TD, 'ideation-requirements', 'product-manager')).toMatchObject({ ok: false, code: 'evidence-required' });
    expect(checkEvidenceBeforeReview(data, TD, 'ideation-requirements', 'risk-lead')).toEqual({ ok: true });
    expect(checkEvidenceBeforeReview(data, TD, 'design-specifications', 'product-manager')).toEqual({ ok: true });
    const withPending: PortfolioData = {
      ...data,
      evidence: [...data.evidence, { id: 'ev-x', kind: 'requirements-validation', title: 'x', deliverableId: TD, outcomeId: null, workItemKey: null, stageId: 'ideation-requirements', result: 'pending', source: 'in-app', sourceRef: 'REC-1', observedAt: DEMO_CLOCK.now, recordedById: null, provenance: 'sample' }],
    };
    const pending = checkEvidenceBeforeReview(withPending, TD, 'ideation-requirements', 'product-manager');
    expect(pending.ok).toBe(false);
    if (!pending.ok) expect(pending.reason).toBe('The Product Manager cannot approve the Ideation & Requirements gate: the latest requirements validation (REC-1) is pending. It needs a Pass or Conditional pass first.');
    const conditional: PortfolioData = { ...withPending, evidence: withPending.evidence.map((e) => (e.id === 'ev-x' ? { ...e, result: 'conditional' as const, conditions: 'c' } : e)) };
    expect(checkEvidenceBeforeReview(conditional, TD, 'ideation-requirements', 'product-manager')).toEqual({ ok: true });
  });
});

function formatOn(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
