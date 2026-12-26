// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { HELD_REVIEW_REASON } from '@/lib/agents/governance';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import { WorkflowScreen } from './WorkflowScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/lifecycle/td-2001/',
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

function mount(held: boolean) {
  const store = createDemoStore();
  const run = store.getState().data.pdlcRuns.find((r) => r.deliverableId === 'td-2001')!;
  const stage = run.stages[run.currentStage];
  const roleId = stage.reviews[0]!.roleId;
  store.updateData((d) => ({
    ...d,
    pdlcRuns: d.pdlcRuns.map((r) =>
      r.id === run.id
        ? { ...r, stages: { ...r.stages, [run.currentStage]: { ...stage, reviews: stage.reviews.map((x) => (x.roleId === roleId ? { ...x, state: 'pending' as const, ...(held ? { held: true as const } : {}) } : x)) } } }
        : r,
    ),
  }));
  store.setState((s) => ({ ...s, actingAsPersonId: s.data.deliverables.find((d) => d.id === 'td-2001')!.coreTeam[roleId]!.personId }));
  render(
    <DemoStoreProvider store={store}>
      <PageMetaProvider>
        <WorkflowScreen id="td-2001" />
      </PageMetaProvider>
    </DemoStoreProvider>,
  );
  return within(screen.getByTestId(`review-${roleId}`));
}

it('offers its seat holder a review that is not held', () => {
  expect(mount(false).queryAllByRole('button').length).toBeGreaterThan(0);
});

it('offers nobody a held review, and says who can release it', () => {
  const row = mount(true);
  expect(row.queryAllByRole('button')).toHaveLength(0);
  expect(row.getByText(HELD_REVIEW_REASON)).toBeTruthy();
  expect(row.getByTestId('held-slot')).toBeTruthy();
});
