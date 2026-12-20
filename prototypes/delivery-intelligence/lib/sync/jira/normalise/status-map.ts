import { PDLC_STAGES } from '@/lib/config/pdlc';
import { WORKFLOWS } from '@/lib/jira/template';
import type { JiraStatus } from '../types';
import type { StatusMapEntry } from './types';

const meanings = new Map<string, Record<string, string>>([
  ['pdlc', { ...Object.fromEntries(PDLC_STAGES.map((s) => [s.name, s.id])), Closed: 'closed' }],
  ['risk', { Identified: 'open', Assessed: 'open', Mitigating: 'mitigating', Closed: 'closed' }],
  ['dependency', { Requested: 'by-date', Committed: 'by-date', 'In progress': 'by-date', Blocked: 'blocked', Delivered: 'delivered' }],
  ['criterion', { Open: 'open', Accepted: 'accepted', Rejected: 'rejected' }],
  ['milestone', { Planned: 'planned', Met: 'met', Missed: 'missed' }],
  ['work-product', { 'To do': 'missing', Drafted: 'drafted', Complete: 'complete' }],
  ['review', { Pending: 'pending', Approved: 'approved', Returned: 'returned' }],
]);

/** Names are compared whatever their case: Jira admins can rename a status with different capitals. */
const byLowerName = (mapping: Record<string, string>) => Object.fromEntries(Object.entries(mapping).map(([name, meaning]) => [name.toLowerCase(), meaning]));

/** A status can mean different things in different workflows on the same site. */
export function buildStatusMap(statuses: readonly JiraStatus[]): StatusMapEntry[] {
  const result: StatusMapEntry[] = [];
  for (const workflow of WORKFLOWS) {
    const raw = meanings.get(workflow.id);
    if (!raw) continue;
    const mapping = byLowerName(raw);
    for (const status of statuses) {
      const mapsTo = mapping[status.name.toLowerCase()];
      if (mapsTo && workflow.statuses.some((s) => s.name.toLowerCase() === status.name.toLowerCase())) {
        result.push({ workflow: workflow.id, statusId: status.id, statusName: status.name, mapsTo });
      }
    }
  }
  return result;
}
