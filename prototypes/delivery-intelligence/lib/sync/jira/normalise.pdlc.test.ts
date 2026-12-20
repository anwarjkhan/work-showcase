/**
 * Normaliser cases N50 to N60 (section E, PDLC from the changelog). Each test builds its own
 * history on a copy of a fixture Tech Deliverable, so that the case stands alone: DEMO-3's
 * book history mixes six cases (review-2.1, F3), and the issue's own status is set to
 * where that history ends.
 */
import { describe, expect, it } from 'vitest';
import type { JiraChangelogHistory } from './types';
import { normaliseJira } from './normalise';
import type { NormaliserOutput } from './normalise/types';
import { at, errorTriples, expectRow, findingPairs, oneError, oneFinding, rowWhere } from './normalise/test-assert';
import { ACCT, changelogsOf, edit, fixtureHistories, fixtureIssue, inputFor, jiraTime, move } from './normalise/test-input';

const TOP = ['DEMO-1', 'DEMO-2'];

const IDEATION = 'Ideation & Requirements';
const DESIGN = 'Design & Specifications';
const RISK = 'Risk, Control & Compliance Reviews';
const BUILD = 'Build, Test & Validate';
const LAUNCH = 'Delivery & Launch';

/** DEMO-3 (TD-1001) with the given status and history, and nothing else odd. */
function td1001(status: string, histories: JiraChangelogHistory[]): NormaliserOutput {
  return normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-3'), { status })], { changelogs: changelogsOf({ '20003': histories }) }));
}

/** DEMO-8 (TD-1005, the clean Tech Deliverable) with the given status and history. */
function td1005(status: string, histories: JiraChangelogHistory[]): NormaliserOutput {
  return normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-8'), { status })], { changelogs: changelogsOf({ '20008': histories }) }));
}

const movesOf = (out: NormaliserOutput, runId: string) => out.rows.pdlcMove.filter((m) => m.runId === runId);
const stageOf = (out: NormaliserOutput, runId: string, stageId: string) =>
  rowWhere(
    out.rows.pdlcStageState.filter((s) => s.runId === runId),
    'stageId',
    stageId,
    `stage ${stageId}`,
  );

describe('E. PDLC from the changelog', () => {
  it('N50 Ideation, Design, Risk & control: a run at Risk & control with two forward moves by the history author, and the stage states', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-8'], { changelogs: changelogsOf({ '20008': fixtureHistories('70201', '70202') }) }));
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20008', 'run'), { deliverableId: 'jira-20008', currentStage: 'risk-control-compliance' }, 'run jira-20008');
    const moves = movesOf(out, 'jira-20008');
    expect(moves).toHaveLength(2);
    const human = { actorKind: 'human', actorPersonId: 'person-ada', actorAgentId: null, actorIdentityId: null };
    expectRow(moves[0], { id: 'jira-move-70201', from: 'ideation-requirements', to: 'design-specifications', direction: 'forward', at: at('2026-02-11T09:00:00.000Z'), position: 0, ...human }, 'move 70201');
    expectRow(moves[1], { id: 'jira-move-70202', from: 'design-specifications', to: 'risk-control-compliance', direction: 'forward', at: at('2026-02-25T09:00:00.000Z'), position: 1, ...human }, 'move 70202');
    // The run starts when the issue was created (C9), in the stage the first change moved from.
    expectRow(stageOf(out, 'jira-20008', 'ideation-requirements'), { status: 'approved', enteredAt: at('2026-02-04T09:00:00.000Z'), exitedAt: at('2026-02-11T09:00:00.000Z') }, 'stage ideation');
    expectRow(stageOf(out, 'jira-20008', 'design-specifications'), { status: 'approved', enteredAt: at('2026-02-11T09:00:00.000Z'), exitedAt: at('2026-02-25T09:00:00.000Z') }, 'stage design');
    expectRow(stageOf(out, 'jira-20008', 'risk-control-compliance'), { status: 'in-progress', enteredAt: at('2026-02-25T09:00:00.000Z'), exitedAt: null }, 'stage risk');
    expectRow(stageOf(out, 'jira-20008', 'build-test-validate'), { status: 'not-started' }, 'stage build');
    expectRow(stageOf(out, 'jira-20008', 'delivery-launch'), { status: 'not-started' }, 'stage launch');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N51 Design back to Ideation with a Return Reason in the same history: one back move with that reason, Ideation in progress again, Design returned', () => {
    const out = td1001(IDEATION, fixtureHistories('70001', '70002'));
    const moves = movesOf(out, 'jira-20003');
    expect(moves.filter((m) => m.direction === 'back')).toHaveLength(1);
    expect(moves).toHaveLength(2);
    expectRow(moves[1], { id: 'jira-move-70002', from: 'design-specifications', to: 'ideation-requirements', direction: 'back', reason: 'Requirements are missing the data owner.' }, 'back move 70002');
    expectRow(stageOf(out, 'jira-20003', 'ideation-requirements'), { status: 'in-progress' }, 'stage ideation');
    expectRow(stageOf(out, 'jira-20003', 'design-specifications'), { status: 'returned' }, 'stage design');
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20003', 'run'), { currentStage: 'ideation-requirements' }, 'run');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N52 a back move with no Return Reason: kept, with error missing-required on returnReason and the constant placeholder as its reason', () => {
    const out = td1001(IDEATION, fixtureHistories('70001', '70005'));
    const moves = movesOf(out, 'jira-20003');
    expect(moves).toHaveLength(2);
    expectRow(moves[1], { id: 'jira-move-70005', direction: 'back', reason: '(no reason recorded in Jira)' }, 'back move 70005');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-3|returnReason']);
    const err = oneError(out, 'missing-required', 'DEMO-3', 'returnReason');
    expect(err.value).toBeNull();
    expect(err.message).toContain('DEMO-3');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N53 Ideation straight to Risk & control: one forward move, DQ2 naming both stages, Design left not-started', () => {
    // DEMO-4 is the book's case; a copy stops at the first history so that it stands alone.
    const issue = edit(fixtureIssue('DEMO-4'), { status: RISK, noLinks: true, fields: { resolutiondate: null } });
    const out = normaliseJira(inputFor([issue], { changelogs: changelogsOf({ '20004': fixtureHistories('70101') }) }));
    const moves = movesOf(out, 'jira-20004');
    expect(moves).toHaveLength(1);
    expectRow(moves[0], { id: 'jira-move-70101', from: 'ideation-requirements', to: 'risk-control-compliance', direction: 'forward' }, 'move 70101');
    expect(findingPairs(out)).toEqual(['DQ2:DEMO-4']);
    const message = oneFinding(out, 'DQ2').message;
    expect(message).toContain('DEMO-4');
    expect(message).toMatch(/ideation-requirements|Ideation & Requirements/);
    expect(message).toMatch(/risk-control-compliance|Risk, Control & Compliance Reviews/);
    expectRow(stageOf(out, 'jira-20004', 'design-specifications'), { status: 'not-started' }, 'stage design');
    expectRow(stageOf(out, 'jira-20004', 'ideation-requirements'), { status: 'approved' }, 'stage ideation');
    expectRow(stageOf(out, 'jira-20004', 'risk-control-compliance'), { status: 'in-progress' }, 'stage risk');
    expect(errorTriples(out)).toEqual([]);
  });

  it('N54 a move by an automation account that is not in the agent register: the actor is the system', () => {
    const out = td1001(DESIGN, fixtureHistories('70007'));
    const moves = movesOf(out, 'jira-20003');
    expect(moves).toHaveLength(1);
    expectRow(moves[0], { id: 'jira-move-70007', direction: 'forward', actorKind: 'system', actorPersonId: null, actorAgentId: null, actorIdentityId: null }, 'move 70007');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N55 a move to a status that is in no workflow (Parked): the move is dropped, DQ3 names the status id and name, current_stage is the last mapped status', () => {
    const histories = [fixtureHistories('70201')[0]!, move('79001', '2026-02-20T09:00:00.000+0000', ACCT.ada, DESIGN, 'Parked')];
    const out = td1005('Parked', histories);
    const moves = movesOf(out, 'jira-20008');
    expect(moves.map((m) => m.id)).toEqual(['jira-move-70201']);
    expect(findingPairs(out)).toEqual(['DQ3:DEMO-8']);
    const message = oneFinding(out, 'DQ3').message;
    expect(message).toContain('10035');
    expect(message).toContain('Parked');
    expect(message).toContain('DEMO-8');
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20008', 'run'), { currentStage: 'design-specifications' }, 'run');
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1005', 'deliverable'), { pdlcStage: 'design-specifications' }, 'deliverable');
    expect(errorTriples(out)).toEqual([]);
  });

  it('N55 a move on from an unmapped status starts at the last mapped stage, and coming back to the same stage is no move', () => {
    const parked = [fixtureHistories('70201')[0]!, move('79001', '2026-02-20T09:00:00.000+0000', ACCT.ada, DESIGN, 'Parked')];
    const onward = td1005(RISK, [...parked, move('79002', '2026-02-25T09:00:00.000+0000', ACCT.ada, 'Parked', RISK)]);
    expect(movesOf(onward, 'jira-20008').map((m) => [m.id, m.from, m.to, m.direction])).toEqual([
      ['jira-move-70201', 'ideation-requirements', 'design-specifications', 'forward'],
      ['jira-move-79002', 'design-specifications', 'risk-control-compliance', 'forward'],
    ]);
    expectRow(stageOf(onward, 'jira-20008', 'design-specifications'), { status: 'approved', exitedAt: at('2026-02-25T09:00:00.000Z') }, 'stage design');
    expectRow(rowWhere(onward.rows.pdlcRun, 'id', 'jira-20008', 'run'), { currentStage: 'risk-control-compliance' }, 'run');
    expect(findingPairs(onward)).toEqual(['DQ3:DEMO-8']);

    const back = td1005(DESIGN, [...parked, move('79003', '2026-02-25T09:00:00.000+0000', ACCT.ada, 'Parked', DESIGN)]);
    expect(movesOf(back, 'jira-20008').map((m) => m.id)).toEqual(['jira-move-70201']);
    expectRow(stageOf(back, 'jira-20008', 'design-specifications'), { status: 'in-progress', enteredAt: at('2026-02-11T09:00:00.000Z'), exitedAt: null }, 'stage design');
    expectRow(rowWhere(back.rows.pdlcRun, 'id', 'jira-20008', 'run'), { currentStage: 'design-specifications' }, 'run');
    expect(findingPairs(back)).toEqual(['DQ3:DEMO-8']);
  });

  it('N56 a status change to Closed: no move, the run updated_at is the close time, and every stage stays as it was', () => {
    const histories = [
      ...fixtureHistories('70201', '70202'),
      move('79101', '2026-03-10T09:00:00.000+0000', ACCT.ben, RISK, BUILD),
      move('79102', '2026-04-18T09:00:00.000+0000', ACCT.ben, BUILD, LAUNCH),
      move('79103', '2026-04-20T10:00:00.000+0000', ACCT.ben, LAUNCH, 'Closed'),
    ];
    const out = td1005('Closed', histories);
    expect(movesOf(out, 'jira-20008').map((m) => m.id)).toEqual(['jira-move-70201', 'jira-move-70202', 'jira-move-79101', 'jira-move-79102']);
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20008', 'run'), { currentStage: 'delivery-launch', updatedAt: at('2026-04-20T10:00:00.000Z') }, 'run');
    expectRow(stageOf(out, 'jira-20008', 'build-test-validate'), { status: 'approved' }, 'stage build');
    expectRow(stageOf(out, 'jira-20008', 'delivery-launch'), { status: 'in-progress', exitedAt: null }, 'stage launch');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N57 a changelog over the bulk page limit (1,200 histories) is used whole: 1,200 moves', () => {
    // Alternating Ideation to Design and Design back to Ideation, one minute apart, so every move is between neighbours.
    const start = Date.parse('2026-03-01T00:00:00.000Z');
    const histories: JiraChangelogHistory[] = [];
    for (let i = 0; i < 1200; i++) {
      const created = jiraTime(new Date(start + i * 60_000).toISOString());
      histories.push(i % 2 === 0 ? move(String(80000 + i), created, ACCT.ada, IDEATION, DESIGN) : move(String(80000 + i), created, ACCT.ada, DESIGN, IDEATION, `Sent back ${i}`));
    }
    const out = td1005(IDEATION, histories);
    const moves = movesOf(out, 'jira-20008');
    expect(moves).toHaveLength(1200);
    expect(moves[0]?.id).toBe('jira-move-80000');
    expect(moves[1199]).toMatchObject({ id: 'jira-move-81199', direction: 'back', reason: 'Sent back 1199', position: 1199 });
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20008', 'run'), { currentStage: 'ideation-requirements' }, 'run');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N58 two status changes with the same created time are ordered by history id, whatever order they arrive in', () => {
    // 70013 (Build to Launch) and 70014 (Launch back to Build) share a timestamp; the file lists 70014 first.
    for (const ids of [['70014', '70013'], ['70013', '70014']]) {
      const out = td1001(BUILD, fixtureHistories(...ids));
      const moves = movesOf(out, 'jira-20003');
      expect(moves).toHaveLength(2);
      expectRow(moves[0], { id: 'jira-move-70013', from: 'build-test-validate', to: 'delivery-launch', direction: 'forward', position: 0 }, 'first move');
      expectRow(moves[1], { id: 'jira-move-70014', from: 'delivery-launch', to: 'build-test-validate', direction: 'back', reason: 'Launch checklist incomplete; back to build.', position: 1 }, 'second move');
      expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20003', 'run'), { currentStage: 'build-test-validate' }, 'run');
      expectRow(stageOf(out, 'jira-20003', 'delivery-launch'), { status: 'returned' }, 'stage launch');
      expect(errorTriples(out)).toEqual([]);
    }
  });

  it('N59 Governance Mode set by one person and changed by another: the current value, set by the latest author on the latest date, and no error', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3'], { changelogs: changelogsOf({ '20003': fixtureHistories('70008', '70009') }) }));
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1001', 'deliverable'), { governanceMode: 'light', governanceSetById: 'person-eli', governanceSetOn: '2026-03-05' }, 'deliverable TD-1001');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N60 a Core Four seat that changed holds the new person from the change date; a seat that never changed takes the issue created date', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-3'], { changelogs: changelogsOf({ '20003': fixtureHistories('70004', '70006') }) }));
    const seats = out.rows.deliverableCoreSeat.filter((s) => s.deliverableId === 'jira-20003');
    expect(seats).toHaveLength(4);
    const seat = (role: string) => rowWhere(seats, 'roleId', role, `seat ${role}`);
    expectRow(seat('tech-lead'), { personId: 'person-fay', joinedAt: '2026-02-09' }, 'tech-lead seat');
    expectRow(seat('product-manager'), { personId: 'person-ada', joinedAt: '2026-01-05' }, 'product-manager seat');
    expectRow(seat('risk-lead'), { personId: 'person-cleo', joinedAt: '2026-01-05' }, 'risk-lead seat');
    expectRow(seat('ux-lead'), { personId: 'person-dev', joinedAt: '2026-01-05' }, 'ux-lead seat');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });
});
