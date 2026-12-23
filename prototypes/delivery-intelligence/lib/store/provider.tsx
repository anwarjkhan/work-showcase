'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { realClock } from '@/lib/config/clock';
import { useSectionsConfig } from '@/lib/sections/context';
import { createDemoActions, type DemoActions } from './actions';
import { createDemoStore, type DemoStoreApi } from './store';

interface StoreContextValue {
  store: DemoStoreApi;
  actions: DemoActions;
}

/** How often a page left open re-reads the real time. */
export const CLOCK_TICK_MS = 5 * 60_000;

const StoreContext = createContext<StoreContextValue | null>(null);

/**
 * Creates the one store for the session. Mounted once in app/layout.tsx, so
 * every page shares state across client-side navigation. A full page reload
 * returns to the seeded state (nothing is persisted, design section 7).
 */
export function DemoStoreProvider({ children, store: injected }: { children: ReactNode; store?: DemoStoreApi }) {
  const sections = useSectionsConfig();
  const [value] = useState<StoreContextValue>(() => {
    const store = injected ?? createDemoStore(undefined, undefined, sections);
    return { store, actions: createDemoActions(store) };
  });

  // Real clock only. The static HTML is built with the clock at the snapshot's
  // `generatedAt`; after mount the clock moves to the present, then re-checks
  // every 5 minutes and moves only when the minute has changed.
  const { store } = value;
  useEffect(() => {
    if (store.clockMode !== 'real') return;
    const tick = () => {
      const at = new Date(); // wall-clock read, by design: real clock mode only
      const current = store.getState().clock;
      if (at.toISOString().slice(0, 16) !== current.now.slice(0, 16)) store.setClock(realClock(at, current.timeZone));
    };
    tick();
    const id = setInterval(tick, CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, [store]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStoreContext(): StoreContextValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error('Demo store hooks must be used inside <DemoStoreProvider> (mounted in app/layout.tsx).');
  return value;
}
