// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApprovalsScreen } from '@/components/agents/ApprovalsScreen';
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

function mount(held: boolean, screen_ = <WorkflowScreen id="td-2001" />) {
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
        {screen_}
      </PageMetaProvider>
    </DemoStoreProvider>,
  );
  return roleId;
}
const row = (held: boolean) => within(screen.getByTestId(`review-${mount(held)}`));

it('offers its seat holder a review that is not held', () => {
  expect(row(false).queryAllByRole('button').length).toBeGreaterThan(0);
});

it('offers nobody a held review, and says who can release it', () => {
  const held = row(true);
  expect(held.queryAllByRole('button')).toHaveLength(0);
  expect(held.getByText(HELD_REVIEW_REASON)).toBeTruthy();
  expect(held.getByTestId('held-slot')).toBeTruthy();
});

it('is not put on the Approvals screen as something to confirm, only as blocked, with the reason', () => {
  const text = (held: boolean) => {
    mount(held, <ApprovalsScreen />);
    const own = screen.getAllByTestId('approvals-review-row').find((x) => x.dataset.deliverableId === 'td-2001')!.textContent!;
    cleanup();
    return own;
  };
  expect(text(false)).toMatch(/Confirm as/);
  expect(text(true)).toMatch(/review is blocked/);
  expect(text(true)).toContain(HELD_REVIEW_REASON);
  expect(text(true)).not.toMatch(/Confirm as|Approve the gate as/);
});
