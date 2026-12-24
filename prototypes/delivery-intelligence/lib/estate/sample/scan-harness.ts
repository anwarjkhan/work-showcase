/** What the tests of the estate scan share: a database of their own, a clock, and a scan of the sample estate. */
import { fileURLToPath } from 'node:url';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest';
import { createDb, type DbHandle } from '@/lib/db/client';
import { estateScanHolders } from '@/lib/sync/locks';
import * as t from '@/lib/db/schema';
import { createEstateClient } from '../client';
import type { RawScheme } from '../raw';
import { runScan, type Assess, type ScanOptions } from '../scan';
import { buildEstate } from './estate';
import { createFakeJira, type FakeJira } from './fake-fetch';
import { SAMPLE_CLOUD_ID, SCAN_AT, type Estate } from './model';

export const DAY = 86_400_000;

/** The same fake, with the JSON of each reply whose path matches changed on its way back, as if Jira had sent it so. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a reply of any shape is edited here
export function tamper(fake: FakeJira, path: RegExp, edit: (body: any, url: URL) => unknown): FakeJira {
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const reply = await fake.fetch(input, init);
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!path.test(url.pathname) || reply.status !== 200) return reply;
    return new Response(JSON.stringify(edit(await reply.json(), url)), { status: 200, headers: reply.headers });
  }) as typeof globalThis.fetch;
  return { ...fake, fetch };
}

/** Call it inside `describe.skipIf(!process.env.DATABASE_URL)`. The name keeps two files running at once apart. */
export function scanHarness(name: string) {
  const url = process.env.DATABASE_URL;
  const scratch = `di_estate_${name}_${process.pid}`;
  let admin: pg.Client;
  let h: DbHandle;
  let clock = Date.parse(SCAN_AT);

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: url });
    await admin.connect();
    await admin.query(`drop database if exists ${scratch} with (force)`);
    await admin.query(`create database ${scratch}`);
    const u = new URL(url!);
    u.pathname = `/${scratch}`;
    h = createDb(u.toString());
    await migrate(h.db, { migrationsFolder: fileURLToPath(new URL('../../db/migrations', import.meta.url)) });
  }, 60_000);
  afterAll(async () => {
    await h?.close();
    await admin?.query(`drop database if exists ${scratch} with (force)`);
    await admin?.end();
  });
  /** Ends the backend that holds the scan lock, and waits until the lock is free. */
  const killLock = async () => {
    for (const pid of await estateScanHolders(h.db)) await h.db.execute(sql`select pg_terminate_backend(${pid})`);
    for (let i = 0; i < 100; i += 1) {
      if ((await estateScanHolders(h.db)).length === 0) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('The lock was not freed.');
  };

  beforeEach(async () => {
    clock = Date.parse(SCAN_AT);
    await h.db.execute(sql`truncate estate.scan_run, estate.approved_map cascade`);
  });
  // A test that runs out of time leaves its scan going, and that scan keeps the lock, so every later test would be told
  // another scan is running. Ending the connection that holds it frees the lock, and the abandoned scan stops when it
  // next checks the lock. Every test has ended its own scans by now, so no test loses a lock it still needs.
  // A scan left going by such a test also gets no more answers from its fake Jira, so it ends instead of competing
  // with the next test.
  let generation = 0;
  afterEach(async () => {
    generation += 1;
    await killLock();
  });

  /** Counts Deliverable ID on Epics, by the field in the project's own scheme. The real comparison is a later task. */
  const assess: Assess = async (db, run) => {
    const rows = await db.select().from(t.estateScheme).where(and(eq(t.estateScheme.runId, run.id), isNotNull(t.estateScheme.raw)));
    const uses = await db.select().from(t.estateProjectScheme).where(and(eq(t.estateProjectScheme.runId, run.id), eq(t.estateProjectScheme.kind, 'field-scheme')));
    const raw = (kind: string, id: string | undefined) => rows.find((r) => r.kind === kind && r.externalId === id)?.raw;
    const epic = (raw('site', 'issue-types') as Array<{ id: string; name: string }> | undefined)?.find((x) => x.name === 'Epic');
    return {
      usageOf: (projectId) => {
        const scheme = raw('field-scheme', uses.find((u) => u.projectId === projectId)?.externalId) as RawScheme['field-scheme'] | undefined;
        const field = scheme?.fields.map((x) => raw('field', x.id) as RawScheme['field'] | undefined).find((x) => x?.name === 'Deliverable ID');
        return epic && field ? [{ field: 'Deliverable ID', customId: field.customId, issueTypeIds: [epic.id] }] : [];
      },
      write: async () => undefined,
    };
  };

  const clientOf = (fake: FakeJira) => (beforeRequest: () => void) => {
    const mine = generation;
    const fetch = ((input, init) => (mine === generation ? fake.fetch(input, init) : Promise.reject(new Error('The test that started this scan has ended.')))) as typeof globalThis.fetch;
    return createEstateClient({
      cloudId: SAMPLE_CLOUD_ID,
      auth: { kind: 'api-token', authorization: async () => 'Basic eA==', invalidate: () => false },
      fetch,
      sleep: async () => undefined,
      beforeRequest,
    });
  };
  const scan = async (fake: FakeJira, options: Partial<ScanOptions> = {}) => {
    const result = await runScan({
      db: h.db,
      connect: h.connect,
      site: SAMPLE_CLOUD_ID,
      kind: 'full',
      templateVersion: '0.3.0',
      requestBudget: 100_000,
      carryOnDays: 7,
      assess,
      now: () => (clock += 1000),
      createClient: clientOf(fake),
      ...options,
    });
    fake.assertNoneRefused();
    return result;
  };
  const world = (change: (e: Estate) => Estate = (e) => e) => createFakeJira(change(buildEstate()), { requireAuth: true });
  const projects = async (runId: string) => new Map((await h.db.select().from(t.estateProject).where(eq(t.estateProject.runId, runId))).map((p) => [p.key, p]));
  const schemes = (runId: string, kind: typeof t.estateScheme.$inferSelect.kind) => h.db.select().from(t.estateScheme).where(and(eq(t.estateScheme.runId, runId), eq(t.estateScheme.kind, kind))).orderBy(t.estateScheme.externalId);
  const run = async (id: string) => (await h.db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, id)))[0]!;
  const idOf = (fake: FakeJira, key: string) => fake.site().projectIdOf.get(key)!;

  return {
    /** Made before the first test, so read it inside one. */
    get db() {
      return h.db;
    },
    /** Moves the clock the scans read. */
    later: (ms: number) => {
      clock += ms;
    },
    /** A connection of its own from the scans' pool. */
    connect: () => h.connect(),
    assess, clientOf, scan, world, projects, schemes, run, idOf, killLock,
  };
}
