// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { baseline, change, deliverable, dependency } from '@/lib/engine/test-fixtures';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import { PlanScreen } from './PlanScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

it('counts a late dependency with no need-by date in the Late dependencies tile', () => {
  const data = change(baseline(), (d) => {
    d.deliverables.push(deliverable({ id: 'td-2', ref: 'TD-2' }));
    d.dependencies.push(dependency('dep-1', 'td-2', 'td-1', { status: 'blocked', needBy: null }));
  });
  const store = createDemoStore({ sourceId: 'db', label: 'Jira sample', data, loadable: [] });
  const html = renderToStaticMarkup(
    <DemoStoreProvider store={store}>
      <PageMetaProvider>
        <PlanScreen />
      </PageMetaProvider>
    </DemoStoreProvider>,
  );
  const tiles = new DOMParser().parseFromString(html, 'text/html').querySelector('[data-testid="plan-summary"]')?.textContent ?? '';
  expect(tiles).toContain('Late dependencies1');
  expect(tiles).toContain('1 with no need-by date');
});
