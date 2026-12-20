'use client';

/**
 * Where the components get the switches (work packet 32, section 6, point 9).
 * `SectionsProvider` defaults to the build's profile; tests override it, so no
 * build is needed for each entry. A component rendered with no provider uses the
 * build's profile too.
 *
 * Hiding is not access control: hidden code and data still ship in the files.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { SwitchTable } from '@/lib/config/section-switches';
import type { SectionId } from '@/lib/config/sections';
import type { Viewer } from './evaluate';
import { buildSectionsConfig } from './build';
import type { SectionsConfig } from './scope';

const SectionsContext = createContext<SectionsConfig | null>(null);

export function SectionsProvider({ switches, viewer, children }: { switches?: SwitchTable; viewer?: Viewer; children: ReactNode }) {
  const base = buildSectionsConfig();
  const value = useMemo<SectionsConfig>(() => ({ switches: switches ?? base.switches, viewer: viewer ?? base.viewer }), [switches, viewer, base]);
  return <SectionsContext.Provider value={value}>{children}</SectionsContext.Provider>;
}

export function useSectionsConfig(): SectionsConfig {
  return useContext(SectionsContext) ?? buildSectionsConfig();
}

/** The nearest section a component sits in: its screen or part. Hooks narrow to it when no id is given. */
export interface SectionScope {
  id: SectionId;
  /** Set on pages about one deliverable: the section is judged by that deliverable's portfolio. */
  deliverableId?: string;
}

const SectionScopeContext = createContext<SectionScope | null>(null);

export function SectionScopeProvider({ scope, children }: { scope: SectionScope; children: ReactNode }) {
  return <SectionScopeContext.Provider value={scope}>{children}</SectionScopeContext.Provider>;
}

export const useSectionScope = (): SectionScope | null => useContext(SectionScopeContext);
