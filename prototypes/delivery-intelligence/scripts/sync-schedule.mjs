import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const usage = 'npm run sync:watch\nnpm run sync:due';
function fail(message) {
  console.error(message);
  process.exit(1);
}
let values;
try {
  ({ values } = parseArgs({ options: { once: { type: 'boolean' }, help: { type: 'boolean' } } }));
} catch {
  fail('Invalid argument. Settings come from the environment.\n' + usage);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (existsSync('.env')) process.loadEnvFile('.env');
registerTsLoader(fileURLToPath(new URL('../', import.meta.url)), fail);
const { readJiraEnv } = await import('@/lib/sync/jira/env');
const { JiraError } = await import('@/lib/sync/jira/errors');
const { createJiraClient } = await import('@/lib/sync/jira/client');
const { createRunMeter, readPointsPerHour } = await import('@/lib/sync/jira/budget');
const { readDbConnection } = await import('@/lib/sync/connections');
const { readTimeZone } = await import('@/lib/sync/schedule');
const { BOARD_WARNING, installInterrupt, runTick } = await import('@/lib/sync/watch');
const { JIRA_CONFIG } = await import('@/lib/config/jira');
const { createDb } = await import('@/lib/db/client');

let handle;
try {
  // Every setting is checked before anything connects.
  const env = readJiraEnv();
  const pointsPerHour = readPointsPerHour();
  const timeZone = readTimeZone();
  readDbConnection();
  if (!process.env.DATABASE_URL) fail('DATABASE_URL is required for a database sync.');
  let directory;
  if (process.env.JIRA_SITE_KIND === 'sandbox') {
    const sandbox = await import('@/lib/sync/jira/sandbox-book');
    directory = sandbox.mappedDirectory(sandbox.accountMap(process.env.JIRA_SANDBOX_ACCOUNTS));
  }
  if (!env.boardProjects) console.log(BOARD_WARNING);
  installInterrupt();
  handle = createDb();
  const deps = {
    db: handle.db,
    pool: handle.pool,
    client: createJiraClient({ ...env, meter: createRunMeter() }),
    config: JIRA_CONFIG,
    cloudId: env.cloudId,
    projectKeys: env.projectKeys,
    boardIds: env.boardIds,
    boardProjects: env.boardProjects,
    directory,
    pointsPerHour,
    timeZone,
    now: () => new Date(),
    log: (line) => console.log(line),
  };
  if (values.once) await runTick(deps);
  else
    for (;;) {
      try {
        await runTick(deps);
      } catch {
        // A database that is briefly away does not end the watch.
        console.error(`${new Date().toISOString()} tick failed. Check database connectivity.`);
      }
      await new Promise((resolve) => setTimeout(resolve, 60_000));
    }
} catch (e) {
  console.error(e instanceof JiraError ? e.message : 'Jira sync failed unexpectedly. Check database connectivity and the sync run log.');
  process.exitCode = 1;
} finally {
  await handle?.close();
}
