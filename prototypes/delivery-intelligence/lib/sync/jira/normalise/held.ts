import type { CoreRows, HeldSlotInput } from './types';

/** Lowest first. Not requested and pending rank the same. */
const REVIEW_RANK: Record<string, number> = { returned: 0, 'not-requested': 1, pending: 1, approved: 2 };
const PRODUCT_RANK: Record<string, number> = { missing: 0, drafted: 1, complete: 2 };
const key = (runId: string, stageId: string, slot: string) => runId + '/' + stageId + '/' + slot;
function ceilings(held: readonly HeldSlotInput[] | undefined, kind: HeldSlotInput['slotKind']) {
  return new Map((held ?? []).filter((h) => h.slotKind === kind).map((h) => [key(h.pdlcRunId, h.stageId, h.slot), h.ceiling]));
}

/**
 * A held review shows the lower of its computed state and its ceiling (N83, N84, N87). When it is lowered it names
 * no one: no reviewer, and no decision row that ranks above the state shown. A `returned` row from a visible issue
 * stays, because it is true.
 */
export function lowerHeldReviews(rows: Pick<CoreRows, 'pdlcReview' | 'pdlcReviewDecision'>, held: readonly HeldSlotInput[] | undefined) {
  const limits = ceilings(held, 'review');
  if (!limits.size) return;
  const lowered = new Map<string, number>();
  for (const review of rows.pdlcReview) {
    const ceiling = limits.get(key(review.runId, review.stageId, review.roleId));
    if (ceiling === undefined || !(ceiling in REVIEW_RANK) || REVIEW_RANK[review.state]! <= REVIEW_RANK[ceiling]!) continue;
    review.state = ceiling as typeof review.state;
    review.reviewerId = null;
    lowered.set(key(review.runId, review.stageId, review.roleId), REVIEW_RANK[ceiling]!);
  }
  if (!lowered.size) return;
  const kept = rows.pdlcReviewDecision.filter((d) => {
    const shown = lowered.get(key(d.runId, d.stageId, d.roleId));
    return shown === undefined || REVIEW_RANK[d.decision]! <= shown;
  });
  const positions = new Map<string, number>();
  for (const d of kept) {
    const slot = key(d.runId, d.stageId, d.roleId);
    if (!lowered.has(slot)) continue;
    const position = positions.get(slot) ?? 0;
    d.position = position;
    positions.set(slot, position + 1);
  }
  rows.pdlcReviewDecision.splice(0, rows.pdlcReviewDecision.length, ...kept);
}

/** A held work product shows the lower of its computed state and its ceiling (N85, N87). Lowered, it has no owner or link. */
export function lowerHeldProducts(rows: Pick<CoreRows, 'pdlcWorkProduct'>, held: readonly HeldSlotInput[] | undefined) {
  const limits = ceilings(held, 'work-product');
  if (!limits.size) return;
  for (const product of rows.pdlcWorkProduct) {
    const ceiling = limits.get(key(product.runId, product.stageId, product.id));
    if (ceiling === undefined || !(ceiling in PRODUCT_RANK) || PRODUCT_RANK[product.state]! <= PRODUCT_RANK[ceiling]!) continue;
    product.state = ceiling as typeof product.state;
    product.ownerId = null;
    product.documentLink = null;
  }
}
