'use client';

import { useMemo } from 'react';
import { availableDemoSteps, DEMO_MIN_STEPS } from '@/lib/sections/demo';
import { useSectionsConfig } from '@/lib/sections/context';
import { useSection } from '@/lib/sections/hooks';
import { usePortfolioData, useScope } from '@/lib/store';

/** The demo steps that can be shown now (indexes into `DEMO_STEPS`), and whether the demo is offered at all. */
export function useDemoSteps(): { steps: number[]; partShown: boolean; offered: boolean } {
  const config = useSectionsConfig();
  const data = usePortfolioData();
  const scopeId = useScope(null).id;
  const partShown = useSection('guided-demo').visible;
  const steps = useMemo(() => availableDemoSteps(config, data, scopeId), [config, data, scopeId]);
  return { steps, partShown, offered: partShown && steps.length >= DEMO_MIN_STEPS };
}

/** Position (0-based) of a stored step among the steps shown; a hidden one counts as the next shown. */
export function positionOf(steps: readonly number[], stored: number): number {
  const at = steps.indexOf(stored);
  if (at >= 0) return at;
  const after = steps.findIndex((s) => s > stored);
  return after >= 0 ? after : Math.max(0, steps.length - 1);
}
