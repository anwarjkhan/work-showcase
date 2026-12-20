/**
 * Who may edit a record from its record panel (Epics, story-level items, sub-tasks
 * and outcomes). A visual stub: an allowed edit is still never sent anywhere.
 *
 * Rule (owner decision, 29 Nov 2026): the deliverable's Core Four and its delivery
 * lead (the deliverable owner) may edit the deliverable's records. Nobody else, and
 * never an agent. Reported RAG is not offered for editing at all.
 */
import type { CoreRole, PortfolioData, TechDeliverable, WorkItem } from '@/lib/types';
import { terms } from './terminology';

/** Record kinds the record panel can open. */
export type RecordPanelKind = 'work-item' | 'outcome';

export interface RecordPanelRef {
  kind: RecordPanelKind;
  /** Jira key for work items, outcome id for outcomes. */
  id: string;
}

export type EditGrant = { kind: 'core-role'; role: CoreRole } | { kind: 'delivery-lead' };

export type EditDecision =
  | { allowed: true; grant: EditGrant; deliverable: TechDeliverable; reason: string }
  | { allowed: false; deliverable: TechDeliverable | null; reason: string };

export const DELIVERY_LEAD_LABEL = 'Delivery lead';

/** The Epic a work item rolls up to: itself for an Epic, via its parent chain otherwise. */
export function epicOf(data: Pick<PortfolioData, 'workItems'>, item: WorkItem): WorkItem | undefined {
  const byKey = new Map(data.workItems.map((w) => [w.key, w]));
  let cur: WorkItem | undefined = item;
  for (let guard = 0; cur && guard < 6; guard++) {
    if (cur.type === 'epic') return cur;
    const next: string | null = cur.epicKey ?? cur.parentKey;
    cur = next ? byKey.get(next) : undefined;
  }
  return undefined;
}

/**
 * The deliverable a record belongs to. Work items go through their Epic and the
 * deliverable's `epicKeys` (not the Epic's Deliverable ID field, which may be wrong:
 * rule R14).
 */
export function deliverableOfRecord(data: Pick<PortfolioData, 'workItems' | 'outcomes' | 'deliverables'>, ref: RecordPanelRef): TechDeliverable | null {
  if (ref.kind === 'outcome') {
    const o = data.outcomes.find((x) => x.id === ref.id);
    return o ? (data.deliverables.find((d) => d.id === o.deliverableId) ?? null) : null;
  }
  const item = data.workItems.find((w) => w.key === ref.id);
  if (!item) return null;
  const epic = epicOf(data, item);
  if (!epic) return null;
  return data.deliverables.find((d) => d.epicKeys.includes(epic.key)) ?? null;
}

/** Whether `personId` may edit the record, with a sentence that names the person and the reason. */
export function canEditRecord(data: Pick<PortfolioData, 'workItems' | 'outcomes' | 'deliverables' | 'people'>, personId: string, ref: RecordPanelRef): EditDecision {
  const deliverable = deliverableOfRecord(data, ref);
  const person = data.people.find((p) => p.id === personId);
  if (!deliverable) return { allowed: false, deliverable: null, reason: 'This record is not linked to a deliverable, so nobody can edit it here.' };
  const name = person?.name ?? 'This person';
  if (!person) return { allowed: false, deliverable, reason: `${name} is not a named person, so cannot edit records.` };

  const seat = (Object.entries(deliverable.coreTeam) as [CoreRole, { personId: string } | undefined][]).find(([, s]) => s?.personId === personId);
  if (seat) {
    const role = seat[0];
    return { allowed: true, grant: { kind: 'core-role', role }, deliverable, reason: `${name} can edit as ${terms.coreRoles[role]} on ${deliverable.ref}.` };
  }
  if (deliverable.ownerId === personId) {
    return { allowed: true, grant: { kind: 'delivery-lead' }, deliverable, reason: `${name} can edit as ${DELIVERY_LEAD_LABEL.toLowerCase()} on ${deliverable.ref}.` };
  }
  return {
    allowed: false,
    deliverable,
    reason: `${name} can view this record. Editing ${deliverable.ref} records needs a Core Four seat or the ${DELIVERY_LEAD_LABEL.toLowerCase()} role on it.`,
  };
}

/** People who may edit the deliverable's records: its Core Four, then its delivery lead. */
export function editorsOf(deliverable: TechDeliverable): { personId: string; grant: EditGrant }[] {
  const out: { personId: string; grant: EditGrant }[] = [];
  for (const [role, s] of Object.entries(deliverable.coreTeam) as [CoreRole, { personId: string } | undefined][]) {
    if (s && !out.some((x) => x.personId === s.personId)) out.push({ personId: s.personId, grant: { kind: 'core-role', role } });
  }
  if (deliverable.ownerId && !out.some((x) => x.personId === deliverable.ownerId)) out.push({ personId: deliverable.ownerId, grant: { kind: 'delivery-lead' } });
  return out;
}

export function grantLabel(g: EditGrant): string {
  return g.kind === 'core-role' ? terms.coreRoles[g.role] : DELIVERY_LEAD_LABEL;
}
