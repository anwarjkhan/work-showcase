/**
 * Held slots and standing refusals in the app itself (packet 13, 6.4; decision 21): a refusal stands until a
 * person changes it, and no action lifts a held review or work product, whether a person or an agent takes it.
 */
import { describe, expect, it } from 'vitest';
import { PDLC_STAGE_IDS, stageDefinition } from '@/lib/config/pdlc';
import { WORKFLOW_DELIVERABLE_ID as TD } from '@/lib/config/story';
import { canMoveForward } from '@/lib/engine';
import { createDemoActions } from '@/lib/store/actions';
import { createDemoStore } from '@/lib/store/store';
import type { CoreRole, PdlcReviewState, PdlcStageId, PdlcStageState, PdlcWorkProductState, RiskTier } from '@/lib/types';
import { checkReviewDecision, HELD_REVIEW_REASON } from './governance';
import { describeWorkflow, keepHeld } from './workflow';

const STAGE: PdlcStageId = 'ideation-requirements';

function setup() {
  const store = createDemoStore();
  const a = createDemoActions(store);
  const s = () => store.getState();
  const run = () => s().data.pdlcRuns.find((r) => r.deliverableId === TD)!;
  const holder = (role: CoreRole) => s().data.deliverables.find((d) => d.id === TD)!.coreTeam[role]!.personId;
  const change = (stageId: PdlcStageId, fn: (st: PdlcStageState) => PdlcStageState) =>
    store.updateData((d) => ({ ...d, pdlcRuns: d.pdlcRuns.map((r) => (r.deliverableId === TD ? { ...r, stages: { ...r.stages, [stageId]: fn(r.stages[stageId]) } } : r)) }));
  /** Holds a review as a purge leaves it: a state, no reviewer and no decision. */
  const holdReview = (stageId: PdlcStageId, roleId: CoreRole, state: PdlcReviewState['state']) =>
    change(stageId, (st) => ({ ...st, reviews: st.reviews.map((r) => (r.roleId === roleId ? { ...r, state, reviewerId: null, decisions: [], held: true as const } : r)) }));
  const holdProduct = (stageId: PdlcStageId, id: string, state: PdlcWorkProductState['state']) =>
    change(stageId, (st) => ({ ...st, workProducts: st.workProducts.map((w) => (w.id === id ? { ...w, state, ref: null, held: true as const } : w)) }));
  const review = (stageId: PdlcStageId, roleId: CoreRole) => run().stages[stageId].reviews.find((r) => r.roleId === roleId)!;
  const product = (stageId: PdlcStageId, id: string) => run().stages[stageId].workProducts.find((w) => w.id === id)!;
  return { store, a, s, run, holder, change, holdReview, holdProduct, review, product };
}

const first = stageDefinition(STAGE).reviews[0]!;

describe('a held review', () => {
  for (const state of ['returned', 'pending'] as const) {
    it(`is not decided in the app by its own seat holder, either way (${state})`, () => {
      const t = setup();
      t.holdReview(STAGE, first, state);
      const before = t.run();
      for (const r of [t.a.approveReview(TD, STAGE, first, t.holder(first)), t.a.returnReview(TD, STAGE, first, t.holder(first), 'Not enough detail')]) {
        expect(r).toEqual({ ok: false, reason: HELD_REVIEW_REASON });
        expect(t.s().audit.at(-1)).toMatchObject({ action: 'governance.blocked', details: { code: 'slot-held' } });
      }
      expect(t.run()).toEqual(before);
    });
  }

  it('tells somebody without the seat only that the seat is not theirs', () => {
    const t = setup();
    t.holdReview(STAGE, first, 'returned');
    const other = t.s().data.people.find((p) => p.id !== t.holder(first))!.id;
    expect(checkReviewDecision(t.s().data, TD, STAGE, first, other)).toMatchObject({ ok: false, code: 'not-role-holder' });
  });

  it("stays returned when the stage's agent runs, while the other reviews are requested", () => {
    const t = setup();
    const second = stageDefinition(STAGE).reviews[1]!;
    t.change(STAGE, (st) => ({ ...st, reviews: st.reviews.map((r) => ({ ...r, state: 'returned' as const })) }));
    t.holdReview(STAGE, first, 'returned');
    const held = t.review(STAGE, first);
    expect(t.a.runStageAgent(TD).ok).toBe(true);
    expect(t.review(STAGE, first)).toEqual(held);
    expect(t.review(STAGE, second).state).toBe('pending');
  });

  it('stays returned when the work is moved back to its stage, and then blocks the way forward', () => {
    const t = setup();
    const next: PdlcStageId = 'design-specifications';
    t.store.updateData((d) => ({ ...d, pdlcRuns: d.pdlcRuns.map((r) => (r.deliverableId === TD ? { ...r, currentStage: next } : r)) }));
    t.holdReview(STAGE, first, 'returned');
    const held = t.review(STAGE, first);
    expect(t.a.moveStage(TD, 'back', t.holder('product-manager'), 'The scope changed').ok).toBe(true);
    expect(t.run().currentStage).toBe(STAGE);
    expect(t.review(STAGE, first)).toEqual(held);
    expect(t.a.moveStage(TD, 'forward', t.holder('product-manager')).ok).toBe(false);
  });

  it('can still be lowered: a held approval is needed again after a move back', () => {
    const t = setup();
    t.store.updateData((d) => ({ ...d, pdlcRuns: d.pdlcRuns.map((r) => (r.deliverableId === TD ? { ...r, currentStage: 'design-specifications' as const } : r)) }));
    t.holdReview(STAGE, first, 'approved');
    expect(t.a.moveStage(TD, 'back', t.holder('product-manager'), 'The scope changed').ok).toBe(true);
    expect(t.review(STAGE, first)).toMatchObject({ state: 'pending', held: true });
  });

  it('is offered to nobody on screen: the next step says why it waits', () => {
    const t = setup();
    t.holdReview(STAGE, first, 'pending');
    const view = describeWorkflow(t.s().data, t.s().results, TD, t.holder(first))!;
    expect(view.nextReview).toMatchObject({ roleId: first, blocked: HELD_REVIEW_REASON, detail: HELD_REVIEW_REASON });
    expect(view.stages.find((x) => x.current)!.reviews.find((r) => r.roleId === first)).toMatchObject({ canDecide: false, holderBlocked: HELD_REVIEW_REASON });
  });
});

describe('whatever people and agents do', () => {
  const REVIEW = { returned: 0, 'not-requested': 1, pending: 1, approved: 2 } as const;
  const PEOPLE: CoreRole[] = ['product-manager', 'tech-lead', 'risk-lead', 'ux-lead'];
  const KINDS = ['design-review', 'requirements-sign-off', 'test-result', 'release-checklist', 'control-assessment'] as const;

  it('a held review and held work products never look better, and their stage never lets the work past', () => {
    let seed = 7;
    const pick = <T,>(list: readonly T[]): T => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return list[(seed >> 8) % list.length]!;
    };
    let done = 0;
    for (let walk = 0; walk < 30; walk += 1) {
      const t = setup();
      const by = t.holder('product-manager')!;
      const stage = pick(PDLC_STAGE_IDS);
      const role = pick(stageDefinition(stage).reviews);
      const state = pick(['returned', 'pending', 'not-requested'] as const);
      const start = pick(PDLC_STAGE_IDS);
      t.store.updateData((d) => ({ ...d, pdlcRuns: d.pdlcRuns.map((r) => (r.deliverableId === TD ? { ...r, currentStage: start } : r)) }));
      // The stage may already be approved: Jira lets the work move on without every review.
      t.change(stage, (st) => ({ ...st, status: pick(['approved', st.status] as const), workProducts: st.workProducts.map((w) => ({ ...w, state: 'missing' as const, ref: null, held: true as const })) }));
      t.holdReview(stage, role, state);
      for (let step = 0; step < 20; step += 1) {
        const cur = t.run().currentStage;
        const r = pick(stageDefinition(cur).reviews);
        const act = pick([
          () => t.a.approveReview(TD, cur, r, t.holder(r)!),
          () => t.a.approveReview(TD, cur, r, t.holder(r)!),
          () => t.a.returnReview(TD, cur, r, t.holder(r)!, 'Not enough detail'),
          () => t.a.runStageAgent(TD),
          () => t.a.moveStage(TD, 'forward', by),
          () => t.a.moveStage(TD, 'back', by, 'The scope changed'),
          () => t.a.simulateWorkClosed(TD, by),
          () => t.a.recordEvidence({ deliverableId: TD, kind: pick(KINDS), result: 'pass', title: 'Recorded', recordedById: by, simulated: true }),
          () => t.a.recordEvidence({ deliverableId: TD, kind: 'requirements-validation', result: 'pass', title: 'Validated', recordedById: by, simulated: true }),
          () => {
            const p = t.s().proposals.find((x) => x.status === 'pending' && x.deliverableId === TD);
            return p ? t.a.approveProposal(p.id, PEOPLE.map((x) => t.holder(x)!).find((x) => x !== p.assigneeId)!) : { ok: false as const, reason: '' };
          },
        ]);
        if (act().ok) done += 1;
        const slot = t.review(stage, role);
        expect(slot).toMatchObject({ held: true, decisions: [] });
        expect(REVIEW[slot.state]).toBeLessThanOrEqual(REVIEW[state]);
        expect(t.run().stages[stage].workProducts.every((w) => w.held && w.state === 'missing')).toBe(true);
        if (t.run().currentStage === stage) expect(canMoveForward(t.run()).allowed).toBe(false);
      }
    }
    expect(done).toBeGreaterThan(150);
  });
});

describe('a held slot in a changed run', () => {
  const heldIn = (t: ReturnType<typeof setup>, change: (st: PdlcStageState) => PdlcStageState) => {
    const before = t.run();
    return keepHeld(before, { ...before, stages: { ...before.stages, [STAGE]: change(before.stages[STAGE]) } }).stages[STAGE];
  };

  it('is put back in its place when the new run leaves it out', () => {
    const t = setup();
    t.holdReview(STAGE, first, 'returned');
    t.holdProduct(STAGE, 'problem-statement', 'missing');
    const before = t.run().stages[STAGE];
    expect(heldIn(t, (st) => ({ ...st, reviews: st.reviews.filter((r) => !r.held), workProducts: st.workProducts.filter((w) => !w.held) }))).toEqual(before);
  });

  it('keeps its mark when the new run leaves the mark out', () => {
    const t = setup();
    t.holdReview(STAGE, first, 'returned');
    t.holdProduct(STAGE, 'problem-statement', 'missing');
    const before = t.run().stages[STAGE];
    expect(heldIn(t, (st) => ({ ...st, reviews: st.reviews.map(({ held: _, ...r }) => r), workProducts: st.workProducts.map(({ held: _, ...w }) => w) }))).toEqual(before);
  });
});

describe('what waits behind a held review', () => {
  it('says that the hold must be released, not that the person in the seat must act', () => {
    const t = setup();
    const [, second] = stageDefinition(STAGE).reviews;
    t.holdReview(STAGE, first, 'returned');
    const gate = () => checkReviewDecision(t.s().data, TD, STAGE, 'product-manager', t.holder('product-manager'));
    const oneHeld = gate();
    expect(oneHeld).toMatchObject({ ok: false, code: 'review-out-of-order' });
    expect(oneHeld).toHaveProperty('reason', expect.stringMatching(/^The In-Business Risk Lead review is held\. The Product Manager or the product owner must release it first\. Waiting on the UX Design Lead \(/));
    expect(canMoveForward(t.run()).reason).toContain('the Product Manager or the product owner to release the held In-Business Risk Lead review (returned)');
    t.holdReview(STAGE, second!, 'pending');
    expect(gate()).toHaveProperty('reason', 'The In-Business Risk Lead and UX Design Lead reviews are held. The Product Manager or the product owner must release them first.');
  });
});

describe('a held work product', () => {
  it('is not lifted by evidence, by the stage agent or by the last approval', () => {
    const t = setup();
    t.holdProduct(STAGE, 'problem-statement', 'missing');
    t.holdProduct(STAGE, 'stories', 'missing');
    const statement = t.product(STAGE, 'problem-statement');
    const stories = t.product(STAGE, 'stories');
    expect(t.a.recordEvidence({ deliverableId: TD, kind: 'requirements-sign-off', result: 'pass', title: 'Signed off', recordedById: t.holder('product-manager'), simulated: false }).ok).toBe(true);
    expect(t.a.runStageAgent(TD).ok).toBe(true);
    for (const role of stageDefinition(STAGE).reviews) {
      const needed = stageDefinition(STAGE).evidenceRequiredBefore?.[role];
      if (needed) t.a.recordEvidence({ deliverableId: TD, kind: needed, result: 'pass', title: 'Validated', recordedById: t.holder(role), simulated: false });
      expect(t.a.approveReview(TD, STAGE, role, t.holder(role))).toMatchObject({ ok: true });
    }
    expect(t.product(STAGE, 'problem-statement')).toEqual(statement);
    expect(t.product(STAGE, 'stories')).toEqual(stories);
  });

  it('that is drafted is not completed when the stage is approved', () => {
    const t = setup();
    const before = t.run();
    const held = { id: 'stories', state: 'drafted' as const, ref: null, held: true as const };
    const withHeld = { ...before, stages: { ...before.stages, [STAGE]: { ...before.stages[STAGE], workProducts: [held] } } };
    const after = { ...withHeld, stages: { ...withHeld.stages, [STAGE]: { ...withHeld.stages[STAGE], workProducts: [{ ...held, state: 'complete' as const }] } } };
    expect(keepHeld(withHeld, after).stages[STAGE].workProducts).toEqual([held]);
  });
});

describe('a rejected change', () => {
  const tier = (t: ReturnType<typeof setup>, riskTier: RiskTier) => t.store.updateData((d) => ({ ...d, deliverables: d.deliverables.map((x) => (x.id === TD ? { ...x, riskTier } : x)) }));
  const propose = (t: ReturnType<typeof setup>) => {
    const r = t.a.startAgentRun('outcome-mapping', { kind: 'deliverable', deliverableId: TD });
    if (!r.ok) throw new Error(r.reason);
    return t.s().proposals.find((p) => p.runId === r.value.runId)!;
  };
  const outcomeOf = (t: ReturnType<typeof setup>) => t.s().data.workItems.find((w) => w.key === 'LIM-13')?.outcomeId;

  it('is not applied by itself when the risk tier drops: it waits for a person again', () => {
    const t = setup();
    tier(t, 'T2');
    const p = propose(t);
    expect(p.status).toBe('pending');
    const before = outcomeOf(t);
    const by = t.s().data.people.find((x) => x.id !== p.assigneeId)!.id;
    expect(t.a.rejectProposal(p.id, by, 'Wrong outcome').ok).toBe(true);
    tier(t, 'T1');
    const again = propose(t);
    expect(again.status).toBe('pending');
    expect(outcomeOf(t)).toBe(before);
    // A person can still change their mind.
    expect(t.a.approveProposal(again.id, by).ok).toBe(true);
    expect(outcomeOf(t)).toBe('oc-2001-1');
  });

  it('is not applied by itself when another agent proposes it: the person refused the change, not the agent', () => {
    const t = setup();
    tier(t, 'T2');
    const p = propose(t);
    const before = outcomeOf(t);
    expect(t.a.rejectProposal(p.id, t.s().data.people.find((x) => x.id !== p.assigneeId)!.id, 'Wrong outcome').ok).toBe(true);
    t.store.setState((s) => ({ ...s, proposals: s.proposals.map((x) => ({ ...x, agentId: 'raid-quality' as const })) }));
    tier(t, 'T1');
    expect(propose(t).status).toBe('pending');
    expect(outcomeOf(t)).toBe(before);
  });

  it('follows the decision made last, whichever proposal was made first', () => {
    const t = setup();
    tier(t, 'T2');
    const older = propose(t);
    const before = outcomeOf(t) ?? null;
    t.store.setState((s) => ({ ...s, proposals: s.proposals.map((x) => ({ ...x, agentId: 'raid-quality' as const })) }));
    const newer = propose(t);
    const by = t.s().data.people.find((x) => x.id !== newer.assigneeId)!.id;
    expect(t.a.approveProposal(newer.id, by).ok).toBe(true);
    expect(t.a.rejectProposal(older.id, by, 'Wrong outcome').ok).toBe(true);
    t.store.updateData((d) => ({ ...d, workItems: d.workItems.map((w) => (w.key === 'LIM-13' ? { ...w, outcomeId: before } : w)) }));
    tier(t, 'T1');
    expect(propose(t).status).toBe('pending');
  });
});
