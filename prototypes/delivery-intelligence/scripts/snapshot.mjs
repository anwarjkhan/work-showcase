// Writes the build-time snapshot a `DATA_SOURCE=db` build bundles.
//
//   npm run snapshot
//       Reads the database DATABASE_URL names (environment or .env) through
//       DbSource and writes .snapshot/bundle.ts and .snapshot/meta.json.
//       Exits non-zero, writing nothing, if the database is unreachable, empty,
//       or DbSource refuses it.
//   npm run snapshot -- --on-request treasury,services
//       (or SNAPSHOT_ON_REQUEST=treasury,services) holds those functions back from
//       the bundle's data and offers them as loadable slices. Default: none, so
//       real data loads everything. `npm run build` runs this first when DATA_SOURCE=db.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadDotEnv } from './data-source-alias.mjs';
import { registerTsLoader } from './ts-loader.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(message) {
  console.error(`snapshot: ${message}`);
  process.exit(1);
}

/** pg reports an unreachable host as an AggregateError with an empty message. */
function describe(error) {
  if (!(error instanceof Error)) return String(error);
  const inner = error instanceof AggregateError ? error.errors.map((e) => e.message).filter(Boolean) : [];
  return error.message || inner.join('; ') || error.code || error.name;
}

loadDotEnv(rootDir);
const { values: args } = parseArgs({ options: { 'on-request': { type: 'string' } }, strict: true });
const onRequest = (args['on-request'] ?? process.env.SNAPSHOT_ON_REQUEST ?? '').split(',').map((f) => f.trim()).filter(Boolean);
const url = process.env.DATABASE_URL;
if (!url) fail('DATABASE_URL is not set. Copy .env.example to .env, or export it, and run `npm run db:up`.');

registerTsLoader(rootDir, fail);
const { createDb } = await import('@/lib/db/client');
const { DbSource } = await import('@/lib/db/source');
const { writeSnapshot } = await import('@/lib/data/snapshot-writer');

const { db, close } = createDb(url);
try {
  const meta = await writeSnapshot(new DbSource(db), path.join(rootDir, '.snapshot'), onRequest);
  const counts = Object.entries(meta.counts).map(([key, n]) => `${key} ${n}`).join(', ');
  const freshness = meta.freshness.map((f) => `${f.system} ${f.lastSyncedAt}`).join(', ');
  console.log(`snapshot: ${meta.sourceId} as of ${meta.generatedAt}; ${counts}; freshness: ${freshness}; on request: ${meta.onRequest.join(', ') || 'none'}`);
} catch (error) {
  fail(describe(error));
} finally {
  await close().catch(() => {});
}
