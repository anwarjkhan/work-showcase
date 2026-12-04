import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clockModeFor, dataSourceMode, portfolioBundleFile } from '@/scripts/data-source-alias.mjs';
import { createDb, type DbHandle } from '@/lib/db/client';
import { DbSource } from '@/lib/db/source';
import { writePortfolio } from '@/lib/db/write';
import { deliverableStaticParams, getBundle } from './bundle';
import { syntheticBundle } from './bundle-synthetic';
import { writeSnapshot } from './snapshot-writer';
import { SyntheticSource } from './source';
import { createSyntheticPortfolio, DEFAULT_SEED, SYNTHETIC_LOADABLE_FUNCTIONS } from './synthetic';
import { portfolioDifference, splitFunctions } from './merge';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('the synthetic bundle', () => {
  it('holds the default synthetic book', () => {
    const bundle = syntheticBundle();
    expect(bundle.sourceId).toBe('synthetic');
    expect(bundle.label).toBe('Synthetic portfolio (seeded)');
    expect(bundle.data).toStrictEqual(createSyntheticPortfolio(DEFAULT_SEED));
    expect(bundle.data).toBe(bundle.data); // generated once, then cached
    expect(bundle.loadable).toEqual(SYNTHETIC_LOADABLE_FUNCTIONS);
  });

  it('loads every loadable function as the generator does, and refuses the rest', () => {
    const bundle = syntheticBundle();
    const base = createSyntheticPortfolio(DEFAULT_SEED);
    for (const functionId of bundle.loadable) {
      expect(bundle.loadFunction!(functionId)).toStrictEqual(portfolioDifference(createSyntheticPortfolio(DEFAULT_SEED, { functions: [functionId] }), base));
    }
    expect(() => bundle.loadFunction!('nowhere')).toThrow(/cannot load "nowhere"/);
  });

  it('is what the build resolves to under test, and gives the static params', () => {
    expect(getBundle().sourceId).toBe('synthetic');
    expect(deliverableStaticParams().map((p) => p.id)).toEqual(expect.arrayContaining(['td-1001', 'td-3001']));
  });

  it('is what SyntheticSource loads, asynchronously', async () => {
    const source = new SyntheticSource();
    expect(await source.load()).toStrictEqual(syntheticBundle().data);
    expect(source.loadable).toEqual(SYNTHETIC_LOADABLE_FUNCTIONS);
    expect((await source.loadFunction('treasury')).deliverables.length).toBe(4);
  });
});

describe('splitFunctions', () => {
  it.each(SYNTHETIC_LOADABLE_FUNCTIONS)('splits the book with %s back into the default book and that function’s slice', (f) => {
    const { base, slices } = splitFunctions(createSyntheticPortfolio(DEFAULT_SEED, { functions: [f] }), [f]);
    expect(base).toStrictEqual(createSyntheticPortfolio(DEFAULT_SEED));
    expect(slices[f]).toStrictEqual(syntheticBundle().loadFunction!(f));
  });

  it('keeps a function’s records out of the base and a function it does not name in', () => {
    const full = createSyntheticPortfolio(DEFAULT_SEED, { functions: ['treasury'] });
    expect(splitFunctions(full, []).base).toStrictEqual(full);
    expect(splitFunctions(full, ['nowhere']).base).toStrictEqual(full);
  });
});

describe('the data source alias', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'di-alias-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const synthetic = path.join(root, 'lib/data/bundle-synthetic.ts');
  const snapshot = path.join(root, '.snapshot/bundle.ts');

  it('picks the synthetic bundle when DATA_SOURCE is unset, empty or synthetic', () => {
    expect(portfolioBundleFile(root, undefined)).toBe(synthetic);
    expect(portfolioBundleFile(root, '')).toBe(synthetic);
    expect(portfolioBundleFile(root, 'synthetic')).toBe(synthetic);
  });

  it('says a db build needs a snapshot when there is none', () => {
    expect(() => portfolioBundleFile(root, 'db')).toThrow(/needs a snapshot.*npm run snapshot/);
  });

  it('picks the snapshot for db once it exists', () => {
    mkdirSync(path.dirname(snapshot), { recursive: true });
    writeFileSync(snapshot, '');
    expect(portfolioBundleFile(root, 'db')).toBe(snapshot);
  });

  it('refuses an unknown value, naming the allowed ones', () => {
    expect(() => portfolioBundleFile(root, 'mysql')).toThrow(/"synthetic", "db".*"mysql"/);
    expect(() => dataSourceMode('Synthetic')).toThrow();
  });

  it('defaults the clock by data source and refuses an unknown clock', () => {
    expect(clockModeFor('synthetic', undefined)).toBe('demo');
    expect(clockModeFor('db', undefined)).toBe('real');
    expect(clockModeFor('db', '')).toBe('real');
    expect(clockModeFor('db', 'demo')).toBe('demo');
    expect(clockModeFor('synthetic', 'real')).toBe('real');
    expect(() => clockModeFor('db', 'now')).toThrow(/"demo", "real"/);
  });
});

describe('the built browser bundle', () => {
  const chunks = path.join(rootDir, 'out/_next');
  const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(path.join(dir, name)).isDirectory() ? files(path.join(dir, name)) : [path.join(dir, name)]));

  it.skipIf(!existsSync(chunks))('holds no pg or Drizzle code (checked when out/ exists)', () => {
    for (const file of files(chunks).filter((f) => f.endsWith('.js'))) {
      const text = readFileSync(file, 'utf8');
      expect(text.includes('pg-protocol'), file).toBe(false);
      expect(text.includes('drizzle-orm'), file).toBe(false);
    }
  });
});

const url = process.env.DATABASE_URL;

describe.skipIf(!url)('the snapshot writer', () => {
  let handle: DbHandle;
  let lock: pg.Client;
  let dir: string;

  beforeAll(async () => {
    // Test files share one database: take the session lock the lib/db tests use.
    lock = new pg.Client({ connectionString: url });
    await lock.connect();
    await lock.query('select pg_advisory_lock(727201)');
    handle = createDb(url);
    await migrate(handle.db, { migrationsFolder: path.join(rootDir, 'lib/db/migrations') });
    dir = mkdtempSync(path.join(tmpdir(), 'di-snapshot-'));
  }, 60_000);

  afterAll(async () => {
    await handle?.close();
    await lock?.end();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('writes a bundle whose data equals the synthetic book', async () => {
    await writePortfolio(handle.db, createSyntheticPortfolio(DEFAULT_SEED));
    const meta = await writeSnapshot(new DbSource(handle.db), dir);
    expect(meta.sourceId).toBe('synthetic');
    expect(meta.counts.deliverables).toBe(26);
    expect(meta.freshness.length).toBeGreaterThan(0);
    expect(JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8'))).toStrictEqual(meta);
    const written = (await import(/* @vite-ignore */ pathToFileURL(path.join(dir, 'bundle.ts')).href)) as { bundle: ReturnType<typeof syntheticBundle> };
    expect(written.bundle.sourceId).toBe('db');
    expect(written.bundle.label).toBe('Postgres snapshot');
    expect(written.bundle.loadable).toEqual([]);
    expect(written.bundle.data).toStrictEqual(createSyntheticPortfolio(DEFAULT_SEED));
    expect(readdirSync(dir).sort()).toEqual(['bundle.ts', 'meta.json']);
    expect(meta.onRequest).toEqual([]);
    expect(() => written.bundle.loadFunction?.('treasury')).toThrow(/cannot load "treasury"/);
  }, 60_000);

  it('holds a function back as a loadable slice when asked', async () => {
    await writePortfolio(handle.db, createSyntheticPortfolio(DEFAULT_SEED, { functions: ['treasury'] }));
    const held = mkdtempSync(path.join(tmpdir(), 'di-snapshot-held-'));
    try {
      const meta = await writeSnapshot(new DbSource(handle.db), held, ['treasury']);
      expect(meta.onRequest).toEqual(['treasury']);
      expect(JSON.parse(readFileSync(path.join(held, 'meta.json'), 'utf8')).onRequest).toEqual(['treasury']);
      const written = (await import(/* @vite-ignore */ pathToFileURL(path.join(held, 'bundle.ts')).href)) as { bundle: ReturnType<typeof syntheticBundle> };
      expect(written.bundle.loadable).toEqual(['treasury']);
      expect(written.bundle.data).toStrictEqual(createSyntheticPortfolio(DEFAULT_SEED));
      expect(written.bundle.loadFunction!('treasury')).toStrictEqual(syntheticBundle().loadFunction!('treasury'));
      expect(() => written.bundle.loadFunction!('services')).toThrow(/cannot load "services"/);
    } finally {
      rmSync(held, { recursive: true, force: true });
    }
  }, 60_000);

  it('on an empty database throws a clear error and writes nothing', async () => {
    await writePortfolio(handle.db, createSyntheticPortfolio(DEFAULT_SEED));
    await handle.db.execute(sql`delete from sync.sync_run`);
    await handle.db.execute(sql`delete from sync.snapshot`);
    const empty = mkdtempSync(path.join(tmpdir(), 'di-snapshot-empty-'));
    try {
      await expect(writeSnapshot(new DbSource(handle.db), path.join(empty, '.snapshot'))).rejects.toThrow(/sync\.snapshot is empty/);
      expect(readdirSync(empty)).toEqual([]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  }, 60_000);
});
