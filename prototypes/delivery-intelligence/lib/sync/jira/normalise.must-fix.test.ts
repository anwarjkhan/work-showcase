/**
 * The must-fix findings M1 to M9 of delivery/phase-2/review-2.3-normaliser.md, one block each.
 * A missing value must never read as good news, and nothing may be dropped in silence.
 */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from './normalise';
import { errorTriples, errorsFor, expectRow, expectSentence, findingPairs, maybeRowWhere, oneError, oneFinding, rowWhere, values } from './normalise/test-assert';
import { ACCT, RUN_AT, changelogsOf, edit, fixtureHistories, fixtureIssue, inputFor, move, option, outwardLink } from './normalise/test-input';
import type { JiraIssue } from './types';

const TOP = ['DEMO-1', 'DEMO-2'];
const TD = [...TOP, 'DEMO-3'];
const DESIGN = 'Design & Specifications';
const openTd4 = (fields: Record<string, unknown> = {}) =>
  edit(fixtureIssue('DEMO-4'), { status: DESIGN, fields: { resolutiondate: null, ...fields } });
/** A copy of an issue as another type, which may be one the template does not have. */
function typed(issue: JiraIssue, name: string): JiraIssue {
  issue.fields.issuetype = { ...issue.fields.issuetype, name };
  return issue;
}

describe('M1 an outcome with no usable weight', () => {
  it.each([
    ['empty', null, 'missing-required'],
    ['negative', -3, 'out-of-range'],
    ['text', '5', 'out-of-range'],
    ['not finite', Infinity, 'out-of-range'],
  ])('M1 a weight that is %s is stored as null and reported', (_name, weight, code) => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-42'), { fields: { weight } })]));
    expectRow(rowWhere(out.rows.outcome, 'id', 'jira-20042', 'outcome'), { weight: null }, 'outcome');
    expect(errorTriples(out)).toEqual([`${code}|DEMO-42|weight`]);
  });

  it('M1 a typed 0 stays 0, with no error', () => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-42'), { fields: { weight: 0 } })]));
    expect(rowWhere(out.rows.outcome, 'id', 'jira-20042', 'outcome').weight).toBe(0);
    expect(errorTriples(out)).toEqual([]);
  });
});

describe('M2 an outcome with no usable status', () => {
  it.each([
    ['empty', null, 'missing-required'],
    ['unknown', option('Going well'), 'unknown-option'],
  ])('M2 a status that is %s keeps the outcome and its criteria, with status null, and is reported', (_name, outcomeStatus, code) => {
    const outcome = edit(fixtureIssue('DEMO-40'), { fields: { outcomeStatus } });
    const out = normaliseJira(inputFor([...TD, outcome, 'DEMO-43'], { changelogs: changelogsOf({ '20043': fixtureHistories('73001') }) }));
    expectRow(rowWhere(out.rows.outcome, 'id', 'jira-20040', 'outcome'), { reportedStatus: null, weight: 5 }, 'outcome');
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20043', 'criterion'), { outcomeId: 'jira-20040', state: 'accepted' }, 'criterion');
    expect(errorTriples(out)).toEqual([`${code}|DEMO-40|outcomeStatus`]);
    expect(out.counts['skipped.outcome']).toBeUndefined();
  });
});

describe('M3 a review counts as decided only with a named person behind it', () => {
  const review = (status: string, histories: ReturnType<typeof move>[]) => {
    const out = normaliseJira(
      inputFor([...TD, edit(fixtureIssue('DEMO-60'), { status })], { changelogs: changelogsOf({ '20060': histories }) }),
    );
    const row = out.rows.pdlcReview.filter((r) => r.stageId === 'design-specifications' && r.roleId === 'tech-lead');
    expect(row).toHaveLength(1);
    return { out, state: row[0]!.state };
  };
  it.each([
    ['automation', 'Approved', [move('91001', '2026-02-24T11:00:00.000+0000', ACCT.automation, 'Pending', 'Approved')]],
    ['a registered agent', 'Approved', [move('91001', '2026-02-24T11:00:00.000+0000', ACCT.codeAssist, 'Pending', 'Approved')]],
    ['nobody (no history)', 'Approved', []],
    ['automation', 'Returned', [move('91001', '2026-02-24T11:00:00.000+0000', ACCT.automation, 'Pending', 'Returned', 'No')]],
    [
      'a person earlier, then a change the history does not show',
      'Approved',
      [
        move('91001', '2026-02-24T11:00:00.000+0000', ACCT.fay, 'Pending', 'Approved'),
        move('91002', '2026-02-25T11:00:00.000+0000', ACCT.fay, 'Approved', 'Pending'),
      ],
    ],
  ])('M3 decided by %s (%s): the review is pending and reported', (_who, status, histories) => {
    const { out, state } = review(status, histories);
    expect(state).toBe('pending');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-60|reviewer']);
    expectSentence(oneError(out, 'missing-required', 'DEMO-60', 'reviewer').message, 'DEMO-60');
  });

  it.each([
    ['Approved', 'approved'],
    ['Returned', 'returned'],
  ])('M3 %s by a person stays %s, with no error', (status, state) => {
    const result = review(status, [move('91001', '2026-02-24T11:00:00.000+0000', ACCT.fay, 'Pending', status, 'Why')]);
    expect(result.state).toBe(state);
    expect(errorTriples(result.out)).toEqual([]);
  });
});

describe('M4 a dependency has a delivery date only when it is delivered', () => {
  const run = (status: string, resolutiondate: string | null) =>
    normaliseJira(
      inputFor([...TD, openTd4(), 'DEMO-10', 'DEMO-12', edit(fixtureIssue('DEMO-100'), { status, fields: { resolutiondate } })]),
    );
  it('M4 blocked with a resolution date: no delivery date, and the date is reported', () => {
    const out = run('Blocked', '2026-11-01T10:00:00.000+0000');
    expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { status: 'blocked', deliveredOn: null }, 'dependency');
    expect(errorTriples(out)).toEqual(['unexpected-value|DEMO-100|resolutiondate']);
    expect(out.errors[0]?.value).toBe('2026-11-01T10:00:00.000+0000');
  });
  it('M4 delivered with a resolution date: that day in UTC, and no error', () => {
    const out = run('Delivered', '2026-11-02T00:30:00.000+0100');
    expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { status: 'delivered', deliveredOn: '2026-11-01' }, 'dependency');
    expect(errorTriples(out)).toEqual([]);
  });
});

describe('M5 an unknown hub stays unknown', () => {
  it('M5 no known pod: no hub row, and no hub on the dependency from that deliverable', () => {
    const noPod = edit(fixtureIssue('DEMO-12'), { fields: { pod: null } });
    const out = normaliseJira(inputFor([...TD, openTd4(), 'DEMO-10', noPod, 'DEMO-100']));
    expect(out.rows.deliverableHub).toEqual([{ deliverableId: 'jira-20003', hubId: 'hub-london', position: 0 }]);
    expectRow(rowWhere(out.rows.deliverable, 'id', 'jira-20004', 'deliverable'), { podId: null }, 'TD-1002');
    expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { fromHubId: 'hub-london', toHubId: null }, 'dependency');
    expect(errorTriples(out)).toEqual([]);
  });
  it('M5 a person the directory does not know has no hub', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-11', 'DEMO-37']));
    expectRow(rowWhere(out.rows.person, 'accountId', ACCT.gus, 'person'), { hubId: null }, 'person');
  });
});

describe('M6 the first claim on a Deliverable ID holds', () => {
  const second = () => edit(fixtureIssue('DEMO-5'), { status: 'Ideation & Requirements' });
  it('M6 when the first deliverable has no stage, the second still does not take its id or Epics', () => {
    const out = normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-3'), { status: 'Parked' }), second(), 'DEMO-10']));
    expect(out.rows.deliverable).toEqual([]);
    expect(out.rows.deliverableEpic).toEqual([]);
    expect(errorTriples(out)).toEqual(['duplicate-ref|DEMO-5|deliverableId', 'missing-required|DEMO-3|pdlcStage']);
    expect(findingPairs(out)).toEqual(['DQ1:DEMO-3,DEMO-5', 'DQ3:DEMO-3']);
    expect(out.counts['skipped.deliverable']).toBe(2);
  });
  it('M6 nor when the first one could not be read because of a bad date', () => {
    const out = normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-3'), { fields: { created: 'soon' } }), second(), 'DEMO-10']));
    expect(out.rows.deliverable).toEqual([]);
    expect(out.rows.deliverableEpic).toEqual([]);
    expect(findingPairs(out)).toEqual(['DQ1:DEMO-3,DEMO-5']);
    expect(errorTriples(out)).toEqual(['duplicate-ref|DEMO-5|deliverableId', 'invalid-date|DEMO-3|created']);
  });
  it('M6 a third claim is reported as well', () => {
    const third = edit(fixtureIssue('DEMO-5'), { key: 'DEMO-9', id: '20009' });
    const out = normaliseJira(inputFor([...TD, second(), third]));
    expect(values(out.rows.deliverable, 'id')).toEqual(['jira-20003']);
    expect(findingPairs(out)).toEqual(['DQ1:DEMO-3,DEMO-5', 'DQ1:DEMO-3,DEMO-9']);
  });
});

describe('M7 evidence belongs to one deliverable', () => {
  /** A story of TD-1002, and an outcome of TD-1002. */
  const story = () => edit(fixtureIssue('DEMO-22'), { key: 'DEMO-70', id: '20070', parent: fixtureIssue('DEMO-12'), noLinks: true, fields: { outcomeId: null } });
  const outcome = () => edit(fixtureIssue('DEMO-40'), { key: 'DEMO-71', id: '20071', parent: fixtureIssue('DEMO-4'), noLinks: true });
  const evidence = (parent: JiraIssue | null, ...links: JiraIssue[]) => {
    const e = edit(fixtureIssue('DEMO-82'), { parent, noLinks: true });
    e.fields.issuelinks = links.map((l, n) => outwardLink('Evidences', String(59100 + n), l));
    return e;
  };
  const book = [...TD, openTd4(), 'DEMO-10', 'DEMO-12', 'DEMO-20', 'DEMO-40'];

  it('M7 the parent wins: links into another deliverable are dropped and reported', () => {
    const out = normaliseJira(inputFor([...book, story(), outcome(), evidence(fixtureIssue('DEMO-3'), story(), outcome())]));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { deliverableId: 'jira-20003', workItemKey: null, outcomeId: null }, 'evidence');
    expect(errorTriples(out)).toEqual(['conflicting-link|DEMO-82|Evidences']);
    expect(out.errors[0]?.value).toBe('DEMO-70, DEMO-71');
  });
  it('M7 with no parent, the first link decides, and one into another deliverable is dropped and reported', () => {
    const out = normaliseJira(inputFor([...book, story(), outcome(), evidence(null, fixtureIssue('DEMO-20'), outcome())]));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { deliverableId: 'jira-20003', workItemKey: 'DEMO-20', outcomeId: null }, 'evidence');
    expect(errorTriples(out)).toEqual(['conflicting-link|DEMO-82|Evidences']);
  });
  it('M7 a parent that was not written: the evidence is not written either, whatever it links to (C7)', () => {
    const bad = edit(fixtureIssue('DEMO-3'), { fields: { deliverableId: 'td-1001' } });
    const out = normaliseJira(inputFor([...TOP, bad, openTd4(), 'DEMO-12', story(), evidence(bad, story())]));
    expect(out.rows.evidence).toEqual([]);
    expect(errorsFor(out, 'DEMO-82').map((e) => e.code)).toEqual(['unresolved-deliverable']);
    expect(out.counts['skipped.evidence']).toBe(1);
  });
  it('M7 nor when its parent is outside the issues read', () => {
    const out = normaliseJira(inputFor([...TOP, openTd4(), 'DEMO-12', story(), evidence(fixtureIssue('DEMO-3'), story())]));
    expect(out.rows.evidence).toEqual([]);
    expect(errorsFor(out, 'DEMO-82').map((e) => e.code)).toEqual(['unresolved-deliverable']);
  });
  it('M7 a story whose Epic names a deliverable that was not written is also another deliverable', () => {
    const stray = edit(fixtureIssue('DEMO-13'), { noLinks: true });
    const under = edit(story(), { parent: stray });
    const out = normaliseJira(inputFor([...book, stray, under, evidence(fixtureIssue('DEMO-3'), under)]));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { deliverableId: 'jira-20003', workItemKey: null }, 'evidence');
    expect(errorTriples(out)).toEqual(['conflicting-link|DEMO-82|Evidences']);
  });
});

describe('M8 one odd issue never stops the run', () => {
  const broken = (change: (issue: JiraIssue) => void) => {
    const issue = edit(fixtureIssue('DEMO-23'), { key: 'DEMO-78', id: '20078', noLinks: true });
    change(issue);
    return normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-22', issue]));
  };
  it.each<[string, (f: Record<string, unknown>) => void]>([
    ['no status', (f) => (f.status = null)],
    ['no issue type', (f) => (f.issuetype = undefined)],
  ])('M8 an issue with %s is reported, and the rest is written', (_name, change) => {
    const out = broken((i) => change(i.fields));
    expect(values(out.rows.workItem, 'key')).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-10', 'DEMO-22']);
    expect(errorTriples(out)).toEqual(['unreadable|DEMO-78|issue']);
    expectSentence(out.errors[0]!.message, 'DEMO-78');
    expect(out.counts['skipped.unreadable']).toBe(1);
  });
  it('M8 an entry with no fields at all is reported', () => {
    const input = inputFor(['DEMO-1']);
    const out = normaliseJira({ ...input, issues: [...input.issues, { id: '9', key: 'DEMO-9' } as JiraIssue, null as unknown as JiraIssue] });
    expect(values(out.rows.workItem, 'key')).toEqual(['DEMO-1']);
    expect(out.errors.map((e) => `${e.code}|${e.issueKey}`)).toEqual(['unreadable|(no key)', 'unreadable|DEMO-9']);
  });
  it.each<[string, (f: Record<string, unknown>) => void]>([
    ['labels', (f) => (f.labels = null)],
    ['links', (f) => (f.issuelinks = null)],
    ['a link with no type', (f) => (f.issuelinks = [{ id: '1' }])],
    ['a parent with no fields', (f) => (f.parent = { id: '20010', key: 'DEMO-10' })],
  ])('M8 an issue with odd or no %s is still written', (_name, change) => {
    const out = broken((i) => change(i.fields));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-78', 'story'), { epicKey: 'DEMO-10' }, 'story');
    expect(errorTriples(out)).toEqual([]);
  });
  it('M8 a failure in the middle of an issue leaves no half-written rows, and is reported', () => {
    // A getter that throws stands for anything the code did not foresee.
    const bad = edit(fixtureIssue('DEMO-90'), {});
    Object.defineProperty(bad.fields, 'description', { enumerable: false, get: () => { throw new Error('unforeseen'); } });
    const input = inputFor([...TD, 'DEMO-91']);
    const out = normaliseJira({ ...input, issues: [...input.issues, bad] });
    expect(values(out.rows.raidItem, 'key')).toEqual(['DEMO-91']);
    expect(errorTriples(out)).toEqual(['unreadable|DEMO-90|issue']);
    expect(JSON.stringify(out.errors)).not.toContain('unforeseen');
  });
  it('M8 a deliverable that fails after its moves were read leaves none of its rows', () => {
    const input = inputFor([...TD, edit(fixtureIssue('DEMO-8'), { status: DESIGN })], { changelogs: changelogsOf({ '20008': fixtureHistories('70201') }) });
    expect(normaliseJira(input).rows.pdlcMove, 'the move is there without the failure').toHaveLength(1);
    const bad = input.issues.find((i) => i.key === 'DEMO-8')!;
    Object.defineProperty(bad.fields, input.fieldMap.governanceMode!, { enumerable: false, get: () => { throw new Error('unforeseen'); } });
    const { person: _people, workItem: _items, ...rows } = normaliseJira(input).rows;
    expect(JSON.stringify(rows)).toContain('jira-20003');
    expect(JSON.stringify(rows)).not.toContain('jira-20008');
  });
  it('M8 history entries with no author, no items or an item with no text are read', () => {
    const entry = move('92001', '2026-02-11T09:00:00.000+0000', ACCT.ada, 'Ideation & Requirements', DESIGN);
    const back = move('92002', '2026-02-12T09:00:00.000+0000', ACCT.ada, DESIGN, 'Ideation & Requirements', 'x');
    delete (entry as { author?: unknown }).author;
    const reason = back.items[1]! as { toString?: unknown };
    delete reason.toString;
    const noItems = { ...entry, id: '92003', items: undefined as never };
    const out = normaliseJira(
      inputFor([...TOP, edit(fixtureIssue('DEMO-8'), { status: 'Ideation & Requirements' })], { changelogs: changelogsOf({ '20008': [entry, back, noItems] }) }),
    );
    expect(out.rows.pdlcMove.map((m) => [m.id, m.actorKind, m.reason])).toEqual([
      ['jira-move-92001', 'system', null],
      ['jira-move-92002', 'human', '(no reason recorded in Jira)'],
    ]);
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-8|returnReason']);
  });
  it('M8 the same history entry twice is one move', () => {
    const entry = fixtureHistories('70201')[0]!;
    const out = normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-8'), { status: DESIGN })], { changelogs: changelogsOf({ '20008': [entry, structuredClone(entry)] }) }));
    expect(values(out.rows.pdlcMove, 'id')).toEqual(['jira-move-70201']);
    // A decision has no such step to fall back on: the database would refuse the second one.
    const decided = move('95101', '2026-02-11T09:00:00.000+0000', ACCT.fay, 'Pending', 'Approved');
    const review = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-60'), { status: 'Approved' })], { changelogs: changelogsOf({ '20060': [decided, structuredClone(decided)] }) }));
    expect(values(review.rows.pdlcReviewDecision, 'id')).toEqual(['jira-decision-95101']);
  });
  it('M8 a value is cut by whole characters, never through an emoji', () => {
    const value = 'x'.repeat(199) + '🚀🚀';
    const out = normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-6'), { fields: { deliverableId: value } })]));
    expect(out.errors[0]?.value).toBe('x'.repeat(199) + '🚀');
  });
  it('M8 initials are whole characters, and a user with no name is a former user', () => {
    const input = inputFor([...TOP, 'DEMO-11', 'DEMO-37', 'DEMO-38']);
    const users = [
      { accountId: ACCT.gus, accountType: 'atlassian' as const, displayName: '🚀rocket 😀smile', active: true },
      { accountId: ACCT.former, accountType: 'atlassian' as const, displayName: null as unknown as string, active: false },
    ];
    const out = normaliseJira({ ...input, users });
    expectRow(rowWhere(out.rows.person, 'accountId', ACCT.gus, 'person'), { initials: '🚀😀' }, 'person');
    expectRow(rowWhere(out.rows.person, 'accountId', ACCT.former, 'person'), { name: 'Former user', initials: 'FU' }, 'person');
  });
  it('M8 characters the database refuses (NUL, half an emoji) are replaced where they can be seen', () => {
    const out = broken((i) => (i.fields.summary = 'a\u0000b \ud83d end'));
    expect(rowWhere(out.rows.workItem, 'key', 'DEMO-78', 'story').summary).toBe('a\ufffdb \ufffd end');
  });
  it.each([
    ['unknown', 'undefined', 'unknown-option'],
    ['a name every object has', 'toString', 'unknown-option'],
    ['missing', null, 'missing-required'],
  ])('M8 a status category that is %s becomes to-do and is reported', (_name, key, code) => {
    const out = broken((i) => {
      const status = i.fields.status as { statusCategory?: unknown };
      if (key) status.statusCategory = { id: 1, key, name: 'No Category' };
      else delete status.statusCategory;
    });
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-78', 'story'), { statusCategory: 'to-do' }, 'story');
    expect(errorTriples(out)).toEqual([`${code}|DEMO-78|statusCategory`]);
  });
  it('M8 a date the database cannot hold (year 0) is reported, not written', () => {
    const out = broken((i) => {
      i.fields.duedate = '0000-05-01';
      i.fields.resolutiondate = '0001-01-01T00:30:00.000+0100';
    });
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-78', 'story'), { due: null, resolved: null }, 'story');
    expect(errorTriples(out)).toEqual(['invalid-date|DEMO-78|dueDate', 'invalid-date|DEMO-78|resolutiondate']);
  });
  it('M8 two issues with one key: the one updated last is kept, the other is reported', () => {
    const twin = edit(fixtureIssue('DEMO-22'), { id: '20079', fields: { summary: 'Newer twin', updated: '2026-11-30T09:00:00.000+0000' } });
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', 'DEMO-22', twin]));
    expect(values(out.rows.workItem, 'key')).toEqual(['DEMO-1', 'DEMO-2', 'DEMO-10', 'DEMO-22']);
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-22', 'story'), { jiraId: 20079, summary: 'Newer twin' }, 'story');
    expect(errorTriples(out)).toEqual(['duplicate-ref|DEMO-22|key']);
  });
});

describe('M9 issue types', () => {
  it('M9 names match in any case, and Subtask is Sub-task', () => {
    const out = normaliseJira(
      inputFor([...TOP, 'DEMO-3', typed(fixtureIssue('DEMO-10'), 'EPIC'), typed(fixtureIssue('DEMO-20'), ' story '), typed(fixtureIssue('DEMO-21'), 'Subtask')]),
    );
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-10', 'epic'), { type: 'epic' }, 'epic');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'story'), { type: 'story', epicKey: 'DEMO-10' }, 'story');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-21', 'sub-task'), { type: 'sub-task', epicKey: 'DEMO-10' }, 'sub-task');
    expect(findingPairs(out)).toEqual([]);
  });
  it('M9 the type of an Epic outside the scope matches in any case too', () => {
    const story = fixtureIssue('DEMO-51');
    story.fields.parent!.fields!.issuetype.name = 'epic';
    const out = normaliseJira(inputFor([story]));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-51', 'story'), { epicKey: 'OTHER-5' }, 'story');
  });
  it('M9 a type the sync does not know is reported once for each type and project, with the number of issues, and counted', () => {
    const odd = (n: number, name: string, project = 'DEMO') =>
      typed(edit(fixtureIssue('DEMO-23'), { key: `${project}-${n}`, id: String(20000 + n), noLinks: true }), name);
    const out = normaliseJira(inputFor([...TOP, odd(202, 'Change Request'), odd(201, 'change request'), odd(203, 'Incident'), odd(204, 'Incident', 'OPS')]));
    expect(values(out.rows.workItem, 'key')).toEqual(['DEMO-1', 'DEMO-2']);
    expect(findingPairs(out)).toEqual(['DQ12:DEMO-201', 'DQ12:DEMO-203', 'DQ12:OPS-204']);
    const first = out.findings.find((f) => f.issueKeys[0] === 'DEMO-201')!;
    expectSentence(first.message, 'DEMO-201', '2 issues', 'DEMO');
    expect(first.message.toLowerCase()).toContain('change request');
    expect(out.counts['skipped.unknownType']).toBe(4);
  });
});

// Kept apart from M1 to M9: what the review asked to hold while they change.
it('a run with nothing wrong reports nothing', () => {
  const out = normaliseJira(inputFor([...TOP, 'DEMO-8'], { runAt: RUN_AT, changelogs: changelogsOf({ '20008': fixtureHistories('70201', '70202') }) }));
  expect(errorTriples(out)).toEqual([]);
  expect(findingPairs(out)).toEqual([]);
  expect(maybeRowWhere(out.rows.deliverable, 'ref', 'TD-1005')).toBeDefined();
  expect(() => oneFinding(out, 'DQ12')).toThrow();
});
