/** The fingerprint of a resolved configuration, and the short name shown for it (packet 08, section 3). */
import { sha256 } from './canonical';
import { FINGERPRINT_VERSION } from './match';
import { sortConfig, type ResolvedConfig } from './resolve';

/**
 * SHA-256 of the sorted configuration with the matching-rules version and the template version. Ids, descriptions,
 * scheme names and the order of any list are not in it. Names are compared exactly, and a status category is.
 */
export function fingerprintOf(resolved: ResolvedConfig, templateVersion: string, version = FINGERPRINT_VERSION): string {
  return sha256({ format: version, template: templateVersion, config: sortConfig(resolved) });
}

const MIN_SHORT = 4;

/**
 * `cfg-` and, for each fingerprint, the shortest prefix of at least 4 characters that no other fingerprint of the
 * scan starts with. Each gets its own length. The same fingerprint given twice is one.
 */
export function shortIds(fingerprints: readonly string[]): Map<string, string> {
  const all = [...new Set(fingerprints)].sort();
  const out = new Map<string, string>();
  for (const fp of all) {
    let n = Math.min(MIN_SHORT, fp.length);
    while (n < fp.length && all.some((other) => other !== fp && other.startsWith(fp.slice(0, n)))) n += 1;
    out.set(fp, `cfg-${fp.slice(0, n)}`);
  }
  return out;
}
