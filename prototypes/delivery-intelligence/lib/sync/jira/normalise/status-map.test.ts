import { describe, expect, it } from 'vitest';
import { statuses } from '../fixtures';
import { buildStatusMap } from './status-map';
import type { StatusMapEntry } from './types';

/** Entries ordered for comparison only: the contract does not fix an order. */
function sorted(entries: readonly StatusMapEntry[]): StatusMapEntry[] {
  return [...entries].sort((a, b) => (a.workflow + a.statusId).localeCompare(b.workflow + b.statusId));
}

function entry(workflow: string, statusId: string, statusName: string, mapsTo: string): StatusMapEntry {
  return { workflow, statusId, statusName, mapsTo };
}

// The seven workflows with a domain meaning, written out from lib/jira/template.ts WORKFLOWS and the
// mapsTo values in normalise/types.ts. Ids are those of statuses.json.
const EXPECTED: StatusMapEntry[] = [
  entry('pdlc', '10000', 'Ideation & Requirements', 'ideation-requirements'),
  entry('pdlc', '10001', 'Design & Specifications', 'design-specifications'),
  entry('pdlc', '10002', 'Risk, Control & Compliance Reviews', 'risk-control-compliance'),
  entry('pdlc', '10003', 'Build, Test & Validate', 'build-test-validate'),
  entry('pdlc', '10004', 'Delivery & Launch', 'delivery-launch'),
  entry('pdlc', '10005', 'Closed', 'closed'),
  entry('criterion', '10010', 'Open', 'open'),
  entry('criterion', '10009', 'Accepted', 'accepted'),
  entry('criterion', '10011', 'Rejected', 'rejected'),
  entry('risk', '10021', 'Identified', 'open'),
  entry('risk', '10022', 'Assessed', 'open'),
  entry('risk', '10023', 'Mitigating', 'mitigating'),
  entry('risk', '10005', 'Closed', 'closed'),
  entry('dependency', '10024', 'Requested', 'by-date'),
  entry('dependency', '10025', 'Committed', 'by-date'),
  entry('dependency', '10013', 'In progress', 'by-date'),
  entry('dependency', '10026', 'Blocked', 'blocked'),
  entry('dependency', '10027', 'Delivered', 'delivered'),
  entry('milestone', '10028', 'Planned', 'planned'),
  entry('milestone', '10029', 'Met', 'met'),
  entry('milestone', '10030', 'Missed', 'missed'),
  entry('review', '10032', 'Pending', 'pending'),
  entry('review', '10033', 'Approved', 'approved'),
  entry('review', '10034', 'Returned', 'returned'),
  entry('work-product', '10012', 'To do', 'missing'),
  entry('work-product', '10036', 'Drafted', 'drafted'),
  entry('work-product', '10037', 'Complete', 'complete'),
];

describe('buildStatusMap', () => {
  it('maps every status of the seven domain workflows, and only those, over the fixture statuses', () => {
    expect(sorted(buildStatusMap(statuses))).toEqual(sorted(EXPECTED));
  });

  it('keys by workflow: Closed (one status id) is a PDLC entry and a separate RAID (risk) entry, and a defect has none', () => {
    const map = buildStatusMap(statuses);
    const closed = map.filter((e) => e.statusId === '10005');
    expect(closed.map((e) => e.workflow).sort(), 'Closed appears once per workflow that gives it a meaning').toEqual(['pdlc', 'risk']);
    // In a PDLC run it ends the run, which is not a stage; for a RAID item it is the closed state.
    expect(closed.find((e) => e.workflow === 'pdlc')).toEqual(entry('pdlc', '10005', 'Closed', 'closed'));
    expect(closed.find((e) => e.workflow === 'risk')).toEqual(entry('risk', '10005', 'Closed', 'closed'));
    expect(map.some((e) => e.workflow === 'defect'), 'defects keep the status Jira sends (C14)').toBe(false);
  });

  it('gives a status shared by workflows one entry in each workflow that maps it, and none in the others', () => {
    // `In progress` (10013) is a dependency status here; in delivery, task and defect flows it has no domain meaning.
    const map = buildStatusMap(statuses);
    expect(map.filter((e) => e.statusId === '10013')).toEqual([entry('dependency', '10013', 'In progress', 'by-date')]);
    // `Accepted` (10009) is the criterion's accepted state; the outcome workflow's `Accepted` is not mapped.
    expect(map.filter((e) => e.statusId === '10009')).toEqual([entry('criterion', '10009', 'Accepted', 'accepted')]);
  });

  it('matches status names whatever their case, keeping the name Jira sent', () => {
    const shouted = statuses.map((s) => ({ ...s, name: s.name.toUpperCase() }));
    const map = buildStatusMap(shouted);
    expect(sorted(map.map((e) => ({ ...e, statusName: statuses.find((s) => s.id === e.statusId)!.name })))).toEqual(sorted(EXPECTED));
    expect(map.find((e) => e.workflow === 'dependency' && e.statusId === '10026')?.statusName).toBe('BLOCKED');
    const lowered = buildStatusMap(statuses.map((s) => ({ ...s, name: s.name.toLowerCase() })));
    expect(lowered).toHaveLength(EXPECTED.length);
  });

  it('has no entry for a status in no workflow (Parked)', () => {
    const map = buildStatusMap(statuses);
    // Guard: the map is not simply empty, so the absence below means something.
    expect(map.length, 'the map has entries').toBeGreaterThan(0);
    expect(map.filter((e) => e.statusId === '10035' || e.statusName === 'Parked')).toEqual([]);
  });

  it('builds entries only for statuses the site has, and uses the ids the site gives them', () => {
    // Site B style: different ids, and no Planned, Met or Missed at all.
    const site = statuses
      .filter((s) => !['Planned', 'Met', 'Missed'].includes(s.name))
      .map((s) => (s.name === 'Closed' ? { ...s, id: '777' } : s));
    const map = buildStatusMap(site);
    expect(map.filter((e) => e.workflow === 'milestone')).toEqual([]);
    expect(sorted(map.filter((e) => e.statusName === 'Closed'))).toEqual(sorted([entry('pdlc', '777', 'Closed', 'closed'), entry('risk', '777', 'Closed', 'closed')]));
    // The rest is unchanged: 27 entries minus the 3 milestone ones.
    expect(map).toHaveLength(EXPECTED.length - 3);
  });
});
