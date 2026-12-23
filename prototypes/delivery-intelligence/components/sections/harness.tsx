/**
 * Test harness for the section switches in the app (work packet 32, cases U01 to U15).
 * Renders a screen in a store whose switches are the table given, so no build is needed for each entry.
 */
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageMetaProvider } from '@/components/shell/page-meta';
import { SECTIONS, type SectionId } from '@/lib/config/sections';
import { SWITCHABLE_IDS } from '@/lib/config/section-switches';
import type { SwitchTable } from '@/lib/config/section-switches';
import type { Viewer } from '@/lib/sections/evaluate';
import { SectionsProvider } from '@/lib/sections/context';
import { createDemoActions, type DemoActions } from '@/lib/store/actions';
import { DemoStoreProvider } from '@/lib/store/provider';
import { createDemoStore } from '@/lib/store/store';
import type { DemoStoreApi } from '@/lib/store/store';

export { SECTIONS, type SectionId };

export const ORDINARY: Viewer = { previews: false };
export const PREVIEWER: Viewer = { previews: true };

/** Every switchable entry on, everywhere: the sample build. */
export const ALL_ON: SwitchTable = Object.fromEntries(SWITCHABLE_IDS.map((id) => [id, { state: 'on', except: [] }]));

export function without(id: SectionId, base: SwitchTable = ALL_ON): SwitchTable {
  return { ...base, [id]: { state: 'off' } };
}
export function exceptPortfolios(id: SectionId, portfolios: string[], base: SwitchTable = ALL_ON): SwitchTable {
  return { ...base, [id]: { state: 'on', except: portfolios } };
}

export interface Mounted {
  store: DemoStoreApi;
  actions: DemoActions;
}

export function mountStore(switches: SwitchTable, viewer: Viewer = ORDINARY, scope = 'all'): Mounted {
  const store = createDemoStore(undefined, undefined, { switches, viewer });
  const actions = createDemoActions(store);
  if (scope !== store.getState().scopeId) {
    const r = actions.setScope(scope);
    if (!r.ok) throw new Error(`scope ${scope}: ${r.reason}`);
  }
  return { store, actions };
}

/** The page as a document. */
export function renderPage(element: ReactNode, m: Mounted, switches: SwitchTable, viewer: Viewer = ORDINARY): Document {
  const html = renderToStaticMarkup(
    <SectionsProvider switches={switches} viewer={viewer}>
      <DemoStoreProvider store={m.store}>
        <PageMetaProvider>{element}</PageMetaProvider>
      </DemoStoreProvider>
    </SectionsProvider>,
  );
  return new DOMParser().parseFromString(html, 'text/html');
}

export const hasId = (doc: Document, id: string) => doc.querySelector(`[data-testid="${id}"]`) !== null;
export const hrefsOf = (doc: Document): string[] => [...doc.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') ?? '');
