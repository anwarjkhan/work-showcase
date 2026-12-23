/** The findings of the second review of the normaliser: refusals, unreadable review rounds and odd history entries. */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from './normalise';
import { errorTriples, expectSentence, findingPairs, oneFinding, rowWhere } from './normalise/test-assert';
import { ACCT, changelogsOf, edit, fixtureHistories, fixtureIssue, inputFor, move, option } from './normalise/test-input';
import type { JiraChangelogHistory, JiraIssue } from './types';

const TOP = ['DEMO-1', 'DEMO-2'];
const TD = [...TOP, 'DEMO-3'];
/** The deliverable while its work is in the stage under review. */
const atDesign = () => edit(fixtureIssue('DEMO-3'), { status: 'Design & Specifications' });
type History = ReturnType<typeof move>[];
const at = (day: number) => `2026-02-${String(day).padStart(2, '0')}T11:00:00.000+0000`;
const review = (n: number, status: string, created: string, fields: Record<string, unknown> = {}) => {
  const issue = edit(fixtureIssue('DEMO-60'), { key: `DEMO-${n}`, id: String(20000 + n), status, fields });
  issue.fields.created = created;
  return issue;
};
function read(issues: JiraIssue[], histories: Record<string, History>) {
  const out = normaliseJira(inputFor([...TOP, atDesign(), ...issues], { changelogs: changelogsOf(histories) }));
  const state = (roleId: string) => out.rows.pdlcReview.find((r) => r.stageId === 'design-specifications' && r.roleId === roleId)!.state;
  return { out, state: state('tech-lead'), stateOf: state };
}

describe('a return by a person stands until a person changes it', () => {
  const returned = move('91001', at(2), ACCT.fay, 'Pending', 'Returned', 'No');
  it.each([
    ['automation', ACCT.automation, 'Approved'],
    ['automation', ACCT.automation, 'Pending'],
    ['a registered agent', ACCT.codeAssist, 'Approved'],
  ])('%s (%s) moves it to %s: still returned, and reported', (_who, account, to) => {
    const { out, state } = read([review(601, to, at(1))], { '20601': [returned, move('91002', at(3), account, 'Returned', to)] });
    expect(state).toBe('returned');
    expect(errorTriples(out)).toContain('missing-required|DEMO-601|reviewer');
    expect(out.errors.some((e) => e.message.includes('the return stands'))).toBe(true);
  });
  it.each([
    ['Pending', 'pending'],
    ['Approved', 'approved'],
  ])('a person moves it to %s: %s, with no error', (to, expected) => {
    const { out, state } = read([review(601, to, at(1))], { '20601': [returned, move('91002', at(3), ACCT.fay, 'Returned', to)] });
    expect(state).toBe(expected);
    expect(errorTriples(out)).toEqual([]);
  });
});

describe('two review issues for one stage and role', () => {
  const approve = (id: string, day: number, who: string = ACCT.fay) => [move(id, at(day), who, 'Pending', 'Approved')];
  const refuse = (id: string, day: number, who: string = ACCT.fay) => [move(id, at(day), who, 'Pending', 'Returned', 'No')];
  it('a person returns the older one after the newer was approved: returned, with DQ11 naming both', () => {
    const { out, state } = read([review(601, 'Returned', at(1)), review(602, 'Approved', at(2))], { '20601': refuse('91001', 5), '20602': approve('91002', 3) });
    expect(state).toBe('returned');
    expect(findingPairs(out)).toEqual(['DQ11:DEMO-601,DEMO-602']);
    expectSentence(oneFinding(out, 'DQ11').message, 'DEMO-601', 'DEMO-602');
  });
  it('three issues: a later approval by a person on the middle one beats an earlier return on the oldest', () => {
    const issues = [review(601, 'Returned', at(1)), review(602, 'Approved', at(2)), review(603, 'Pending', at(3))];
    const { out, state } = read(issues, { '20601': refuse('91001', 5), '20602': approve('91002', 6) });
    expect(state).toBe('pending');
    expect(findingPairs(out)).toEqual([]);
  });
  it('three issues: a return on the oldest after everything else is returned', () => {
    const issues = [review(601, 'Returned', at(1)), review(602, 'Approved', at(2)), review(603, 'Pending', at(3))];
    expect(read(issues, { '20601': refuse('91001', 7), '20602': approve('91002', 6) }).state).toBe('returned');
  });
  it('a return made at the same moment as the newest issue opened does not win', () => {
    expect(read([review(601, 'Returned', at(1)), review(602, 'Pending', at(4))], { '20601': refuse('91001', 4) }).state).toBe('pending');
  });
  it('a bot touching the newer one does not clear that return', () => {
    const later = [...approve('91002', 3), move('91003', at(6), ACCT.automation, 'Approved', 'Pending')];
    expect(read([review(601, 'Returned', at(1)), review(602, 'Pending', at(2))], { '20601': refuse('91001', 5), '20602': later }).state).toBe('returned');
  });
  it('the newer one approved after the return: approved, with no finding', () => {
    const { out, state } = read([review(601, 'Returned', at(1)), review(602, 'Approved', at(4))], { '20601': refuse('91001', 3), '20602': approve('91002', 5) });
    expect(state).toBe('approved');
    expect(findingPairs(out)).toEqual([]);
  });
  it('the newer one opened after the return is a new round: pending', () => {
    expect(read([review(601, 'Returned', at(1)), review(602, 'Pending', at(4))], { '20601': refuse('91001', 3) }).state).toBe('pending');
  });
});

describe('a new review whose stage or role cannot be read', () => {
  const approved = { '20601': [move('91001', at(2), ACCT.fay, 'Pending', 'Approved')], '20603': [move('91003', at(2), ACCT.dev, 'Pending', 'Approved')] };
  const first = [review(601, 'Approved', at(1)), review(603, 'Approved', at(1), { reviewRole: option('UX Design Lead') })];
  it.each<[string, Record<string, unknown>, string, string]>([
    ['no role', { reviewRole: null }, 'pending', 'pending'],
    ['no stage', { pdlcStage: null }, 'pending', 'approved'],
    ['neither', { reviewRole: null, pdlcStage: null }, 'pending', 'pending'],
    ['a role this app does not know', { reviewRole: option('Chair') }, 'pending', 'pending'],
    ['a role its stage does not ask for', { reviewRole: option('Risk Lead') }, 'approved', 'approved'],
  ])('%s: the approvals it may replace are pending', (_name, fields, tech, ux) => {
    const { out, stateOf } = read([...first, review(602, 'Pending', at(5), fields)], approved);
    expect([stateOf('tech-lead'), stateOf('ux-lead')]).toEqual([tech, ux]);
    expect(findingPairs(out).filter((f) => f.startsWith('DQ11'))).toEqual(tech === 'pending' ? ['DQ11:DEMO-602'] : []);
  });
  it('a Review issue with no readable created date may be a new round too', () => {
    const broken = review(602, 'Pending', at(5));
    broken.fields.created = 'soon';
    const { out, state } = read([...first, broken], approved);
    expect(state).toBe('pending');
    expect(errorTriples(out)).toContain('invalid-date|DEMO-602|created');
    expect(findingPairs(out)).toContain('DQ11:DEMO-602');
  });
  it('an approved one takes nothing away, and a later readable review decides again', () => {
    expect(read([...first, review(602, 'Approved', at(5), { reviewRole: null })], approved).state).toBe('approved');
    const again = { ...approved, '20604': [move('91004', at(8), ACCT.fay, 'Pending', 'Approved')] };
    const { stateOf } = read([...first, review(602, 'Pending', at(5), { reviewRole: null }), review(604, 'Approved', at(7))], again);
    expect([stateOf('tech-lead'), stateOf('ux-lead')]).toEqual(['approved', 'pending']);
  });
});

describe('odd history entries', () => {
  it.each<[string, unknown, string]>([
    ['null', null, 'unreadable|DEMO-60|changelog'],
    ['an entry with an id that is not a number', { id: 'x', created: at(3), items: [] }, 'unreadable|DEMO-60|changelog'],
    ['an entry with no date', { id: '99', items: [] }, 'invalid-date|DEMO-60|changelog.created'],
  ])('%s is left out and reported, and the rest of the history counts', (_name, entry, error) => {
    const histories = { '20060': [...fixtureHistories('71003'), entry as JiraChangelogHistory] };
    const { out, state } = read([fixtureIssue('DEMO-60')], histories);
    expect(errorTriples(out)).toEqual([error]);
    expect(state).toBe(read([fixtureIssue('DEMO-60')], { '20060': fixtureHistories('71003') }).state);
  });
});

describe('lines a change could break unnoticed', () => {
  it('a deliverable under an unreadable Initiative is not also said to be outside the projects read', () => {
    const input = inputFor([...TOP, edit(fixtureIssue('DEMO-8'), { parent: { id: '990009', key: 'DEMO-990' } })]);
    const out = normaliseJira({ ...input, issues: [...input.issues, { id: '990009', key: 'DEMO-990' } as JiraIssue] });
    expect(errorTriples(out)).toEqual(['unreadable|DEMO-990|issue']);
  });
  it('a record under the second Epic of a deliverable belongs to that deliverable', () => {
    const epic = edit(fixtureIssue('DEMO-10'), { key: 'DEMO-510', id: '20510', noLinks: true });
    const proof = edit(fixtureIssue('DEMO-82'), { parent: epic, noLinks: true });
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', epic, proof]));
    expect(out.rows.deliverableEpic.map((e) => e.epicKey)).toEqual(['DEMO-10', 'DEMO-510']);
    expect(errorTriples(out)).toEqual([]);
    expect(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence').deliverableId).toBe('jira-20003');
  });
});
