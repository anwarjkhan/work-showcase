/** Test-only copy of a complete book, with all 21 nullable import fields absent. */
import { baseline, deliverable, dependency, evidence, milestone, raid } from './test-fixtures';

export function sparseBook() {
  const data = baseline();
  data.meta.sourceKind = 'jira';
  const plan = {
    investmentRequestId: null,
    ownerId: null,
    plannedStart: null,
    plannedEnd: null,
    reportedAt: null,
    reportedRag: null,
  };
  Object.assign(data.investmentRequests[0]!, { ownerId: null, theme: null });
  Object.assign(data.pmNodes[0]!, plan);
  Object.assign(data.deliverables[0]!, plan, { podId: null, riskTier: null, template: null });
  for (const o of data.outcomes) {
    o.dueDate = null;
    o.acceptanceOwnerId = null;
  }
  data.raid = [raid('r-1', 'td-1', { severity: null, ownerId: null })];
  data.dependencies = [dependency('dep-1', 'td-2', 'td-1', { needBy: null, critical: false })];
  return data;
}

/**
 * The sparse book, with the seven values the Jira sync can also leave empty: outcome
 * weight and status, both hubs of a dependency, a person's hub, evidence time and
 * milestone date.
 */
export function emptyValuesBook() {
  const data = sparseBook();
  // With a tier and a schedule, so that readiness and the plan have something to show.
  Object.assign(data.deliverables[0]!, { riskTier: 'T1', plannedStart: '2027-01-04', plannedEnd: '2027-06-30' });
  data.deliverables.push(deliverable({ id: 'td-2' }));
  data.outcomes[0]!.weight = null;
  data.outcomes[1]!.reportedStatus = null;
  for (const p of data.people.slice(0, 2)) p.hubId = null;
  for (const e of data.evidence) e.observedAt = null;
  data.evidence.push(evidence('ev-fail', 'td-1', 'test-result', { result: 'fail', observedAt: null }));
  data.dependencies = [
    dependency('dep-1', 'td-2', 'td-1', { fromHubId: null, toHubId: null, status: 'late', needBy: '2027-03-01' }),
    dependency('dep-2', 'td-2', 'td-1', { fromHubId: null, status: 'on-track' }),
  ];
  data.milestones = [
    milestone('ms-plan', 'td-1', { date: null, regulatory: true }),
    milestone('ms-miss', 'td-1', { date: null, regulatory: true, status: 'missed' }),
    milestone('ms-met', 'td-1', { date: null, status: 'met' }),
    milestone('ms-dated', 'td-1', { date: '2027-03-20' }),
  ];
  return data;
}
