import { expect, it } from 'vitest';
import { normaliseJira } from '../normalise';
import { edit, fixtureIssue, inputFor } from './test-input';

it('reports an orphan Work Product without turning it into delivery work', () => {
  const product = edit(fixtureIssue('DEMO-20'), { key: 'DEMO-222', id: '222' });
  product.fields.issuetype.name = 'Work Product';
  const out = normaliseJira(inputFor([product], { sprints: [] }));
  expect(out.errors).toMatchObject([{code: 'unresolved-deliverable'}]);
  expect(out.findings).toEqual([]);
  expect(Object.values(out.rows).flat()).toHaveLength(0);
});

it('keeps the rest of the book when a timestamp is invalid', () => {
  const bad = fixtureIssue('DEMO-20');
  bad.fields.updated = '2026-02-30T10:00:00Z';
  const good = fixtureIssue('DEMO-22');
  good.fields.resolutiondate = 'not a timestamp';
  const out = normaliseJira(inputFor(['DEMO-10', bad, good]));
  expect(out.rows.workItem.map((w) => w.key)).toEqual(['DEMO-10', 'DEMO-22']);
  expect(out.rows.workItem[1]?.resolved).toBeNull();
  expect(out.errors.map((e) => [e.code, e.field])).toEqual([
    ['invalid-date', 'updated'],
    ['invalid-date', 'resolutiondate'],
  ]);
});
