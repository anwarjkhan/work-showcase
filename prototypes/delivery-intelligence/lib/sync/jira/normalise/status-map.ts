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

const norm = (name: string) => name.trim().toLowerCase();

/** The names of the statuses the template needs and the site does not have. Case does not matter. */
export function missingStatuses(statuses: readonly JiraStatus[]): string[] {
  const present = new Set(statuses.map((s) => norm(s.name)));
  const required = new Set(WORKFLOWS.flatMap((w) => w.statuses.map((s) => s.name)));
  return [...required].filter((name) => !present.has(norm(name)));
}

/** A status can mean different things in different workflows on the same site. */
export function buildStatusMap(statuses: readonly JiraStatus[]): StatusMapEntry[] {
  const result: StatusMapEntry[] = [];
  for (const workflow of WORKFLOWS) {
    const mapping = meanings.get(workflow.id);
    if (!mapping) continue;
    for (const status of statuses) {
      const name = workflow.statuses.find((s) => norm(s.name) === norm(status.name))?.name;
      const mapsTo = name && mapping[name];
      if (mapsTo) {
        result.push({ workflow: workflow.id, statusId: status.id, statusName: status.name, mapsTo });
      }
    }
  }
  return result;
}
