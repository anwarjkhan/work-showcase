/**
 * Cases N83 to N87 (delivery/phase-2/normaliser-cases.md, section H): a slot held after a purge of a restricted
 * issue shows no better than its ceiling, and a lowered slot names no one.
 */
import { describe, expect, it } from 'vitest';
import { PDLC_STAGES } from '@/lib/config/pdlc';
import { normaliseJira } from './normalise';
import { changelogsOf, edit, fixtureHistories, fixtureIssue, inputFor, productIssue } from './normalise/test-input';
import type { HeldSlotInput } from './normalise/types';

const RUN = 'jira-20003';
const TOP = ['DEMO-1', 'DEMO-2'];
const design = (held: HeldSlotInput[], history = fixtureHistories('71001', '71002', '71003'), status?: string) =>
  normaliseJira(
    inputFor([...TOP, 'DEMO-3', status ? edit(fixtureIssue('DEMO-60'), { status }) : 'DEMO-60'], {
      changelogs: changelogsOf({ '20060': history }),
      heldSlots: held,
    }),
  );
const review = (out: ReturnType<typeof normaliseJira>) => out.rows.pdlcReview.find((r) => r.runId === RUN && r.stageId === 'design-specifications' && r.roleId === 'tech-lead')!;
const decisions = (out: ReturnType<typeof normaliseJira>) =>
  out.rows.pdlcReviewDecision.filter((d) => d.runId === RUN && d.stageId === 'design-specifications' && d.roleId === 'tech-lead').map((d) => [d.id, d.decision, d.position]);
const hold = (ceiling: string, slot = 'tech-lead', stageId = 'design-specifications', slotKind: HeldSlotInput['slotKind'] = 'review'): HeldSlotInput => ({
  pdlcRunId: RUN,
  stageId,
  slotKind,
  slot,
  ceiling,
});

describe('H. Held slots', () => {
  it('without a hold, the book shows the newer round approved by its reviewer', () => {
    const out = design([]);
    expect(review(out)).toMatchObject({ state: 'approved', reviewerId: 'person-fay' });
    expect(decisions(out)).toEqual([
      ['jira-decision-71001', 'returned', 0],
      ['jira-decision-71003', 'approved', 1],
    ]);
  });
  it('N83 a held returned review with an approved newer round is shown returned, with no reviewer and no approved decision row', () => {
    const out = design([hold('returned')]);
    expect(review(out)).toMatchObject({ state: 'returned', reviewerId: null });
    // The returned row comes from a visible issue and a person: it is true, so it stays.
    expect(decisions(out)).toEqual([['jira-decision-71001', 'returned', 0]]);
  });
  it('N84 a held pending review with an approved older round is shown pending, with no reviewer and no approved decision row', () => {
    const out = design([hold('pending')]);
    expect(review(out)).toMatchObject({ state: 'pending', reviewerId: null });
    expect(decisions(out).filter(([, d]) => d === 'approved')).toEqual([]);
  });
  it('N85 a held drafted work product with a complete claim is shown drafted, with no owner or link, and keeps the claim key', () => {
    const label = 'Test results';
    const stage = PDLC_STAGES.find((s) => s.workProducts.some((w) => w.label === label))!;
    const id = stage.workProducts.find((w) => w.label === label)!.id;
    const product = (held: HeldSlotInput[]) =>
      normaliseJira(inputFor([...TOP, 'DEMO-3', productIssue(label, 'Complete')], { heldSlots: held })).rows.pdlcWorkProduct.find(
        (p) => p.runId === RUN && p.id === id,
      )!;
    expect(product([])).toMatchObject({ state: 'complete', issueKey: 'DEMO-501', ownerId: 'person-ada', documentLink: 'https://docs.example.com/DEMO-501' });
    expect(product([hold('drafted', id, stage.id, 'work-product')])).toMatchObject({ state: 'drafted', issueKey: 'DEMO-501', ownerId: null, documentLink: null });
    // N87, for a work product: a ceiling that is not below the computed state changes nothing.
    expect(product([hold('complete', id, stage.id, 'work-product')])).toMatchObject({ state: 'complete', ownerId: 'person-ada' });
  });
  it('N86 a deliverable whose parent was removed as restricted has no pm_node_id and no error about the parent', () => {
    const out = normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-3'), { parent: null })]));
    expect(out.rows.deliverable.find((d) => d.id === RUN)).toMatchObject({ pmNodeId: null });
    expect(out.errors.filter((e) => e.issueKey === 'DEMO-3' && e.field === 'parent')).toEqual([]);
  });
  it('N87 a held slot whose computed state is not above its ceiling keeps its reviewer and decisions', () => {
    // Computed returned (only the return happened), ceiling pending: returned is lower, so nothing changes.
    const out = design([hold('pending')], fixtureHistories('71001'), 'Returned');
    expect(review(out)).toMatchObject({ state: 'returned', reviewerId: 'person-fay' });
    expect(decisions(out)).toEqual([['jira-decision-71001', 'returned', 0]]);
    // And a ceiling equal to the computed state.
    const same = design([hold('approved')]);
    expect(review(same)).toMatchObject({ state: 'approved', reviewerId: 'person-fay' });
    expect(decisions(same)).toHaveLength(2);
  });
});
