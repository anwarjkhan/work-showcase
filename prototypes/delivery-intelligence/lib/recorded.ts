import type { TechDeliverable } from './types';

export type DatedDeliverable = TechDeliverable & { plannedStart: string; plannedEnd: string };

export function hasSchedule(d: TechDeliverable): d is DatedDeliverable {
  return !!d.plannedStart && !!d.plannedEnd && d.plannedStart <= d.plannedEnd;
}

export function hasDatedDeliverable<T extends { deliverable: TechDeliverable }>(row: T): row is T & { deliverable: DatedDeliverable } {
  return hasSchedule(row.deliverable);
}

/** An absent source field is different from an unknown computed result. */
export const NOT_RECORDED = 'Not recorded';

export function recordedLabel<K extends string>(labels: Record<K, string>, value: K | null | undefined): string {
  return value == null ? NOT_RECORDED : labels[value];
}
