// Database commands (phase 1 of the Jira Cloud data model spec).
//
//   npm run db:migrate
//       Applies lib/db/migrations to the database DATABASE_URL names.
//
//   npm run db:seed [-- --functions treasury]
//       Migrates, then loads the synthetic book (default seed) into the database,
//       replacing whatever snapshot is there. --functions adds loadable functions.
//
//   npm run test:db
//       Runs the database tests (vitest run lib/db and sync integration suites). DATABASE_URL defaults to the
//       local Docker database (docker-compose.yml) when it is not set.
//
// DATABASE_URL comes from the environment or from a .env file in the app folder.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_URL = `postgres://di:di@localhost:${process.env.DI_DB_PORT || '55432'}/delivery_intel_dev`;

function fail(message) {
  console.error(`db: ${message}`);
  process.exit(1);
}

const envFile = path.join(rootDir, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { values: args, positionals } = parseArgs({
  options: { functions: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } },
  allowPositionals: true,
  strict: true,
});
const mode = positionals[0];
const USAGE = 'usage: npm run db:migrate\n       npm run db:seed [-- --functions treasury]\n       npm run test:db';
if (args.help || !mode) {
  console.log(USAGE);
  process.exit(args.help ? 0 : 1);
}

if (mode === 'test') {
  const vitest = path.join(rootDir, 'node_modules', 'vitest', 'vitest.mjs');
  const result = spawnSync(process.execPath, [vitest, 'run', 'lib/db', 'lib/sync/jira/run.test.ts', 'lib/sync/jira/run.locks.test.ts', 'lib/sync/jira/schedule.db.test.ts', 'lib/sync/connections.test.ts', 'lib/sync/estate-locks.test.ts', 'lib/sync/jira/raw.write.test.ts', 'lib/sync/jira/restricted.db.test.tsx', 'lib/sync/portfolio/import.test.ts', 'lib/acceptance/check.db.test.ts', 'lib/acceptance/withheld.db.test.ts'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || LOCAL_URL },
  });
  process.exit(result.status ?? 1);
}

if (mode !== 'migrate' && mode !== 'seed') fail(`unknown command "${mode}".\n${USAGE}`);

registerTsLoader(rootDir, fail);
const { createDb } = await import('@/lib/db/client');
const { migrate } = await import('drizzle-orm/node-postgres/migrator');

const url = process.env.DATABASE_URL;
if (!url) fail('DATABASE_URL is not set. Copy .env.example to .env, or export it, and run `npm run db:up`.');

const { db, close } = createDb(url);
try {
  await migrate(db, { migrationsFolder: path.join(rootDir, 'lib/db/migrations') });
  console.log('db: migrations applied');
  if (mode === 'seed') {
    const { createSyntheticPortfolio, DEFAULT_SEED } = await import('@/lib/data/synthetic');
    const { writePortfolio } = await import('@/lib/db/write');
    const functions = args.functions ? args.functions.split(',').map((f) => f.trim()).filter(Boolean) : [];
    const data = createSyntheticPortfolio(DEFAULT_SEED, { functions });
    const started = Date.now();
    await writePortfolio(db, data);
    console.log(`db: wrote ${data.workItems.length} work items, ${data.deliverables.length} deliverables (${Date.now() - started} ms)`);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await close();
}
