/** The class rule that belongs to a project and not to its configuration: Incompatible (packet 08, section 6, rule 1). */
import type { ClassReason, ProjectStyle } from './types';

/** Null means not read, and nothing is judged on it. */
export interface ProjectFacts {
  style: ProjectStyle;
  archived: boolean | null;
  issueCount: number | null;
  epicLevelCount: number | null;
  lastIssueUpdate: string | null;
}

export const STALE_AFTER_DAYS = 365;
const utcDay = (iso: string) => Math.floor(Date.parse(iso) / 86_400_000);

/** Every reason the project is Incompatible on the scan's date. Empty when it is not. The first is the one to show. */
export function incompatibleReasons(p: ProjectFacts, scanAt: string): ClassReason[] {
  if (p.style === 'team') return ['team-managed'];
  if (p.archived) return ['archived'];
  if (p.issueCount === 0) return ['no-issues'];
  const reasons: ClassReason[] = [];
  if (p.lastIssueUpdate !== null && utcDay(scanAt) - utcDay(p.lastIssueUpdate) > STALE_AFTER_DAYS) reasons.push('stale');
  // Issues, but none an Epic could be. An unread issue count does not matter: some were read when there is an Epic-level count.
  if (p.epicLevelCount === 0 && p.issueCount !== null) reasons.push('no-epic-level-issues');
  return reasons;
}
