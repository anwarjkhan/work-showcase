// Runs the browser suite against a database build.
//
//   npm run db:up && npm run e2e:db [-- playwright args]
//
// Sets DATA_SOURCE=db, NEXT_PUBLIC_SECTIONS_PROFILE=sample and APP_CLOCK=demo (so every screen renders as in the
// synthetic run), seeds the database with the synthetic book plus its on-request
// functions (which migrates first), sets SNAPSHOT_ON_REQUEST to those functions, then runs `playwright test --trace off`. Playwright builds
// the app, and the build takes the snapshot. DATABASE_URL comes from the
// environment or .env.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDotEnv } from './data-source-alias.mjs';
import { registerTsLoader } from './ts-loader.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadDotEnv(rootDir);

if (!process.env.DATABASE_URL) {
  console.error('e2e:db: DATABASE_URL is not set. Copy .env.example to .env, or export it, and run `npm run db:up`.');
  process.exit(1);
}

// The synthetic book offers some functions on request. Seed them into the
// database and hold them back in the snapshot, so the app offers them as it does
// in the synthetic build.
registerTsLoader(rootDir, (message) => {
  console.error(`e2e:db: ${message}`);
  process.exit(1);
});
const { SYNTHETIC_LOADABLE_FUNCTIONS } = await import('@/lib/data/synthetic');
const onRequest = SYNTHETIC_LOADABLE_FUNCTIONS.join(',');

// The sample profile shows every section, as the browser suite expects; a db build needs a profile named.
const env = { ...process.env, DATA_SOURCE: 'db', APP_CLOCK: 'demo', NEXT_PUBLIC_SECTIONS_PROFILE: 'sample', SNAPSHOT_ON_REQUEST: onRequest };

function run(label, args) {
  const result = spawnSync(process.execPath, args, { cwd: rootDir, stdio: 'inherit', env });
  if (result.status !== 0) {
    console.error(`e2e:db: ${label} failed.`);
    process.exit(result.status ?? 1);
  }
}

run('db:seed', [path.join(rootDir, 'scripts/db.mjs'), 'seed', '--functions', onRequest]);
run('playwright', [path.join(rootDir, 'node_modules/@playwright/test/cli.js'), 'test', '--trace', 'off', ...process.argv.slice(2)]);
