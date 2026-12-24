/**
 * Normaliser cases N61 to N73 (section F): criteria, reviews, evidence, RAID items,
 * dependencies, milestones and outcomes. Each test cuts the book down to its own issues
 * (the Theme, the Initiative and the Tech Deliverable DEMO-3 above them) and, where a
 * fixture carries a second fault, changes a copy so that the case stands alone.
 */
import { describe, expect, it } from 'vitest';
import { normaliseJira } from './normalise';
import { at, errorTriples, expectRow, findingPairs, oneError, rowWhere } from './normalise/test-assert';
import { RUN_AT, changelogsOf, edit, fixtureHistories, fixtureIssue, inputFor } from './normalise/test-input';

const TOP = ['DEMO-1', 'DEMO-2'];
const TD = [...TOP, 'DEMO-3'];

describe('F. Reviews, criteria, evidence, RAID, dependencies and milestones', () => {
  it('N61 a criterion moved Open then Accepted: state accepted, accepted_by_id from Accepted By, accepted_at the transition time', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-40', 'DEMO-43'], { changelogs: changelogsOf({ '20043': fixtureHistories('73001') }) }));
    expectRow(
      rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20043', 'criterion'),
      { outcomeId: 'jira-20040', text: 'Export completes within 30 minutes', mandatory: true, state: 'accepted', acceptedById: 'person-ada', acceptedAt: at('2026-04-02T09:00:00.000Z'), rejectedById: null, jiraId: 20043 },
      'criterion DEMO-43',
    );
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N62 a criterion Rejected with a Rejection Reason: state rejected, rejected_by_id the transition author, the reason set', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-40', 'DEMO-44'], { changelogs: changelogsOf({ '20044': fixtureHistories('73010') }) }));
    expectRow(
      rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20044', 'criterion'),
      { state: 'rejected', rejectedById: 'person-ben', rejectionReason: 'Two closed accounts are missing from the export.', acceptedById: null },
      'criterion DEMO-44',
    );
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N63 a criterion Accepted with Accepted By empty: the author when a person, otherwise written as open with error missing-required', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-41', 'DEMO-45', 'DEMO-46'], { changelogs: changelogsOf({ '20045': fixtureHistories('73020'), '20046': fixtureHistories('73030') }) }));
    // DEMO-45: accepted by Ben (a person). DEMO-46: accepted by the automation account, so it cannot stand as accepted.
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20045', 'criterion'), { state: 'accepted', acceptedById: 'person-ben', acceptedAt: at('2026-04-04T09:00:00.000Z') }, 'criterion DEMO-45');
    expectRow(rowWhere(out.rows.acceptanceCriterion, 'id', 'jira-20046', 'criterion'), { state: 'open', acceptedById: null, acceptedAt: null }, 'criterion DEMO-46');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-46|acceptedBy']);
    expect(oneError(out, 'missing-required', 'DEMO-46', 'acceptedBy').message).toContain('DEMO-46');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N64 a PDLC Review moved Pending, Returned, Pending, Approved: two decisions in time order (returned with its reason, then approved), review state approved', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-60'], { changelogs: changelogsOf({ '20060': fixtureHistories('71001', '71002', '71003') }) }));
    const decisions = out.rows.pdlcReviewDecision.filter((d) => d.runId === 'jira-20003' && d.stageId === 'design-specifications' && d.roleId === 'tech-lead');
    expect(decisions).toHaveLength(2);
    expectRow(decisions[0], { id: 'jira-decision-71001', decision: 'returned', reviewerId: 'person-fay', decidedAt: at('2026-02-15T11:00:00.000Z'), reason: 'Solution design does not cover failure handling.', position: 0 }, 'first decision');
    expectRow(decisions[1], { id: 'jira-decision-71003', decision: 'approved', reviewerId: 'person-fay', decidedAt: at('2026-02-24T11:00:00.000Z'), position: 1 }, 'second decision');
    const review = out.rows.pdlcReview.filter((r) => r.runId === 'jira-20003' && r.stageId === 'design-specifications');
    expectRow(rowWhere(review, 'roleId', 'tech-lead', 'review'), { state: 'approved', reviewerId: 'person-fay' }, 'Tech Lead review of Design');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N65 a Product Manager review decided before a required review of the same stage: decisions kept as recorded, finding DQ7', () => {
    const out = normaliseJira(
      inputFor([...TD, 'DEMO-60', 'DEMO-64'], { changelogs: changelogsOf({ '20060': fixtureHistories('71001', '71002', '71003'), '20064': fixtureHistories('71010') }) }),
    );
    const design = out.rows.pdlcReviewDecision.filter((d) => d.runId === 'jira-20003' && d.stageId === 'design-specifications');
    expect(design.map((d) => `${d.roleId}:${d.decision}:${d.id}`).sort()).toEqual(['product-manager:approved:jira-decision-71010', 'tech-lead:approved:jira-decision-71003', 'tech-lead:returned:jira-decision-71001']);
    expectRow(rowWhere(design, 'id', 'jira-decision-71010', 'PM decision'), { reviewerId: 'person-ada', decidedAt: at('2026-02-10T11:00:00.000Z') }, 'PM decision');
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.code).toBe('DQ7');
    expect(out.findings[0]?.issueKeys).toContain('DEMO-64');
    expect(out.findings[0]?.message).toContain('DEMO-64');
    expect(errorTriples(out)).toEqual([]);
  });

  it('N66 conditional evidence with no conditions: result pending, error missing-required on evidenceConditions', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-80']));
    expectRow(rowWhere(out.rows.evidence, 'id', 'jira-20080', 'evidence'), { result: 'pending', conditions: null, kind: 'requirements-validation' }, 'evidence DEMO-80');
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-80|evidenceConditions']);
    const err = oneError(out, 'missing-required', 'DEMO-80', 'evidenceConditions');
    expect(err.value).toBeNull();
    expect(err.message).toContain('DEMO-80');
    expect(findingPairs(out)).toEqual([]);
  });

  it('N67 evidence linked to a story and an Outcome: work_item_key and outcome_id both set, the deliverable resolved through the story\'s Epic', () => {
    // A copy with no parent, so the deliverable can only come from the links (story, then its Epic).
    const evidence = edit(fixtureIssue('DEMO-81'), { parent: null });
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-20', 'DEMO-40', evidence]));
    const row = rowWhere(out.rows.evidence, 'id', 'jira-20081', 'evidence');
    expectRow(row, { workItemKey: 'DEMO-20', outcomeId: 'jira-20040', deliverableId: 'jira-20003', kind: 'requirements-validation', result: 'conditional', stageId: 'ideation-requirements', provenance: 'reported' }, 'evidence DEMO-81');
    expect(row.conditions).toContain('Data owner signs off the field list');
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N68 evidence with no link and no deliverable to resolve: not written, error unresolved-deliverable', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-83']));
    expect(errorTriples(out)).toHaveLength(1);
    const err = oneError(out, 'unresolved-deliverable', 'DEMO-83', 'deliverableId');
    expect(err.message).toContain('DEMO-83');
    expect(out.rows.evidence).toEqual([]);
    expect(out.counts['skipped.evidence']).toBe(1);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N69 a RAID item of kind dependency: a raid_item row of that kind, and no dependency row invented', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-90']));
    expectRow(
      rowWhere(out.rows.raidItem, 'id', 'jira-20090', 'raid item'),
      { key: 'DEMO-90', kind: 'dependency', title: 'Reporting platform may not accept the export', deliverableId: 'jira-20003', ownerId: 'person-ben', severity: 'medium', status: 'open', mitigationDue: null, jiraId: 20090 },
      'raid DEMO-90',
    );
    expect(out.rows.dependency).toEqual([]);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  describe('N70 a Dependency with Provides from TD-1001 and Needs from TD-1002', () => {
    /** DEMO-3 provides and DEMO-4 needs DEMO-100. Epics give each deliverable its lead hub: Pod Alpha (London) and Pod Beta (Pune). */
    function run(patch: Parameters<typeof edit>[1] = {}, runAt = RUN_AT) {
      const needer = edit(fixtureIssue('DEMO-4'), { status: 'Design & Specifications', fields: { resolutiondate: null } });
      const dependency = edit(fixtureIssue('DEMO-100'), patch);
      return normaliseJira(inputFor([...TD, needer, 'DEMO-10', 'DEMO-12', dependency], { runAt }));
    }

    it('N70 links the two deliverables and their lead hubs, origin reported, status at-risk when Committed is after Need By', () => {
      const out = run();
      expectRow(
        rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'),
        {
          title: 'Adapter delivers feed schema to the export service',
          fromDeliverableId: 'jira-20003',
          toDeliverableId: 'jira-20004',
          fromHubId: 'hub-london',
          toHubId: 'hub-pune',
          needBy: '2026-12-01',
          committed: '2026-12-15',
          status: 'at-risk',
          critical: true,
          origin: 'reported',
          jiraId: 20100,
        },
        'dependency DEMO-100',
      );
      expect(errorTriples(out)).toEqual([]);
      expect(findingPairs(out)).toEqual([]);
    });

    it('N70 the hubs are the lead hubs, also when a deliverable has Epics in two hubs', () => {
      const needer = edit(fixtureIssue('DEMO-4'), { status: 'Design & Specifications', fields: { resolutiondate: null } });
      // TD-1001: DEMO-10 (Alpha, London) leads, DEMO-14 (Beta, Pune) follows.
      const second = edit(fixtureIssue('DEMO-12'), { key: 'DEMO-14', id: '20014', fields: { deliverableId: 'TD-1001' } });
      const out = normaliseJira(inputFor([...TD, needer, 'DEMO-10', 'DEMO-12', second, 'DEMO-100']));
      expect(out.rows.deliverableHub.filter((h) => h.deliverableId === 'jira-20003').map((h) => h.hubId)).toEqual(['hub-london', 'hub-pune']);
      expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { fromHubId: 'hub-london', toHubId: 'hub-pune' }, 'dependency DEMO-100');
    });

    it.each([
      ['on the Need By day itself it is not late yet', {}, '2026-12-01T23:59:00.000Z', 'at-risk'],
      ['Committed on the Need By day is on-track', { fields: { committed: '2026-12-01' } }, RUN_AT, 'on-track'],
      ['Blocked is blocked', { status: 'Blocked' }, RUN_AT, 'blocked'],
      ['Delivered is delivered', { status: 'Delivered' }, RUN_AT, 'delivered'],
      ['Delivered stays delivered after Need By', { status: 'Delivered' }, '2026-12-05T09:00:00.000Z', 'delivered'],
      ['the run date past Need By is late', {}, '2026-12-05T09:00:00.000Z', 'late'],
      ['the run date past Need By is late even when Committed is on time', { fields: { committed: '2026-11-28' } }, '2026-12-05T09:00:00.000Z', 'late'],
      ['Committed on or before Need By, before the run date passes it, is on-track', { fields: { committed: '2026-11-30' } }, RUN_AT, 'on-track'],
    ] as const)('N70 status from the workflow and the dates: %s', (_name, patch, runAt, expected) => {
      const out = run(patch, runAt);
      expectRow(rowWhere(out.rows.dependency, 'id', 'jira-20100', 'dependency'), { status: expected, deliveredOn: null }, 'dependency DEMO-100');
      expect(errorTriples(out)).toEqual([]);
    });
  });

  it('N71 a Dependency with a Provides link and no Needs link: not written, error missing-link naming Needs', () => {
    const provider = edit(fixtureIssue('DEMO-4'), { status: 'Design & Specifications', fields: { resolutiondate: null } });
    const out = normaliseJira(inputFor([...TD, provider, 'DEMO-101']));
    expect(errorTriples(out)).toEqual(['missing-link|DEMO-101|Needs']);
    const err = oneError(out, 'missing-link', 'DEMO-101', 'Needs');
    expect(err.message).toContain('DEMO-101');
    expect(out.rows.dependency).toEqual([]);
    expect(out.rows.deliverable.map((d) => d.ref).sort()).toEqual(['TD-1001', 'TD-1002']);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N72 Delivers links from an Outcome and two stories: one milestone_outcome row and two milestone_work_item rows, ordered by key', () => {
    // The links are listed story, story, Outcome in the copy: the order of the rows must come from the keys, not the links.
    const milestone = fixtureIssue('DEMO-110');
    milestone.fields.issuelinks = [...milestone.fields.issuelinks].reverse();
    const out = normaliseJira(inputFor([...TD, 'DEMO-10', 'DEMO-20', 'DEMO-22', 'DEMO-40', milestone, 'DEMO-111']));
    expectRow(rowWhere(out.rows.milestone, 'id', 'jira-20110', 'milestone'), { deliverableId: 'jira-20003', title: 'Export in production', date: '2026-12-31', regulatory: false, status: 'planned', jiraId: 20110 }, 'milestone DEMO-110');
    expectRow(rowWhere(out.rows.milestone, 'id', 'jira-20111', 'milestone'), { date: '2027-03-31', regulatory: true, status: 'planned' }, 'milestone DEMO-111');
    expect(out.rows.milestoneOutcome).toEqual([{ milestoneId: 'jira-20110', position: 0, outcomeId: 'jira-20040' }]);
    expect(out.rows.milestoneWorkItem).toEqual([
      { milestoneId: 'jira-20110', position: 0, workItemKey: 'DEMO-20' },
      { milestoneId: 'jira-20110', position: 1, workItemKey: 'DEMO-22' },
    ]);
    expect(errorTriples(out)).toEqual([]);
    expect(findingPairs(out)).toEqual([]);
  });

  it('N73 an Outcome with no Weight: weight null (never 0) and error missing-required', () => {
    const out = normaliseJira(inputFor([...TD, 'DEMO-42']));
    expectRow(
      rowWhere(out.rows.outcome, 'id', 'jira-20042', 'outcome'),
      { ref: 'DEMO-42', deliverableId: 'jira-20003', title: 'Export cost within budget', weight: null, reportedStatus: 'on-track', acceptanceOwnerId: 'person-ada', jiraId: 20042 },
      'outcome DEMO-42',
    );
    expect(errorTriples(out)).toEqual(['missing-required|DEMO-42|weight']);
    const err = oneError(out, 'missing-required', 'DEMO-42', 'weight');
    expect(err.value).toBeNull();
    expect(err.message).toContain('DEMO-42');
    expect(findingPairs(out)).toEqual([]);
  });
});
