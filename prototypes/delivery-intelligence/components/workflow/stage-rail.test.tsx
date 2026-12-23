// @vitest-environment jsdom
/** A stage the work moved on from looks approved only while every one of its reviews is approved. */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { PDLC_STAGES } from '@/lib/config/pdlc';
import { terms } from '@/lib/config/terminology';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { computeAll } from '@/lib/engine';
import { CLOCK } from '@/lib/engine/test-fixtures';
import { CATALOGUE_LIST } from '@/lib/slides/catalogue';
import { buildSlides } from '@/lib/slides/compose/packs';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import type { ReviewState } from '@/lib/types';
import { WorkflowScreen } from './WorkflowScreen';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

const TD = 'td-1001';

function show(state: ReviewState | null) {
  const data = createSyntheticPortfolio();
  const run = data.pdlcRuns.find((r) => r.deliverableId === TD)!;
  const past = PDLC_STAGES.find((s) => run.stages[s.id].status === 'approved' && run.stages[s.id].reviews.length > 1)!;
  if (state) run.stages[past.id].reviews.at(-1)!.state = state;
  const store = createDemoStore({ sourceId: 'db', label: 'Jira sample', data, loadable: [] });
  const html = renderToStaticMarkup(
    <DemoStoreProvider store={store}>
      <PageMetaProvider>
        <WorkflowScreen id={TD} />
      </PageMetaProvider>
    </DemoStoreProvider>,
  );
  const rail = new DOMParser().parseFromString(html, 'text/html').querySelector(`[data-testid="rail-${past.id}"]`)!;
  const ctx = { data, result: computeAll(data, CLOCK), clock: CLOCK };
  const slides = buildSlides({ kind: 'deliverable', deliverableId: TD }, CATALOGUE_LIST.filter((e) => e.scopes.includes('deliverable')).map((e) => e.kind), ctx);
  return { rail, slides: JSON.stringify(slides), total: run.stages[past.id].reviews.length };
}

it('an approved past stage keeps its tick and count', () => {
  const { rail, slides, total } = show(null);
  expect(rail.outerHTML).toContain('bg-status-green-soft');
  expect(rail.textContent).toContain(`${total} of ${total}`);
  for (const words of Object.values(terms.pdlcStagePassed)) expect(slides).not.toContain(words);
});

it.each<[ReviewState, keyof typeof terms.pdlcStagePassed]>([
  ['returned', 'refused'],
  ['pending', 'unapproved'],
  ['not-requested', 'unapproved'],
])('a past stage with a review that is %s is not shown as approved, on screen or on a slide', (state, passed) => {
  const { rail, slides, total } = show(state);
  expect(rail.outerHTML).not.toContain('bg-status-green-soft');
  expect(rail.textContent).toContain(`${terms.pdlcStagePassed[passed]} · ${total - 1} of ${total}`);
  expect(rail.textContent).not.toContain('Gate:');
  expect(slides.split(terms.pdlcStagePassed[passed]).length - 1).toBeGreaterThanOrEqual(2);
});
