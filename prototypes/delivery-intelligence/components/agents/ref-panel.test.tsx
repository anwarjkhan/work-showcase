// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { sparseBook } from '@/lib/engine/sparse-fixture';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import { PanelBody } from './RefPanel';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

it.each<[string | null, boolean]>([
  [null, false],
  ['2027-03-05T10:00:00.000Z', true],
])('shows cited passing evidence observed at %s as green: %s', (observedAt, green) => {
  const data = sparseBook();
  const cited = data.evidence.find((e) => e.result === 'pass')!;
  cited.observedAt = observedAt;
  const store = createDemoStore({ sourceId: 'db', label: 'Jira sample', data, loadable: [] });
  const html = renderToStaticMarkup(
    <DemoStoreProvider store={store}>
      <PanelBody req={{ title: 'Cited', refs: [{ kind: 'evidence', id: cited.id }] }} />
    </DemoStoreProvider>,
  );
  expect(html).toContain('Pass');
  expect(html.includes('status-green')).toBe(green);
});

it('shows a cited dependency with no need-by date as "Timing unknown", not On track', () => {
  const store = createDemoStore({ sourceId: 'db', label: 'Jira sample', data: sparseBook(), loadable: [] });
  const html = renderToStaticMarkup(
    <DemoStoreProvider store={store}>
      <PanelBody req={{ title: 'Cited', refs: [{ kind: 'dependency', id: 'dep-1' }] }} />
    </DemoStoreProvider>,
  );
  const text = new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
  expect(text).toContain('Timing unknown');
  expect(text).not.toContain('On track');
});
