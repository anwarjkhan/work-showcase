'use client';

/**
 * Wraps a page body (`SectionGate`) or one part of a page (`SectionPart`) and shows it only when the rule allows
 * (work packet 32, section 6). Inside, `useScope()` and `useScopedSnapshot()` narrow to what the entry includes.
 *
 * A hidden screen shows "Not available for this portfolio" with a link Home. A hidden part renders nothing: no
 * heading, no empty card. Hiding is not access control: hidden code and data still ship in the files.
 */
import type { ReactNode } from 'react';
import type { SectionId } from '@/lib/config/sections';
import { sectionById } from '@/lib/config/sections';
import { SectionScopeProvider } from '@/lib/sections/context';
import { useSection, useSectionFor } from '@/lib/sections/hooks';
import type { SectionView } from '@/lib/sections/evaluate';
import { NotAvailable } from './NotAvailable';

/** The view of an entry: for the current scope, or for one deliverable's own portfolio. */
export function useView(id: SectionId, deliverableId?: string): SectionView {
  const forScope = useSection(id);
  const forDeliverable = useSectionFor(id, deliverableId ?? '');
  return deliverableId === undefined ? forScope : forDeliverable;
}

export function SectionGate({ id, deliverableId, children, what }: { id: SectionId; deliverableId?: string; children: ReactNode; what?: string }) {
  const view = useView(id, deliverableId);
  if (!view.visible) return <NotAvailable what={what ?? sectionById(id).label} />;
  return (
    <SectionScopeProvider scope={{ id, deliverableId }}>
      
      {children}
    </SectionScopeProvider>
  );
}

/** One part of a page. Renders nothing when hidden. */
export function SectionPart({ id, deliverableId, children }: { id: SectionId; deliverableId?: string; children: ReactNode }) {
  const view = useView(id, deliverableId);
  if (!view.visible) return null;
  return <SectionScopeProvider scope={{ id, deliverableId }}>{children}</SectionScopeProvider>;
}

