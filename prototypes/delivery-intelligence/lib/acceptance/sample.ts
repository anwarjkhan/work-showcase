/**
 * The sample (packet 15, 3.3). Records are ordered by the hex SHA-256 digest of the UTF-8 text `seed + ':' + id`,
 * smallest first, so the same seed always picks the same records and another seed picks others.
 */
import { createHash, randomBytes } from 'node:crypto';

/** 16 random bytes as hex: 32 characters. */
export function newSeed(): string {
  return randomBytes(16).toString('hex');
}

export function digestOf(seed: string, id: string): string {
  return createHash('sha256').update(seed + ':' + id, 'utf8').digest('hex');
}

/** The ids in sample order. */
export function sampleOrder(ids: Iterable<string>, seed: string): string[] {
  return [...new Set(ids)]
    .map((id) => ({ id, digest: digestOf(seed, id) }))
    .sort((a, b) => (a.digest < b.digest ? -1 : a.digest > b.digest ? 1 : 0))
    .map((v) => v.id);
}

/** The first `size` ids in sample order, or all of them when `size` is undefined. */
export function pick(ids: Iterable<string>, seed: string, size?: number): string[] {
  const ordered = sampleOrder(ids, seed);
  return size === undefined ? ordered : ordered.slice(0, size);
}
