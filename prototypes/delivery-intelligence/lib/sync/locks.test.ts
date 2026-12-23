import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
/** Every text file under a folder of the app, node_modules and build output left out. */
function files(folder: string): string[] {
  return readdirSync(path.join(root, folder)).flatMap((name) => {
    const rel = path.posix.join(folder, name);
    if (['node_modules', '.next', 'out', 'fixtures'].includes(name)) return [];
    if (statSync(path.join(root, rel)).isDirectory()) return files(rel);
    return /\.(ts|tsx|mjs|cjs|js|sql|json|md)$/.test(name) ? [rel] : [];
  });
}
const sources = [...files('lib'), ...files('scripts')];
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
// Written in pieces so that this file does not contain what it looks for.
const RETIRED = '72720' + '1';
const KEYS = new RegExp('72720' + '[2-9]');
const LOCKS = 'lib/sync/locks.ts';

describe('L16 the source', () => {
  it('has no file in lib or scripts that contains the retired lock key', () => {
    expect(sources.length).toBeGreaterThan(100);
    expect(sources.filter((file) => read(file).includes(RETIRED))).toEqual([]);
  });
  it('writes every lock key in lib/sync/locks.ts, and only calls the advisory lock functions there', () => {
    expect(read(LOCKS)).toMatch(KEYS);
    expect(sources.filter((file) => file !== LOCKS && KEYS.test(read(file)))).toEqual([]);
    const callers = sources.filter((file) => file !== LOCKS && /pg_(try_)?advisory_/.test(read(file)));
    expect(callers).toEqual([]);
  });
});
