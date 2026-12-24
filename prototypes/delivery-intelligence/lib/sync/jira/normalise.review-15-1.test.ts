/**
 * Cases N88 and N89 (delivery/phase-2/normaliser-cases.md, section I), added at the 15.1 review: where the cases were
 * silent, the sync's behaviour stands, and the acceptance check follows it (its side is in lib/acceptance).
 */
import { expect, it } from 'vitest';
import { assigneeCaseIssues } from '@/lib/acceptance/test-book';
import { normaliseJira } from './normalise';
import { inputFor } from './normalise/test-input';

const rowOf = (key: string) => {
  const out = normaliseJira(inputFor(['DEMO-2', 'DEMO-11', 'DEMO-3', ...assigneeCaseIssues()]));
  return { row: out.rows.workItem.find((w) => w.key === key)!, errors: out.errors.filter((e) => e.issueKey === key) };
};

it('N88 an app account with no Assignee Type on an Epic is no agent: human, and no one', () => {
  const { row, errors } = rowOf('DEMO-9888');
  expect([row.assigneeType, row.assigneeId]).toEqual(['human', null]);
  expect(errors.filter((e) => e.field === 'assigneeType' || e.field === 'agentId')).toEqual([]);
});

it('N89 a valid Agent ID nobody registered decides over a registered app assignee: an agent, none, unknown-agent', () => {
  const { row, errors } = rowOf('DEMO-9889');
  expect([row.assigneeType, row.assigneeId]).toEqual(['agent', null]);
  expect(errors.map((e) => [e.code, e.field])).toContainEqual(['unknown-agent', 'agentId']);
});
