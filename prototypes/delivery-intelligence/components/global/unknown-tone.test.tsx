// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { computeAll } from '@/lib/engine';
import { baseline, change, CLOCK, deliverable, dependency } from '@/lib/engine/test-fixtures';
import { DependencyStatusBadge } from './HubPanel';
import { buildGlobalModel } from './model';

const model = (needBy: string | null, status: 'on-track' | 'at-risk' = 'on-track') => {
  const data = change(baseline(), (d) => {
    d.deliverables.push(deliverable({ id: 'td-2', ref: 'TD-2' }));
    d.dependencies.push(dependency('dep-1', 'td-2', 'td-1', { needBy, status, committed: '2027-04-10' }));
  });
  return buildGlobalModel(data, computeAll(data, CLOCK), CLOCK);
};

it('gives an on-track dependency with no need-by date the unknown tone and the words Timing unknown', () => {
  const view = model(null).dependencies[0]!;
  expect(view.tone).toBe('unknown');
  expect(renderToStaticMarkup(<DependencyStatusBadge view={view} />)).toContain('Timing unknown');
});

it('keeps on-track for a dated dependency and at-risk when reported so', () => {
  expect(model('2027-04-15').dependencies[0]!.tone).toBe('on-track');
  expect(model(null, 'at-risk').dependencies[0]!.tone).toBe('at-risk');
});
