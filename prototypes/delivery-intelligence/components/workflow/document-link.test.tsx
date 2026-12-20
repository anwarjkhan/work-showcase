// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { sparseBook } from '@/lib/engine/sparse-fixture';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import { documentUrl } from '@/lib/work-product';
import { WorkflowScreen } from './WorkflowScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

function render(documentLink: string | null) {
  const data = sparseBook();
  const td = data.deliverables[0]!;
  const product = data.pdlcRuns[0]!.stages[td.pdlcStage].workProducts[0]!;
  Object.assign(product, { state: 'complete', jira: { key: 'DEMO-501', ownerId: 'p-owner', documentLink } });
  const store = createDemoStore({ sourceId: 'db', label: 'Jira sample', data, loadable: [] });
  const html = renderToStaticMarkup(
    <DemoStoreProvider store={store}>
      <PageMetaProvider>
        <WorkflowScreen id="td-1" />
      </PageMetaProvider>
    </DemoStoreProvider>,
  );
  return new DOMParser().parseFromString(html, 'text/html').body;
}

describe('documentUrl', () => {
  it('keeps a plain http or https link', () => {
    expect(documentUrl('https://docs.example.com/a?b=1')).toBe('https://docs.example.com/a?b=1');
    expect(documentUrl('http://docs.example.com/a')).toBe('http://docs.example.com/a');
  });
  it.each(['javascript:alert(1)', 'ftp://docs.example.com/a', 'docs.example.com/a', 'https://user@docs.example.com/a', 'https://user:secret@docs.example.com/a', 'https://:secret@docs.example.com/a', 'https://', '', null])(
    'refuses %s',
    (value) => {
      expect(documentUrl(value)).toBeNull();
    },
  );
});

describe('the workflow screen shows only safe document links', () => {
  it('links an ordinary https document', () => {
    const body = render('https://docs.example.com/DEMO-501');
    expect(body.querySelector('a[href="https://docs.example.com/DEMO-501"]')).toBeTruthy();
  });

  it.each(['https://user:secret@docs.example.com/DEMO-501', 'javascript:alert(1)'])('shows no link for %s and says so', (link) => {
    const body = render(link);
    expect(body.querySelector('a[href*="secret"], a[href^="javascript"]')).toBeNull();
    expect(body.textContent).not.toContain('secret');
    expect(body.textContent).toContain('Document link not recorded');
  });
});
