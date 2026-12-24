/**
 * The should-fix findings (S10 to S25) of delivery/phase-2/review-2.3-normaliser.md.
 * The lines the review could break unnoticed are in normalise.lines.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from './normalise';
import { errorTriples, expectRow, expectSentence, findingPairs, oneError, oneFinding, rowWhere, values } from './normalise/test-assert';
import { ACCT, changelogsOf, edit, fixtureHistories, fixtureIssue, inputFor, inwardLink, linked, move, option, sprintValue, withLinks } from './normalise/test-input';
import { text } from './normalise/text';
import type { JiraIssue } from './types';

const TOP = ['DEMO-1', 'DEMO-2'];
const TD = [...TOP, 'DEMO-3'];
const DESIGN = 'Design & Specifications';
const RISK = 'Risk, Control & Compliance Reviews';
const openTd4 = () => edit(fixtureIssue('DEMO-4'), { status: DESIGN, fields: { resolutiondate: null } });

describe('S10 rich text', () => {
  const p = (...content: unknown[]) => ({ type: 'paragraph', content });
  const t = (value: string) => ({ type: 'text', text: value });
  const doc = (...content: unknown[]) => text({ type: 'doc', version: 1, content });
  const cell = (...content: unknown[]) => ({ type: 'tableCell', content });
  const row = (...content: unknown[]) => ({ type: 'tableRow', content });
  const item = (...content: unknown[]) => ({ type: 'listItem', content });

  it('S10 keeps rows, cells and the blocks in a cell apart', () => {
    const table = { type: 'table', content: [row(cell(p(t('Risk'))), cell(p(t('Owner')))), row(cell(p(t('Late')), p(t('Vendor'))), cell(p()), cell(p(t('x'))))] };
    expect(doc(p(t('Before')), table)).toBe('Before\n\nRisk | Owner\nLate / Vendor |  | x');
  });
  it('S10 keeps list items, a list in a list and a second paragraph apart', () => {
    const inner = { type: 'orderedList', content: [item(p(t('a'))), item(p(t('b')))] };
    expect(doc({ type: 'bulletList', content: [item(p(t('One')), p(t('more')), inner), item(p(t('Two')))] })).toBe('- One\n  more\n  - a\n  - b\n- Two');
    const task = (s: string) => ({ type: 'taskItem', content: [t(s)] });
    expect(doc({ type: 'taskList', content: [task('Do'), { type: 'taskList', content: [task('Sub')] }] })).toBe('- Do\n  - Sub');
  });
  it('S10 keeps the blocks in a panel, quote or layout apart', () => {
    for (const type of ['panel', 'blockquote', 'expand', 'layoutColumn']) expect(doc({ type, content: [p(t('a')), p(t('b'))] }), type).toBe('a\n\nb');
  });
  it('S10 prints mentions, dates, links, emoji, status labels and line breaks', () => {
    const nodes = [
      { type: 'mention', attrs: { id: ACCT.ada, text: '@Ada' } },
      t(' '),
      { type: 'date', attrs: { timestamp: String(Date.parse('2026-10-01T00:00:00Z')) } },
      t(' '),
      { type: 'inlineCard', attrs: { url: 'https://docs.example.com/a' } },
      t(' '),
      { type: 'emoji', attrs: { shortName: ':tada:', text: '🎉' } },
      { type: 'emoji', attrs: { shortName: ':logo:' } },
      { type: 'hardBreak' },
      { type: 'status', attrs: { text: 'BLOCKED' } },
    ];
    expect(doc(p(...nodes))).toBe('@Ada 2026-10-01 https://docs.example.com/a 🎉:logo:\nBLOCKED');
    const media = { type: 'mediaSingle', content: [{ type: 'media', attrs: { alt: 'Chart' } }] };
    expect(doc({ type: 'blockCard', attrs: { url: 'https://docs.example.com/b' } }, media)).toBe('https://docs.example.com/b\n\nChart');
  });
  it('S10 a node that is not what it should be does not stop the text', () => {
    expect(doc(null, p(null, t('a')), { type: 'table', content: 'x' }, { type: 'date' }, { type: 'mention' })).toBe('a');
  });
});

describe('S11 records with a gap are kept', () => {
  it.each([
    ['no', null, 'missing-required'],
    ['a bad', '2026-11-03', 'invalid-date'],
  ])('S11 evidence with %s Observed At is written with no date, and reported', (_name, observedAt, code) => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-82'), { fields: { observedAt } })]));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { observedAt: null, result: 'pass', stageId: 'build-test-validate' }, 'evidence');
    expect(values(out.rows.pdlcStageEvidence, 'evidenceId')).toEqual(['jira-20082']);
    expect(errorTriples(out)).toEqual([`${code}|DEMO-82|observedAt`]);
  });
  it.each([
    ['no', null, 'missing-required'],
    ['a bad', '2026-02-30', 'invalid-date'],
  ])('S11 a milestone with %s date is written with no date, keeps its status and links, and is reported', (_name, duedate, code) => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-40', edit(fixtureIssue('DEMO-110'), { status: 'Missed', fields: { duedate } })]));
    expectRow(rowWhere(out.rows.milestone, 'id', 'jira-20110', 'milestone'), { date: null, status: 'missed' }, 'milestone');
    expect(out.rows.milestoneOutcome).toHaveLength(1);
    expect(errorTriples(out)).toEqual([`${code}|DEMO-110|dueDate`]);
  });
  it.each([
    ['no', null, 'missing-required'],
    ['an unknown', option('Worry'), 'unknown-option'],
  ])('S11 a RAID item with %s kind is kept as a risk, and reported', (_name, raidKind, code) => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-92'), { fields: { raidKind } })]));
    expectRow(rowWhere(out.rows.raidItem, 'key', 'DEMO-92', 'RAID item'), { kind: 'risk', severity: 'low' }, 'RAID item');
    expect(errorTriples(out)).toEqual([`${code}|DEMO-92|raidKind`]);
  });
});

describe('S13 the Product Manager decides after the others in every round', () => {
  const review = (key: string, id: string, created: string, role = 'Tech Lead', status = 'Approved') => {
    const issue = edit(fixtureIssue('DEMO-60'), { key, id, status, fields: { reviewRole: option(role) } });
    issue.fields.created = created;
    return issue;
  };
  const approve = (id: string, at: string, who: string) => [move(id, at, who, 'Pending', 'Approved')];
  const opened1 = '2026-02-01T09:00:00.000+0000';
  const round1 = [review('DEMO-601', '20601', opened1), review('DEMO-602', '20602', opened1, 'UX Design Lead'), review('DEMO-603', '20603', opened1, 'Product Manager')] as const;
  const decided1 = {
    '20601': approve('95001', '2026-02-02T09:00:00.000+0000', ACCT.fay),
    '20602': approve('95002', '2026-02-02T10:00:00.000+0000', ACCT.dev),
    '20603': approve('95003', '2026-02-03T09:00:00.000+0000', ACCT.ada),
  };

  it('S13 all required reviews decided first: no finding', () => {
    expect(findingPairs(normaliseJira(inputFor([...TD, ...round1], { changelogs: changelogsOf(decided1) })))).toEqual([]);
  });
  it('S13 a second round opened with new review issues clears the first: an early gate decision is DQ7', () => {
    const opened2 = '2026-03-01T09:00:00.000+0000';
    const round2 = [review('DEMO-611', '20611', opened2, 'Tech Lead', 'Pending'), review('DEMO-612', '20612', opened2, 'UX Design Lead'), review('DEMO-613', '20613', opened2, 'Product Manager')];
    const changelogs = changelogsOf({ ...decided1, '20612': approve('95012', '2026-03-02T10:00:00.000+0000', ACCT.dev), '20613': approve('95013', '2026-03-03T09:00:00.000+0000', ACCT.ada) });
    expect(findingPairs(normaliseJira(inputFor([...TD, ...round1, ...round2], { changelogs })))).toEqual(['DQ7:DEMO-613']);
  });
  it('S13 a review that goes back to Pending is open again', () => {
    const changelogs = changelogsOf({ ...decided1, '20601': [...decided1['20601'], move('95004', '2026-02-02T11:00:00.000+0000', ACCT.fay, 'Approved', 'Pending')] });
    const out = normaliseJira(inputFor([...TD, edit(round1[0], { status: 'Pending' }), round1[1], round1[2]], { changelogs }));
    expect(findingPairs(out)).toEqual(['DQ7:DEMO-603']);
  });
  it('S13 a decision by a bot decides nothing, and replaces the one before it', () => {
    const changelogs = changelogsOf({ ...decided1, '20601': [...decided1['20601'], move('95005', '2026-02-02T11:00:00.000+0000', ACCT.automation, 'Returned', 'Approved')] });
    const out = normaliseJira(inputFor([...TD, ...round1], { changelogs }));
    expect(findingPairs(out)).toEqual(['DQ7:DEMO-603']);
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-601|reviewer']);
    expect(values(out.rows.pdlcReviewDecision, 'id')).not.toContain('jira-decision-95005');
  });
  it('S13 an early bot decision is reported even when a person decided later', () => {
    const changelogs = changelogsOf({
      ...decided1,
      '20601': [...approve('95000', '2026-02-01T10:00:00.000+0000', ACCT.automation), move('95006', '2026-02-01T11:00:00.000+0000', ACCT.fay, 'Approved', 'Pending'), ...decided1['20601']],
    });
    const out = normaliseJira(inputFor([...TD, ...round1], { changelogs }));
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-601|reviewer']);
    expect(out.rows.pdlcReview.find((r) => r.stageId === 'design-specifications' && r.roleId === 'tech-lead')?.state).toBe('approved');
    expect(findingPairs(out)).toEqual([]);
  });
});

describe('S14 parent loops', () => {
  it('S14 a loop through an Epic is one DQ4 that names every issue in it, and the story keeps its Epic', () => {
    const epic = edit(fixtureIssue('DEMO-10'), { parent: fixtureIssue('DEMO-20') });
    for (const issues of [
      [epic, 'DEMO-20', 'DEMO-21'],
      ['DEMO-21', 'DEMO-20', epic],
    ]) {
      const out = normaliseJira(inputFor(issues));
      expect(findingPairs(out)).toEqual(['DQ4:DEMO-10,DEMO-20']);
      expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-20', 'story'), { epicKey: 'DEMO-10' }, 'story');
      expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-21', 'sub-task'), { epicKey: 'DEMO-10' }, 'sub-task');
    }
  });
  it('S14 Themes in a loop have no parent node, and a node under them keeps its own', () => {
    const a = edit(fixtureIssue('DEMO-1'), { parent: { id: '20006', key: 'DEMO-6' } });
    const b = edit(fixtureIssue('DEMO-1'), { key: 'DEMO-6', id: '20006', parent: fixtureIssue('DEMO-1') });
    const out = normaliseJira(inputFor([a, b, 'DEMO-2']));
    expect(findingPairs(out)).toEqual(['DQ4:DEMO-1,DEMO-6']);
    expect(out.rows.pmNode.map((n) => [n.ref, n.parentId])).toEqual([
      ['DEMO-1', null],
      ['DEMO-2', 'jira-20001'],
      ['DEMO-6', null],
    ]);
  });
});

describe('S15 the history and the status disagree', () => {
  const run = (status: string, histories: ReturnType<typeof move>[]) =>
    normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-8'), { status })], { changelogs: changelogsOf({ '20008': histories }) }));
  const design = (out: ReturnType<typeof run>) => out.rows.pdlcStageState.find((s) => s.stageId === 'design-specifications');

  it('S15 a history that ends at another stage is a finding; the history still decides (N55)', () => {
    const out = run(RISK, fixtureHistories('70201'));
    expect(findingPairs(out)).toEqual(['DQ9:DEMO-8']);
    expectSentence(oneFinding(out, 'DQ9').message, 'DEMO-8', DESIGN, RISK);
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20008', 'run'), { currentStage: 'design-specifications' }, 'run');
  });
  it('S15 also when the last change went to a status in no workflow, or the deliverable is Closed without a change', () => {
    const parked = run(DESIGN, [...fixtureHistories('70201'), move('96001', '2026-02-20T09:00:00.000+0000', ACCT.ada, DESIGN, 'Parked')]);
    expect(findingPairs(parked)).toEqual(['DQ3:DEMO-8', 'DQ9:DEMO-8']);
    expect(findingPairs(run('Closed', fixtureHistories('70201', '70202')))).toEqual(['DQ9:DEMO-8']);
  });
  it('S15 a stage entered from an unmapped status starts with that change, not at creation', () => {
    const out = run(DESIGN, [move('96002', '2026-02-20T09:00:00.000+0000', ACCT.ada, 'Parked', DESIGN)]);
    expect(design(out)?.enteredAt).toBe('2026-02-20T09:00:00.000Z');
    expectRow(rowWhere(out.rows.pdlcRun, 'id', 'jira-20008', 'run'), { startedAt: '2026-02-04T09:00:00.000Z' }, 'run');
    expect(out.rows.pdlcMove).toEqual([]);
  });
  it('S15 when no change went to a stage, the date is not known', () => {
    const out = run(DESIGN, [move('96003', '2026-02-20T09:00:00.000+0000', ACCT.ada, 'Parked', 'Parked')]);
    expect(design(out)).toMatchObject({ status: 'in-progress', enteredAt: null });
    expect(findingPairs(out)).toEqual(['DQ3:DEMO-8', 'DQ9:DEMO-8']);
  });
});

describe('S16 links that are not used', () => {
  const far = { id: '990001', key: 'OTHER-1' };
  it('S16 a dependency uses one deliverable at each end, and reports the others', () => {
    const third = edit(fixtureIssue('DEMO-8'), { noLinks: true });
    const dependency = fixtureIssue('DEMO-100');
    dependency.fields.issuelinks.push(inwardLink('Needs', '59301', third), inwardLink('Provides', '59302', fixtureIssue('DEMO-20')), inwardLink('Needs', '59303', far));
    const out = normaliseJira(withLinks([...TD, openTd4(), third, 'DEMO-10', 'DEMO-12', 'DEMO-20', dependency]));
    expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { fromDeliverableId: 'jira-20003', toDeliverableId: 'jira-20004' }, 'dependency');
    expect(errorTriples(out)).toEqual(['out-of-scope|DEMO-100|Needs', 'unused-link|DEMO-100|Needs', 'unused-link|DEMO-100|Provides']);
    expect(oneError(out, 'unused-link', 'DEMO-100', 'Needs').value).toBe('DEMO-8');
    expect(oneError(out, 'out-of-scope', 'DEMO-100', 'Needs').value).toBe('OTHER-1');
  });
  it('S16 a dependency whose provider is outside the scope says so', () => {
    const dependency = edit(fixtureIssue('DEMO-100'), { noLinks: true });
    dependency.fields.issuelinks = [inwardLink('Provides', '59304', far), inwardLink('Needs', '59305', fixtureIssue('DEMO-3'))];
    const out = normaliseJira(withLinks([...TD, dependency]));
    expect(out.rows.dependency).toEqual([]);
    expect(errorTriples(out)).toEqual(['out-of-scope|DEMO-100|Provides', 'unresolved-deliverable|DEMO-100|deliverableId']);
  });
  it('S16 a dependency from a deliverable to itself is left out and reported', () => {
    const dependency = edit(fixtureIssue('DEMO-100'), { noLinks: true });
    dependency.fields.issuelinks = [inwardLink('Provides', '59306', fixtureIssue('DEMO-3')), inwardLink('Needs', '59307', fixtureIssue('DEMO-3'))];
    const out = normaliseJira(withLinks([...TD, dependency]));
    expect(out.rows.dependency).toEqual([]);
    expect(out.counts['skipped.dependency']).toBe(1);
    expect(errorTriples(out)).toEqual(['self-dependency|DEMO-100|Needs']);
  });
  it('S16 evidence uses one work item and one outcome, and reports the rest', () => {
    const others = ['DEMO-22', 'DEMO-20', 'DEMO-40', 'DEMO-43'];
    const evidence = linked(fixtureIssue('DEMO-82'), 'Evidences', ...others.map((k) => fixtureIssue(k)), far);
    const out = normaliseJira(withLinks([...TD, 'DEMO-10', ...others, evidence], { changelogs: changelogsOf({ '20043': fixtureHistories('73001') }) }));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20082', 'evidence'), { workItemKey: 'DEMO-20', outcomeId: 'jira-20040' }, 'evidence');
    expect(errorTriples(out)).toEqual(['out-of-scope|DEMO-82|Evidences', 'unused-link|DEMO-82|Evidences']);
    expect(oneError(out, 'unused-link', 'DEMO-82').value).toBe('DEMO-22, DEMO-43');
  });
  it('S16 a milestone with every link outside says that, one with some says which, and one with none says nothing', () => {
    const run = (...others: Array<{ id: string; key: string }>) =>
      normaliseJira(withLinks([...TD, 'DEMO-10', 'DEMO-20', linked(fixtureIssue('DEMO-110'), 'Delivers', ...others)]));
    const all = run(far);
    expect(errorTriples(all)).toEqual(['out-of-scope|DEMO-110|Delivers']);
    expect(all.errors[0]?.message).toContain('only work outside');
    expect(all.rows.milestone).toHaveLength(1);
    const some = run(far, fixtureIssue('DEMO-20'));
    expect(some.rows.milestoneWorkItem).toHaveLength(1);
    expect(errorTriples(some)).toEqual(['out-of-scope|DEMO-110|Delivers']);
    expect(some.errors[0]?.message).not.toContain('only work outside');
    expect(errorTriples(run())).toEqual([]);
  });
  it('S16 a milestone that delivers something that is neither work nor an outcome reports that link', () => {
    const out = normaliseJira(withLinks([...TD, 'DEMO-82', linked(fixtureIssue('DEMO-110'), 'Delivers', fixtureIssue('DEMO-82'))]));
    expect(errorTriples(out)).toEqual(['unused-link|DEMO-110|Delivers']);
  });
  it('S16 a link to an issue that was read but could not be used is not called outside the scope', () => {
    const bad = edit(fixtureIssue('DEMO-20'), { fields: { created: 'x' } });
    const out = normaliseJira(inputFor([...TD, bad, 'DEMO-110']));
    expect(errorTriples(out)).toEqual(['invalid-date|DEMO-20|created']);
  });
});

describe('S20 errors name an account, not a person', () => {
  it('S20 a user in an error is the account id, without the name or email', () => {
    const user = { accountId: ACCT.codeAssist, accountType: 'app', displayName: 'Code Assist (app)', emailAddress: 'bot@example.com', active: true };
    const criterion = edit(fixtureIssue('DEMO-43'), { fields: { acceptedBy: user } });
    const out = normaliseJira(inputFor([...TD, 'DEMO-40', criterion], { changelogs: changelogsOf({ '20043': fixtureHistories('73001') }) }));
    expect(oneError(out, 'agent-cannot-accept', 'DEMO-43', 'acceptedBy').value).toBe(ACCT.codeAssist);
  });
  it('S20 a list of users, a mention and a typed email address are covered too', () => {
    const user = { accountId: ACCT.automation, accountType: 'app', displayName: 'Automation for Jira', emailAddress: 'bot@example.com' };
    const named = { displayName: 'No Account', emailAddress: 'none@example.com', active: false };
    const mention = { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: ACCT.ada, text: '@Ada Example' } }] }] };
    const story = edit(fixtureIssue('DEMO-22'), { fields: { humanReviewer: [user, named], agentId: 'ada@example.com', riskTier: mention } });
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', story]));
    expect(errorTriples(out)).toEqual(['invalid-pattern|DEMO-22|agentId', 'not-a-person|DEMO-22|humanReviewer', 'unknown-option|DEMO-22|riskTier']);
    const log = JSON.stringify(out.errors);
    expect(log).toContain(ACCT.automation);
    expect(log).toContain(ACCT.ada);
    expect(log).not.toMatch(/example\.com|Automation for Jira|No Account|Ada Example/);
  });
});

describe('S22 a review that does not say what it is for', () => {
  it.each([
    [{ reviewRole: null }, ['missing-required|DEMO-60|reviewRole']],
    [{ pdlcStage: null }, ['missing-required|DEMO-60|pdlcStage']],
    [{ reviewRole: null, pdlcStage: null }, ['missing-required|DEMO-60|pdlcStage', 'missing-required|DEMO-60|reviewRole']],
    [{ reviewRole: option('Chair') }, ['unknown-option|DEMO-60|reviewRole']],
    [{ pdlcStage: option('Discovery') }, ['unknown-option|DEMO-60|pdlcStage']],
  ])('S22 %j', (fields, errors) => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-60'), { fields })], { changelogs: changelogsOf({ '20060': fixtureHistories('71003') }) }));
    expect(errorTriples(out)).toEqual(errors);
    expect(out.counts['skipped.pdlcReview']).toBe(1);
  });
});

describe('S25 other gaps that were silent', () => {
  const app = { accountId: ACCT.helper, accountType: 'app', displayName: 'Helper', active: true };
  it('S25 a Core Four seat or a Human Reviewer held by a bot is empty, and reported', () => {
    const td = edit(fixtureIssue('DEMO-3'), { fields: { 'core.tech-lead': app } });
    const story = edit(fixtureIssue('DEMO-22'), { fields: { humanReviewer: app } });
    const out = normaliseJira(inputFor([...TOP, td, 'DEMO-10', story]));
    expect(values(out.rows.deliverableCoreSeat, 'roleId')).not.toContain('tech-lead');
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-22', 'story'), { reviewerId: null }, 'story');
    expect(errorTriples(out)).toEqual(['not-a-person|DEMO-22|humanReviewer', 'not-a-person|DEMO-3|core.tech-lead']);
    expect(oneError(out, 'not-a-person', 'DEMO-3').value).toBe(ACCT.helper);
  });
  it('S25 a sprint that no board returned is one finding with the number of issues; a sprint without dates stays silent (C8)', () => {
    const story = (n: number, id: number) => edit(fixtureIssue('DEMO-23'), { key: `DEMO-${n}`, id: String(20000 + n), noLinks: true, fields: { sprint: [sprintValue(id, 'active')] } });
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', story(302, 77), story(301, 77), story(303, 3)]));
    expect(findingPairs(out)).toEqual(['DQ10:DEMO-301']);
    expectSentence(oneFinding(out, 'DQ10').message, 'DEMO-301', '2 issues', 'Sprint 77');
  });
  it('S25 a sprint field the sync cannot read is reported', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', edit(fixtureIssue('DEMO-23'), { fields: { sprint: 'com.example.Sprint@1[id=2]' } })]));
    expect(errorTriples(out)).toEqual(['unknown-option|DEMO-23|sprint']);
  });
  it.each<[string, JiraIssue | { id: string; key: string }, string]>([
    ['a Theme', fixtureIssue('DEMO-1'), 'unexpected-parent'],
    ['an issue outside the scope', { id: '990009', key: 'OTHER-9' }, 'out-of-scope'],
  ])('S25 a deliverable whose parent is %s has no node, and is reported', (_name, parent, code) => {
    const out = normaliseJira(inputFor([...TOP, edit(fixtureIssue('DEMO-8'), { parent })]));
    expectRow(rowWhere(out.rows.deliverable, 'ref', 'TD-1005', 'deliverable'), { pmNodeId: null }, 'deliverable');
    expect(errorTriples(out)).toEqual([`${code}|DEMO-8|parent`]);
    expect(out.errors[0]?.value).toBe(parent.key);
  });
  it('S25 an Agent ID with no Assignee Type is reported', () => {
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', edit(fixtureIssue('DEMO-22'), { fields: { agentId: 'code-assist' } })]));
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-22|assigneeType']);
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-22', 'story'), { assigneeType: 'human', assigneeId: 'person-eli' }, 'story');
  });
  it.each([[''], ['   '], [null]])('S25 an empty summary (%j) is said in words, once, and reported', (summary) => {
    const out = normaliseJira(inputFor([...TD, edit(fixtureIssue('DEMO-92'), { fields: { summary } })]));
    expect(rowWhere(out.rows.workItem, 'key', 'DEMO-92', 'work item').summary).toBe('(no summary recorded in Jira)');
    expect(rowWhere(out.rows.raidItem, 'key', 'DEMO-92', 'RAID item').title).toBe('(no summary recorded in Jira)');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-92|summary']);
  });
  it('S25 a field that holds something unreadable is reported, not read as empty', () => {
    const odd = edit(fixtureIssue('DEMO-22'), { fields: { riskTier: [option('T1')], pod: [option('Pod Alpha')], startDate: 20260101 } });
    const out = normaliseJira(inputFor([...TOP, 'DEMO-10', odd]));
    expectRow(rowWhere(out.rows.workItem, 'key', 'DEMO-22', 'story'), { riskTier: null, podId: null, startDate: null }, 'story');
    expect(errorTriples(out)).toEqual(['invalid-date|DEMO-22|startDate', 'unknown-option|DEMO-22|riskTier', 'unknown-pod|DEMO-22|pod']);
  });
});
