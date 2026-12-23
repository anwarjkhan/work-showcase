/**
 * Which section an internal address leads to (work packet 32, section 6, point 4).
 * Pure. Every link, tile, menu item and `router.push` goes through here (by way of
 * `SectionLink` or `useSectionNav`), so a link to a hidden section is never offered.
 */
import { routeForPath, type RouteId } from '@/lib/config/routes';
import type { SectionId } from '@/lib/config/sections';

export interface HrefTarget {
  /** The screen, or the part when the hash opens one. */
  section: SectionId;
  /** The screen the address opens. */
  screen: RouteId | 'approvals';
  /** Set for the two pages about one deliverable: they are judged by that deliverable's portfolio. */
  deliverableId?: string;
}

/** Hashes that open a hideable part of a deliverable page. */
const DELIVERABLE_HASH_PARTS: Readonly<Record<string, SectionId>> = {
  outcomes: 'deliverable.outcomes',
  work: 'deliverable.work',
  evidence: 'deliverable.evidence',
  raid: 'deliverable.raid',
  milestones: 'deliverable.milestones',
  pod: 'deliverable.pod',
  status: 'deliverable.status-report',
  why: 'deliverable.why',
};

/** Addresses that are not the app's screens (a fragment on this page, another site) have no target. */
export function targetOfHref(href: string): HrefTarget | null {
  if (!href || href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//')) return null;
  const hashAt = href.indexOf('#');
  const beforeHash = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const hash = hashAt >= 0 ? href.slice(hashAt + 1) : '';
  const path = beforeHash.split('?')[0] ?? '';
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  if (clean === '/approvals') return { section: 'approvals', screen: 'approvals' };
  const route = routeForPath(clean || '/');
  if (!route) return null;
  if (route.id === 'deliverable' || route.id === 'workflow') {
    const raw = clean.split('/').pop() ?? '';
    let deliverableId: string;
    try {
      deliverableId = decodeURIComponent(raw);
    } catch {
      deliverableId = raw;
    }
    const part = route.id === 'deliverable' ? DELIVERABLE_HASH_PARTS[hash] : undefined;
    return { section: part ?? route.id, screen: route.id, deliverableId };
  }
  if (route.id === 'agents' && hash.startsWith('run-')) return { section: 'agents.run', screen: route.id };
  return { section: route.id, screen: route.id };
}
