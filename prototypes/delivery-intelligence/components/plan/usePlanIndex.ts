'use client';

import { useMemo } from 'react';
import { computeHierarchyRollups, computePlanExtras } from '@/lib/engine';
import { deliverableIncluded } from '@/lib/sections/scope';
import { useBookSection } from '@/lib/sections/hooks';
import { useClock, useEngineResult, usePortfolioData } from '@/lib/store';
import type { Dependency } from '@/lib/types';
import { buildPlanIndex } from './layout';

/**
 * Engine plan data for the screen, derived once per store revision: the data,
 * result and clock objects only change identity when the store changes, so the
 * memo keys are effectively the revision.
 *
 * Everything here is computed on the whole book: a late input from another portfolio still counts, and no
 * switch changes a forecast. `dependencyShown` is for display only: the connectors, the late tile, the
 * knock-on block and the dependency rows ask it. A dependency is shown when its receiver's portfolio is
 * included, whatever the scope in the switcher. `planShown` says whether a deliverable's own plan (row, drawer)
 * may be opened: a drawer never opens the plan of a portfolio that hides it.
 */
export function usePlanIndex() {
  const data = usePortfolioData();
  const depsView = useBookSection('plan.dependencies');
  const timelineView = useBookSection('plan.timeline');
  const result = useEngineResult();
  const clock = useClock();
  return useMemo(() => {
    const { forecasts, knockOn } = computePlanExtras(data, clock);
    const index = buildPlanIndex({ data, result, forecasts, knockOn, clock });
    const rollups = computeHierarchyRollups(data, result);
    /** Are the dependencies this deliverable receives shown? */
    const inputsShown = (deliverableId: string) => deliverableIncluded(data, depsView, deliverableId);
    const dependencyShown = (d: Dependency) => inputsShown(d.toDeliverableId);
    /** May this deliverable's plan (its row and its drawer) be shown? Judged by its own portfolio. */
    const planShown = (deliverableId: string) => deliverableIncluded(data, timelineView, deliverableId);
    return { data, result, clock, index, rollups, knockOn, inputsShown, dependencyShown, planShown };
  }, [data, result, clock, depsView, timelineView]);
}

export type PlanState = ReturnType<typeof usePlanIndex>;
