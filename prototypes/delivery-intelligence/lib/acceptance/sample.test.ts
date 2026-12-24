/** The sample (packet 15, 3.3, A16): ordered by SHA-256 of `seed + ':' + id`, the same seed picks the same records. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { digestOf, newSeed, pick, sampleOrder } from './sample';

const ids = Array.from({ length: 200 }, (_, n) => `DEMO-${n + 1}`);

describe('the sample', () => {
  it('A16 the same seed twice gives the same sample, and another seed another', () => {
    expect(pick(ids, 'one', 50)).toEqual(pick([...ids].reverse(), 'one', 50));
    expect(pick(ids, 'two', 50)).not.toEqual(pick(ids, 'one', 50));
  });

  it('A16 no seed gives a random 32-character hex seed', () => {
    const a = newSeed();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(newSeed()).not.toBe(a);
  });

  it('A16 orders by the hex SHA-256 of the UTF-8 text seed:id, smallest first, and takes all without a size', () => {
    expect(digestOf('sé', 'DEMO-1')).toBe(createHash('sha256').update(Buffer.from('sé:DEMO-1', 'utf8')).digest('hex'));
    const order = sampleOrder(ids, 'one');
    const digests = order.map((id) => digestOf('one', id));
    expect([...digests].sort()).toEqual(digests);
    expect(pick(ids, 'one')).toEqual(order);
    expect(pick(['a', 'a', 'b'], 'one')).toHaveLength(2);
  });
});
