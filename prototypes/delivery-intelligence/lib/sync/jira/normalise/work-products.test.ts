import { expect, it } from 'vitest';
import { normaliseJira } from '../normalise';
import { edit, inputFor, productIssue, option, ACCT } from './test-input';

it('maps the three site statuses by type and parent, outside delivery work and evidence', () => {
  const issues = [
    productIssue('Problem statement', 'To do', 'DEMO-502'),
    productIssue('Test results'),
    productIssue('Validation report', 'Drafted', 'DEMO-503'),
  ];
  const { rows, errors } = normaliseJira(inputFor(['DEMO-1', 'DEMO-2', 'DEMO-3', ...issues]));
  expect(errors).toEqual([]);
  expect(rows.pdlcWorkProduct).toHaveLength(14);
  expect(rows.pdlcWorkProduct.filter((p) => p.issueKey).map((p) => [p.id, p.state])).toEqual([
    ['problem-statement', 'missing'],
    ['test-results', 'complete'],
    ['validation-report', 'drafted'],
  ]);
  expect(rows.pdlcWorkProduct.find((p) => p.id === 'test-results')).toMatchObject({
    runId: 'jira-20003',
    position: 1,
    ownerId: 'person-ada',
    documentLink: 'https://docs.example.com/DEMO-501',
  });
  expect(rows.pdlcWorkProduct.find((p) => p.id === 'control-mapping')?.state).toBe('missing');
  expect(rows.workItem.some((w) => w.key === 'DEMO-501')).toBe(false);
  expect(rows.evidence).toHaveLength(0);
});

it('withholds completion on ambiguous products, invalid links, unrecognised types, unmapped statuses or absent owners', () => {
  const products = [
    productIssue(),
    productIssue('Test results', 'Drafted', 'DEMO-502'),
    edit(productIssue('Solution design', 'Complete', 'DEMO-503'), { fields: { documentLink: 'javascript:alert(1)' } }),
    edit(productIssue('Launch note', 'Complete', 'DEMO-504'), { assignee: ACCT.codeAssist }),
    edit(productIssue('Release checklist', 'Complete', 'DEMO-505'), { fields: { documentLink: null } }),
    edit(productIssue('Control mapping', 'Complete', 'DEMO-506'), { fields: { workProductType: option('Unknown') } }),
    productIssue('Test approach', 'Parked', 'DEMO-507'),
  ];
  const out = normaliseJira(inputFor(['DEMO-1', 'DEMO-2', 'DEMO-3', ...products]));
  expect(out.rows.pdlcWorkProduct.every((p) => p.state === 'missing')).toBe(true);
  expect(out.errors.map((e) => e.code)).toEqual([
    'duplicate-ref',
    'duplicate-ref',
    'invalid-pattern',
    'missing-required',
    'missing-required',
    'unknown-option',
  ]);
  expect(out.findings.some((f) => f.code === 'DQ3')).toBe(true);
  expect(JSON.stringify(out)).not.toContain('javascript:');
  expect(normaliseJira(inputFor(['DEMO-1', 'DEMO-2', 'DEMO-3', ...products.reverse()]))).toEqual(out);
});
