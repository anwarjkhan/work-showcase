/** Test-only copy of a complete book, with all 21 nullable import fields absent. */
import { baseline, dependency, raid } from './test-fixtures';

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
