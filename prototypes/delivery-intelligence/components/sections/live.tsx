/** Mounts a screen for a test that clicks (the static version is `renderPage` in `harness.tsx`). */
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { PageMetaProvider } from '@/components/shell/page-meta';
import type { SwitchTable } from '@/lib/config/section-switches';
import { SectionsProvider } from '@/lib/sections/context';
import type { Viewer } from '@/lib/sections/evaluate';
import { DemoStoreProvider } from '@/lib/store/provider';
import type { DemoStoreApi } from '@/lib/store/store';
import { ORDINARY, type Mounted } from './harness';

export function live(element: ReactNode, m: Mounted, switches: SwitchTable, viewer: Viewer = ORDINARY) {
  return render(
    <SectionsProvider switches={switches} viewer={viewer}>
      <DemoStoreProvider store={m.store}>
        <PageMetaProvider>{element}</PageMetaProvider>
      </DemoStoreProvider>
    </SectionsProvider>,
  );
}

/** Puts other switches on a store that already holds runs and proposals (a build made later, over the same session). */
export function switchTo(store: DemoStoreApi, switches: SwitchTable, viewer: Viewer = ORDINARY): void {
  (store as unknown as { sections: unknown }).sections = { switches, viewer };
}
