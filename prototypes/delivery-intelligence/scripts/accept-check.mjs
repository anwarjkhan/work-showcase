// The acceptance check (packet 15, task 15.1): reads Jira and the PTS extract again, compares them with the database
// and writes every difference to a JSON file outside the repository. It only reads; the only rows it writes are its
// own budget reservations. The console shows totals only, never a field value.
//
//   npm run accept:check -- --extract <folder> --json <file> [--seed <text>] [--all]
//
// Exit code 0 for pass, 2 for pass with exceptions, 1 for anything else.
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const appRoot = fileURLToPath(new URL('../', import.meta.url));
const usage = 'npm run accept:check -- --extract <folder> --json <file> [--seed <text>] [--all]';
function fail(message) {
  console.error(message);
  process.exit(1);
}
let values;
try {
  ({ values } = parseArgs({
    options: { extract: { type: 'string' }, json: { type: 'string' }, seed: { type: 'string' }, all: { type: 'boolean' }, help: { type: 'boolean' } },
  }));
} catch {
  fail('Invalid argument. Jira credentials must come from the environment.\n' + usage);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (!values.extract || !values.json) fail(usage);
if (values.seed !== undefined && !values.seed.trim()) fail('--seed needs a text.');
if (existsSync('.env')) process.loadEnvFile('.env');
registerTsLoader(appRoot, fail);
const { readPointsPerHour } = await import('@/lib/sync/jira/budget');
const { JiraError } = await import('@/lib/sync/jira/errors');
// As every Jira command: no budget, no request.
try {
  readPointsPerHour();
} catch (e) {
  fail(e instanceof JiraError ? e.message : 'JIRA_POINTS_PER_HOUR is not valid.');
}
const { gitRoot, jsonRefusal } = await import('@/lib/acceptance/paths');
const refusal = jsonRefusal(values.json, gitRoot(appRoot) ?? appRoot);
if (refusal) fail(refusal);
if (!process.env.DATABASE_URL) fail('DATABASE_URL is required.');
const { readJiraEnv } = await import('@/lib/sync/jira/env');
const { createJiraClient } = await import('@/lib/sync/jira/client');
const { createRunMeter } = await import('@/lib/sync/jira/budget');
const { createDb } = await import('@/lib/db/client');
const { runAcceptance } = await import('@/lib/acceptance/check');
const { exitCode } = await import('@/lib/acceptance/rules');
const { AcceptanceStop } = await import('@/lib/acceptance/types');

let handle;
try {
  const env = readJiraEnv();
  handle = createDb();
  const output = await runAcceptance({
    client: createJiraClient({ ...env, meter: createRunMeter() }),
    pool: handle.pool,
    cloudId: env.cloudId,
    projectKeys: env.projectKeys,
    extractFolder: values.extract,
    env: process.env,
    seed: values.seed,
    all: values.all ?? false,
  });
  // `wx`: never over a file that appeared since the check above.
  writeFileSync(values.json, JSON.stringify(output, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  const different = output.counts.filter((c) => c.state === 'different').length;
  console.log('Result:', output.result);
  console.log('Seed:', output.seed);
  console.log('Records compared:', output.totals.records, ' Fields compared:', output.totals.fieldsCompared, ' Different:', output.totals.different);
  console.log('Counts:', output.counts.length, ' different:', different);
  console.log(
    'Left out on purpose:', output.leftOut.length,
    ' Changed since the sync:', output.changedSince.length,
    ' Not checked:', output.notChecked.length,
    ' Deferred:', output.deferred.length,
    ' Not applicable:', output.notApplicable.length,
  );
  process.exitCode = exitCode(output.result);
} catch (e) {
  console.error(e instanceof AcceptanceStop || e instanceof JiraError ? e.message : 'The acceptance check failed unexpectedly. Nothing was written.');
  process.exitCode = 1;
} finally {
  await handle?.close();
}
