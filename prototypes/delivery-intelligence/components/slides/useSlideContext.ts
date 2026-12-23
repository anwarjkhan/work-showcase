'use client';
/**
 * The slide layer's input, taken live from the store so slides follow approvals, drafts and Reset demo.
 * Portfolio-level figures (headline, disagreements, findings) follow the portfolio switcher's scope;
 * the data stays whole so a deliverable or programme slide resolves whatever the scope.
 *
 * The context carries the section gate: every slide is judged by its subject, and a portfolio slide is built
 * from the book narrowed to what its own entry includes (work packet 32, section 7).
 */
import { useMemo } from 'react';
import { useSectionsConfig } from '@/lib/sections/context';
import { makeSlideGate } from '@/lib/sections/slides';
import { useClock, usePortfolioData, useScope, useScopedSnapshot, useStatusDrafts } from '@/lib/store';
import type { SlideContext } from '@/lib/slides';

export function useSlideContext(): SlideContext {
  const data = usePortfolioData();
  // The switcher's scope only: what each slide leaves out is decided slide by slide by the gate.
  const result = useScopedSnapshot(null).results;
  const scopeId = useScope(null).id;
  const drafts = useStatusDrafts();
  const clock = useClock();
  const config = useSectionsConfig();
  return useMemo(() => ({ data, result, drafts, clock, gate: makeSlideGate(config, scopeId, clock) }), [data, result, drafts, clock, config, scopeId]);
}
