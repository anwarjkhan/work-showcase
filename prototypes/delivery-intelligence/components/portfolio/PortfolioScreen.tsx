'use client';

import { MotionConfig } from 'motion/react';
import { useMemo } from 'react';
import { ScopeBanner } from '@/components/shell/ScopeBanner';
import { useScopedSnapshot } from '@/lib/store';
import { buildPortfolioView } from './model';
import { PortfolioComparison } from './PortfolioComparison';
import { PortfolioView } from './PortfolioView';

/**
 * Route `/`. Reads the live store, so approvals and "Reset demo" update every figure.
 * Figures follow the scope chosen in the portfolio switcher, recomputed from the records in it.
 */
export function PortfolioScreen() {
  const snap = useScopedSnapshot();
  const view = useMemo(() => buildPortfolioView(snap.data, snap.results), [snap]);
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex flex-col gap-6">
        <ScopeBanner />
        <PortfolioView view={view} />
        <PortfolioComparison />
      </div>
    </MotionConfig>
  );
}
