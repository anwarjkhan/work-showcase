/**
 * `isWithheld` (lib/sync/jira/restricted.ts, packet 15 rule 6) gives the same answer as the SQL the app reads with
 * (`withheld()` in lib/db/upsert.ts) over hashes written as the purge writes them (packet 13, 6.3 step 8). The check
 * itself may not import upsert.ts; this test may.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withheld } from '@/lib/db/upsert';
import { isWithheld, withheldHash } from '@/lib/sync/jira/restricted';
import { openScratch, type Scratch } from '@/lib/sync/test-db';

const url = process.env.DATABASE_URL;

const VALUES: Array<['ref' | 'key', string]> = [
  ['ref', 'TD-1001'],
  ['ref', 'TD-987654321'],
  ['key', 'DEMO-2'],
  ['key', 'demo-2'],
  ['ref', 'TD-é'],
  ['ref', 'TD-e\u0301'],
  ['ref', 'TD-ﬁ'],
  ['ref', '😀-1'],
  ['ref', '漢字'],
  ['ref', ' TD-1001 '],
  ['ref', ''],
  ['ref', "TD-'1"],
  ['ref', 'ref:TD-1001'],
  ['key', 'x'.repeat(5000)],
];
/** Half of them are withheld; the others, and the same text under the other kind, are not. */
const HELD = VALUES.filter((_, n) => n % 2 === 0);

describe.skipIf(!url)('isWithheld against the SQL', () => {
  let scratch: Scratch;
  let hashes: Set<string>;
  beforeAll(async () => {
    scratch = await openScratch('di_withheld_');
    const wanted = HELD.map(([kind, value]) => kind + ':' + value);
    // As refreshWithheld writes them.
    await scratch.handle.db.execute(
      sql`insert into sync.withheld_ref (ref_hash, since) select encode(sha256(convert_to(value, 'UTF8')), 'hex'), now() from jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb) as v(value)`,
    );
    const rows = await scratch.handle.db.execute<{ ref_hash: string }>(sql`select ref_hash from sync.withheld_ref`);
    hashes = new Set(rows.rows.map((r) => r.ref_hash));
  }, 60000);
  afterAll(async () => {
    await scratch?.close();
  }, 30000);

  it('gives the same hash as Postgres, and the same answer as withheld(), for every value and both kinds', async () => {
    expect(hashes.size).toBe(HELD.length);
    for (const [kind, value] of VALUES) {
      for (const k of ['ref', 'key'] as const) {
        const text = k + ':' + value;
        const [row] = (
          await scratch.handle.db.execute<{ held: boolean; hash: string }>(
            sql`select ${withheld(sql`${text}::text`)} as held, encode(sha256(convert_to(${text}::text, 'UTF8')), 'hex') as hash`,
          )
        ).rows;
        expect(withheldHash(k, value), text.slice(0, 40)).toBe(row!.hash);
        expect(isWithheld(k, value, hashes), text.slice(0, 40)).toBe(row!.held);
        expect(row!.held, text.slice(0, 40)).toBe(k === kind && HELD.some(([hk, hv]) => hk === k && hv === value));
      }
    }
  });

  it('is never withheld with no hashes', () => {
    expect(isWithheld('ref', 'TD-1001', new Set())).toBe(false);
  });
});
