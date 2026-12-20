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

/** A status can mean different things in different workflows on the same site. */
export function buildStatusMap(statuses: readonly JiraStatus[]): StatusMapEntry[] {
  const result: StatusMapEntry[] = [];
  for (const workflow of WORKFLOWS) {
    const mapping = meanings.get(workflow.id);
    if (!mapping) continue;
    for (const status of statuses) {
      const mapsTo = mapping[status.name];
      if (mapsTo && workflow.statuses.some((s) => s.name === status.name)) {
        result.push({ workflow: workflow.id, statusId: status.id, statusName: status.name, mapsTo });
      }
    }
  }
  return result;
}
