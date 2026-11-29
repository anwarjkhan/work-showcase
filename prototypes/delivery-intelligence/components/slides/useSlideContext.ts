'use client';
/**
 * The slide layer's input, taken live from the store so slides follow approvals, drafts and Reset demo.
 * Portfolio-level figures (headline, disagreements, findings) follow the portfolio switcher's scope;
 * the data stays whole so a deliverable or programme slide resolves whatever the scope.
 */
import { useMemo } from 'react';
import { useClock, usePortfolioData, useScopedSnapshot, useStatusDrafts } from '@/lib/store';
import type { SlideContext } from '@/lib/slides';

export function useSlideContext(): SlideContext {
  const data = usePortfolioData();
  const result = useScopedSnapshot().results;
  const drafts = useStatusDrafts();
  const clock = useClock();
  return useMemo(() => ({ data, result, drafts, clock }), [data, result, drafts, clock]);
}
