// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { PRESENTER_PERSON_ID } from '@/lib/config/story';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import { WorkflowScreen } from './WorkflowScreen';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/lifecycle/td-2001/',
  useSearchParams: () => new URLSearchParams(),
}));

const PATH = '/lifecycle/td-2001/';

function mount() {
  const store = createDemoStore();
  render(
    <DemoStoreProvider store={store}>
      <PageMetaProvider>
        <WorkflowScreen id="td-2001" />
      </PageMetaProvider>
    </DemoStoreProvider>,
  );
  return store;
}

const someone = () => createDemoStore().getState().data.people.find((p) => p.id !== PRESENTER_PERSON_ID)!.id;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', PATH);
});

describe('a persona link that comes while the page hydrates (B12)', () => {
  it('still takes effect after the router writes its first URL over it, and a persona chosen by hand then holds', async () => {
    window.history.replaceState(null, '', PATH);
    const pid = someone();
    // The order seen in the browser: the link pushes the hash while React hydrates, before any screen listens;
    // the Next router's HistoryUpdater then writes the URL it started with (no hash) in the hydration commit;
    // only then do the screen's effects run.
    window.history.pushState(null, '', `#act-as=${pid}`);
    window.history.replaceState(null, '', PATH);
    expect(window.location.hash).toBe('');

    const store = mount();
    expect(store.getState().actingAsPersonId).toBe(pid);

    // Chosen by hand afterwards: a router write that leaves the hash alone does not bring the link back.
    act(() => store.setState((s) => ({ ...s, actingAsPersonId: PRESENTER_PERSON_ID })));
    await act(async () => {
      window.history.replaceState(window.history.state, '', window.location.href);
      await Promise.resolve();
    });
    expect(store.getState().actingAsPersonId).toBe(PRESENTER_PERSON_ID);
  });

  it('is used once: a later visit to the same page does not apply it again', () => {
    window.history.replaceState(null, '', PATH);
    const pid = someone();
    window.history.pushState(null, '', `#act-as=${pid}`);
    window.history.replaceState(null, '', PATH);
    expect(mount().getState().actingAsPersonId).toBe(pid);
    cleanup();
    expect(mount().getState().actingAsPersonId).toBe(PRESENTER_PERSON_ID);
  });
});
