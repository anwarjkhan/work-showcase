/** `createDb` when the database ends a connection: the process goes on, and the loss is not hidden (review M4). */
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createDb } from './client';

const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

describe.skipIf(!process.env.DATABASE_URL)('a connection the database ends', () => {
  it('ends neither the process nor the pool, and the next query on a held connection is refused', async () => {
    const h = createDb(process.env.DATABASE_URL);
    const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    try {
      const pidOf = async (q: (text: string) => Promise<{ rows: Array<{ pid: number }> }>) => (await q('select pg_backend_pid() as pid')).rows[0]!.pid;
      // An idle connection of the pool. With nobody listening for its error, Node would end the process here.
      const idle = await pidOf((text) => h.db.execute(sql.raw(text)) as never);
      await admin.query('select pg_terminate_backend($1)', [idle]);
      await settle();
      expect((await h.db.execute(sql`select 1 as one`)).rows).toEqual([{ one: 1 }]);
      // A connection held for a lock: its loss shows at its next query.
      const held = await h.connect();
      await admin.query('select pg_terminate_backend($1)', [await pidOf((text) => held.query(text))]);
      await settle();
      await expect(held.query('select 1')).rejects.toThrow();
      held.release(true);
    } finally {
      await admin.end();
      await h.close();
    }
  });
});
