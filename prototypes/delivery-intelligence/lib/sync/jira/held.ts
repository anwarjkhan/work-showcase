/**
 * `npm run sync:held`: the slots a purge of a restricted issue holds, and their release by a person (packet 13, 6.4).
 *
 * Releasing a hold changes a gate, so only a person with the right to decide that gate may be named: the holder of
 * the gate role (`GATE_ROLE`, the Product Manager) on that deliverable's Core Four, or the person in
 * `SYNC_PRODUCT_OWNER`. The product owner decided (decision 21) that the gate-role holder may release a hold on any
 * role's refusal. Every release is kept in `sync.held_release`, which a trigger keeps append-only.
 *
 * Seam for the firm: until sign-in exists, this cannot check that the person typing is the person named in `--by`.
 * It checks only that the name is someone with the right. When sign-in arrives, `--by` becomes the signed-in person.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { GATE_ROLE } from '@/lib/config/pdlc';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { takeWriterLock } from '../locks';

export type HeldRow = {
  deliverableRef: string | null;
  stageId: string;
  slotKind: string;
  slot: string;
  ceiling: string;
  since: string;
};

/** Every hold, with the deliverable's current Deliverable ID. Names no issue. */
export async function listHolds(db: Database): Promise<HeldRow[]> {
  const rows = await db.execute<HeldRow>(sql`select d.ref "deliverableRef", h.stage_id "stageId", h.slot_kind "slotKind", h.slot, h.ceiling,
 h.held_at::text since from sync.held_slot h left join core.deliverable d on d.id = h.pdlc_run_id and d.deleted_at is null
 order by d.ref, h.stage_id, h.slot_kind, h.slot`);
  return rows.rows;
}

export class HoldRefused extends Error {}

export interface Release {
  deliverableRef: string;
  stageId: string;
  slot: string;
  by: string;
  reason: string;
  at: string;
  /** `SYNC_PRODUCT_OWNER`: a core.person id. Unset, only the gate-role seat holder may be named. */
  productOwner?: string;
  /** `review` or `work-product`, when a role id and a work product id could be the same. */
  slotKind?: 'review' | 'work-product';
}

/** Which right a release used (decision 21), as `sync.held_release.basis` records it. */
export type ReleaseBasis = 'gate-seat' | 'product-owner';

export const RELEASED = 'Released. The next sync shows this slot as Jira shows it.';

/** Releases one hold in one transaction, or throws `HoldRefused` and changes nothing. */
export async function releaseHold(db: Database, r: Release): Promise<ReleaseBasis> {
  const reason = typeof r.reason === 'string' ? r.reason.trim() : '';
  if (reason.length < 10) throw new HoldRefused('Give a reason of at least 10 characters with --reason.');
  return db.transaction(async (tx) => {
    // The purge writes holds under the writer lock, so a release waits for it.
    await takeWriterLock(tx);
    const [deliverable] = await tx
      .select({ id: t.deliverable.id })
      .from(t.deliverable)
      .where(and(eq(t.deliverable.ref, r.deliverableRef), isNull(t.deliverable.deletedAt), eq(t.deliverable.source, 'jira')));
    if (!deliverable) throw new HoldRefused(`No live Jira deliverable has the Deliverable ID ${r.deliverableRef}.`);
    const holds = await tx
      .select()
      .from(t.heldSlot)
      .where(
        and(
          eq(t.heldSlot.pdlcRunId, deliverable.id),
          eq(t.heldSlot.stageId, r.stageId),
          eq(t.heldSlot.slot, r.slot),
          ...(r.slotKind ? [eq(t.heldSlot.slotKind, r.slotKind)] : []),
        ),
      );
    if (holds.length > 1) throw new HoldRefused(`${r.deliverableRef} has a review and a work product hold named ${r.slot} on ${r.stageId}: name the kind.`);
    const [hold] = holds;
    if (!hold) throw new HoldRefused(`${r.deliverableRef} has no hold on ${r.stageId} ${r.slot}. Run npm run sync:held to list the holds.`);
    const [person] = await tx
      .select({ id: t.person.id })
      .from(t.person)
      .where(and(eq(t.person.id, r.by), isNull(t.person.deletedAt)));
    const [seat] = await tx
      .select({ personId: t.deliverableCoreSeat.personId })
      .from(t.deliverableCoreSeat)
      .where(and(eq(t.deliverableCoreSeat.deliverableId, deliverable.id), eq(t.deliverableCoreSeat.roleId, GATE_ROLE)));
    const owner = r.productOwner?.trim();
    // The seat holder's own right is named first when the same person has both.
    const basis: ReleaseBasis | undefined = !person ? undefined : seat?.personId === r.by ? 'gate-seat' : owner && owner === r.by ? 'product-owner' : undefined;
    if (!basis)
      throw new HoldRefused(`${r.by} may not release this hold: name the deliverable's ${GATE_ROLE} or the product owner (SYNC_PRODUCT_OWNER).`);
    await tx.insert(t.heldRelease).values({
      pdlcRunId: hold.pdlcRunId,
      stageId: hold.stageId,
      slotKind: hold.slotKind,
      slot: hold.slot,
      ceiling: hold.ceiling,
      heldAt: hold.heldAt,
      releasedBy: r.by,
      basis,
      reason,
      releasedAt: r.at,
    });
    await tx
      .delete(t.heldSlot)
      .where(and(eq(t.heldSlot.pdlcRunId, hold.pdlcRunId), eq(t.heldSlot.stageId, hold.stageId), eq(t.heldSlot.slotKind, hold.slotKind), eq(t.heldSlot.slot, hold.slot)));
    return basis;
  });
}
