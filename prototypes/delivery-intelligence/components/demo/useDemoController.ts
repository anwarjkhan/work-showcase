'use client';

import { useCallback, useMemo } from 'react';
import { DEMO_STEPS, demoHref } from '@/lib/config/demo-script';
import { useSectionNav } from '@/components/sections/SectionLink';
import { demoStore, useDemoState } from './demo-state';
import { positionOf, useDemoSteps } from './useDemoSteps';

/** State plus the actions the control and overlay share. Navigation uses the Next router. */
export function useDemoController() {
  const nav = useSectionNav();
  const state = useDemoState();
  const { steps, offered, partShown } = useDemoSteps();
  const position = positionOf(steps, state.step);

  const goto = useCallback(
    (index: number) => {
      // `index` is a stored step number (an index into the script); only a step that is shown can be opened.
      const i = steps.includes(index) ? index : (steps[positionOf(steps, index)] ?? 0);
      demoStore.goto(i);
      const step = DEMO_STEPS[i];
      if (step) nav.push(demoHref(step.route));
    },
    [nav, steps],
  );

  const start = useCallback(() => {
    const first = steps[0] ?? 0;
    demoStore.start();
    demoStore.goto(first);
    nav.push(demoHref(DEMO_STEPS[first]?.route ?? '/'));
  }, [nav, steps]);

  return useMemo(
    () => ({
      state,
      steps,
      offered,
      partShown,
      position,
      count: steps.length,
      start,
      goto,
      next: () => goto(steps[positionOf(steps, demoStore.get().step) + 1] ?? demoStore.get().step),
      prev: () => goto(steps[positionOf(steps, demoStore.get().step) - 1] ?? demoStore.get().step),
      exit: () => demoStore.exit(),
      setCollapsed: (c: boolean) => demoStore.setCollapsed(c),
    }),
    [state, steps, offered, partShown, position, start, goto],
  );
}
