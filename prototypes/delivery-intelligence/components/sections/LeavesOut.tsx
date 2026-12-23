'use client';

import { Info } from 'lucide-react';
import { useBookLeftOut } from '@/lib/sections/hooks';

/** The note "Leaves out: …": a list or a total never gets smaller in silence. */
export function LeavesOut({ names }: { names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <p className="m-0 flex items-start gap-1.5 text-fg-muted" data-testid="scope-banner-left-out">
      <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      Leaves out: {names.join(', ')}
    </p>
  );
}

/**
 * The same note for a screen that reads the whole book whatever the scope, and so has no scope banner
 * (Agents, Pilot evidence, Slides, About, Template blueprint). Shows nothing when nothing is left out.
 */
export function BookLeavesOut() {
  const names = useBookLeftOut();
  if (names.length === 0) return null;
  return (
    <div data-testid="book-left-out" className="rounded-md border border-line bg-surface-2 px-3 py-2 text-[12.5px]">
      <LeavesOut names={names} />
    </div>
  );
}
