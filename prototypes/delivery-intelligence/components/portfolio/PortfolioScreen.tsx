'use client';

import { MotionConfig } from 'motion/react';
import { SectionGate, SectionPart } from '@/components/sections/SectionGate';
import { SectionLink } from '@/components/sections/SectionLink';
import { ScopeBanner } from '@/components/shell/ScopeBanner';
import { hrefs } from '@/lib/config/routes';
import { useWaitingDecisions } from '@/lib/sections/hooks';
import { useScopedSnapshot } from '@/lib/store';
import { PortfolioComparison } from './PortfolioComparison';
import { PortfolioView, portfolioViewOf } from './PortfolioView';

/**
 * Route `/`. Reads the live store, so approvals and "Reset demo" update every figure.
 * Figures follow the scope chosen in the portfolio switcher, recomputed from the records in it.
 */
export function PortfolioScreen() {
  return (
    <SectionGate id="portfolio">
      <PortfolioBody />
    </SectionGate>
  );
}

function PortfolioBody() {
  // Home is always on: its headline is the whole scope. Each part below narrows to what it includes.
  const snap = useScopedSnapshot();
  const waiting = useWaitingDecisions();
  const view = portfolioViewOf(snap);
  return (
    <MotionConfig reducedMotion="user">
      <div className="flex flex-col gap-6">
        <ScopeBanner />
        {waiting.hiddenCount > 0 ? (
          <SectionLink href={hrefs.screen('approvals')} plain="hide" data-testid="decisions-waiting" className="inline-flex w-fit items-center rounded-md border border-status-amber-line bg-status-amber-soft px-3 py-1.5 text-[13px] font-medium text-status-amber-fg hover:underline">
            {waiting.hiddenCount} {waiting.hiddenCount === 1 ? 'decision' : 'decisions'} waiting
          </SectionLink>
        ) : null}
        <PortfolioView view={view} />
        <SectionPart id="portfolio.comparison">
          <PortfolioComparison />
        </SectionPart>
      </div>
    </MotionConfig>
  );
}
