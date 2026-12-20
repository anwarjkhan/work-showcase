/** When a name on the site could stand for a template name (packet 08, section 5). Kinds and categories are checked elsewhere. */
import { ALIASES } from './aliases';
import type { MapItem, MapMatch } from './types';

/** Raise when the aliases or these rules change, so old and new fingerprints are never compared. */
export const FINGERPRINT_VERSION = 1;

/** A name without case, spaces or punctuation. */
export const plainName = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const MAX_DISTANCE = 2;
const MIN_SIMILAR_LETTERS = 6;

/** Levenshtein distance. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** The best way `found` could stand for `template`, or null. */
export function matchName(item: MapItem, template: string, found: string): 'exact' | MapMatch | null {
  if (found === template) return 'exact';
  const a = plainName(template);
  const b = plainName(found);
  if (a === '' || b === '') return null;
  if (a === b) return 'same-words';
  if (ALIASES[item]?.[template]?.some((alias) => plainName(alias) === b)) return 'alias';
  if (a.length < MIN_SIMILAR_LETTERS || b.length < MIN_SIMILAR_LETTERS || Math.abs(a.length - b.length) > MAX_DISTANCE) return null;
  return distance(a, b) <= MAX_DISTANCE ? 'similar' : null;
}
