import { describe, expect, it } from 'vitest';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { PRESENTER_PERSON_ID } from './story';
import { canEditRecord, deliverableOfRecord, editorsOf, grantLabel } from './permissions';

const data = createSyntheticPortfolio();
const byId = (id: string) => data.deliverables.find((d) => d.id === id)!;

describe('record edit permissions', () => {
  it('resolves every work item under a deliverable back to it through its Epic', () => {
    for (const d of data.deliverables) {
      for (const key of d.epicKeys) {
        for (const w of data.workItems.filter((x) => x.key === key || x.epicKey === key)) {
          expect(deliverableOfRecord(data, { kind: 'work-item', id: w.key })?.id, w.key).toBe(d.id);
        }
      }
    }
  });

  it('resolves sub-tasks and outcomes', () => {
    const sub = data.workItems.find((w) => w.type === 'sub-task')!;
    expect(deliverableOfRecord(data, { kind: 'work-item', id: sub.key })).not.toBeNull();
    const o = data.outcomes[0]!;
    expect(deliverableOfRecord(data, { kind: 'outcome', id: o.id })?.id).toBe(o.deliverableId);
  });

  it('lets the presenter edit where they hold a Core Four seat, and only view elsewhere', () => {
    const yes = canEditRecord(data, PRESENTER_PERSON_ID, { kind: 'work-item', id: 'LIM-10' });
    expect(yes.allowed).toBe(true);
    expect(yes.reason).toContain('Product Manager on TD-2001');
    const outcome = data.outcomes.find((o) => o.deliverableId === 'td-1001')!;
    expect(canEditRecord(data, PRESENTER_PERSON_ID, { kind: 'outcome', id: outcome.id }).allowed).toBe(true);
    const no = canEditRecord(data, PRESENTER_PERSON_ID, { kind: 'work-item', id: 'CCR-409' });
    expect(no.allowed).toBe(false);
    expect(no.reason).toContain('TD-1006');
  });

  it('allows each Core Four holder and the delivery lead, and no one else', () => {
    const d = byId('td-1001');
    const editors = editorsOf(d);
    expect(editors.map((e) => grantLabel(e.grant))).toContain('Delivery lead');
    for (const e of editors) expect(canEditRecord(data, e.personId, { kind: 'work-item', id: d.epicKeys[0]! }).allowed).toBe(true);
    const ids = new Set(editors.map((e) => e.personId));
    const outsider = data.people.find((p) => !ids.has(p.id))!;
    expect(canEditRecord(data, outsider.id, { kind: 'work-item', id: d.epicKeys[0]! }).allowed).toBe(false);
  });

  it('never lets an agent edit', () => {
    expect(canEditRecord(data, data.agentIdentities[0]!.id, { kind: 'work-item', id: 'CCR-100' }).allowed).toBe(false);
  });

  it('lists only filled seats when the Core Four has a gap', () => {
    const d = byId('td-1014');
    expect(d.coreTeam['risk-lead']).toBeUndefined();
    expect(editorsOf(d).some((e) => e.grant.kind === 'core-role' && e.grant.role === 'risk-lead')).toBe(false);
  });
});
