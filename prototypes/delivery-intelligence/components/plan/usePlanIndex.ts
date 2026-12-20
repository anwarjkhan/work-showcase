'use client';

import { useMemo } from 'react';
import { computeHierarchyRollups, computePlanExtras } from '@/lib/engine';
import { deliverableIncluded } from '@/lib/sections/scope';
import { useSection } from '@/lib/sections/hooks';
import { useClock, useEngineResult, usePortfolioData } from '@/lib/store';
import { buildPlanIndex } from './layout';

/**
 * Engine plan data for the screen, derived once per store revision: the data,
 * result and clock objects only change identity when the store changes, so the
 * memo keys are effectively the revision.
 *
 * Forecasts and knock-on read the whole book: a late input from another portfolio still counts. What the
 * dependencies part leaves out is taken out of the data before anything is computed, so no connector, tile,
 * knock-on or dependency row can show it. A dependency stays when its receiver is included.
 */
export function usePlanIndex() {
  const book = usePortfolioData();
  const depsView = useSection('plan.dependencies');
  const data = useMemo(() => {
    const kept = book.dependencies.filter((d) => deliverableIncluded(book, depsView, d.toDeliverableId));
    return kept.length === book.dependencies.length ? book : { ...book, dependencies: kept };
  }, [book, depsView]);
  const result = useEngineResult();
  const clock = useClock();
  return useMemo(() => {
    const { forecasts, knockOn } = computePlanExtras(data, clock);
    const index = buildPlanIndex({ data, result, forecasts, knockOn, clock });
    const rollups = computeHierarchyRollups(data, result);
    return { data, result, clock, index, rollups, knockOn };
  }, [data, result, clock]);
}

export type PlanState = ReturnType<typeof usePlanIndex>;
