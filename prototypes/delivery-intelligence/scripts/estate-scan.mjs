import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const usage = 'npm run estate:scan -- --full | --delta | --project KEY [--dry-run] [--json <file>]';
const helpText = (config) => `${usage}

Reads how the Jira projects are set up and compares each with the template. It only reads.

  --full           Every project and every scheme. Run one every week.
  --delta          The project list and scheme assignments, and only the schemes not seen before.
                   It cannot notice an edit inside a scheme it already knows.
  --project KEY    One project (a key in capitals). The result never becomes the current view.
  --dry-run        Checks the settings and lists the requests that may be sent. Calls neither Jira
                   nor the database, and saves nothing.
  --json <file>    Saves the scan result as JSON. The file name must end in .json. Not with --dry-run.
                   Keep it private.
  --help, -h       Shows this text.

Give exactly one of --full, --delta and --project.

Settings come from the environment or from .env, never from the command line:
  JIRA_DISCOVERY_CLOUD_ID, JIRA_DISCOVERY_SCOPES (read: scopes only), and either
  JIRA_DISCOVERY_EMAIL with JIRA_DISCOVERY_API_TOKEN, or JIRA_DISCOVERY_CLIENT_ID with
  JIRA_DISCOVERY_CLIENT_SECRET. A scan also needs DATABASE_URL, and SYNC_DB_CONNECTION must be
  direct (the default) or session-pooler: the scan's lock does not work behind a transaction pooler.

An argument that is not listed above, including a token, is refused, and the command does not repeat
it. But npm prints the command line it runs and the shell keeps it in its history, so a token typed
there must be revoked.

A run sends at most ${config.requestBudget.toLocaleString('en-US')} requests (lib/config/estate-scan.ts). If it stops part-way it
is partial: run the same command within ${config.carryOnDays} days to carry on.
Exit codes: 0 when the scan is complete (or the dry run passes), 1 otherwise.`;
function fail(message) {
  console.error(message);
  process.exit(1);
}
let values;
try {
  ({ values } = parseArgs({
    options: {
      full: { type: 'boolean' },
      delta: { type: 'boolean' },
      project: { type: 'string' },
      'dry-run': { type: 'boolean' },
      json: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  }));
} catch {
  // The argument is not repeated: it may be a secret.
  fail('Invalid argument. Jira credentials must come from the environment.\n' + usage);
}
if (values.help) {
  registerTsLoader(fileURLToPath(new URL('../', import.meta.url)), fail);
  const { ESTATE_SCAN: config } = await import('@/lib/config/estate-scan');
  console.log(helpText(config));
  process.exit(0);
}
const kinds = ['full', 'delta', 'project'].filter((name) => values[name] !== undefined);
if (kinds.length !== 1 || values.json === '') fail(usage);
if (values['dry-run'] && values.json !== undefined) fail('--json is not used with --dry-run: a dry run saves nothing.\n' + usage);
// A file name ends in .json. A token or a key never does, so one given here is refused, and not printed.
if (values.json !== undefined && (!/\.json$/i.test(values.json) || /^(ATATT|ATCTT|eyJ)/.test(basename(values.json)))) fail('--json takes a file name ending in .json. Jira credentials must come from the environment.\n' + usage);
const [kind] = kinds;

if (existsSync('.env')) process.loadEnvFile('.env');
registerTsLoader(fileURLToPath(new URL('../', import.meta.url)), fail);
const { PROJECT_KEY } = await import('@/lib/sync/jira/env');
const { JiraError } = await import('@/lib/sync/jira/errors');
const { readEstateEnv } = await import('@/lib/estate/env');
const { createEstateClient, ESTATE_REQUESTS } = await import('@/lib/estate/client');
const { runScan, isDatabaseFault } = await import('@/lib/estate/scan');
const { assess } = await import('@/lib/estate/assess');
const { ESTATE_SCAN } = await import('@/lib/config/estate-scan');
const { TEMPLATE_VERSION } = await import('@/lib/jira/template');
const { createDb } = await import('@/lib/db/client');
const { readDbConnection } = await import('@/lib/sync/connections');

if (kind === 'project' && !PROJECT_KEY.test(values.project)) fail('--project must be a project key in capitals.\n' + usage);

let handle;
try {
  readDbConnection();
  const env = readEstateEnv();
  if (env.missingScopes.length > 0) console.warn('JIRA_DISCOVERY_SCOPES leaves out scopes the scan uses. What needs them will show as not read:', env.missingScopes.join(', '));
  if (values['dry-run']) {
    console.log(`Dry run of a ${kind} scan against template ${TEMPLATE_VERSION}. Jira is not called and nothing is saved.`);
    console.log(`The settings can be used. At most ${ESTATE_SCAN.requestBudget} requests a run, and only these:`);
    for (const r of ESTATE_REQUESTS) console.log(`  ${r.method} ${r.label}`);
  } else {
    if (!process.env.DATABASE_URL) throw new JiraError('DATABASE_URL is required for an estate scan.');
    handle = createDb();
    const result = await runScan({
      db: handle.db,
      connect: handle.connect,
      site: env.cloudId,
      kind,
      projectKey: values.project,
      templateVersion: TEMPLATE_VERSION,
      requestBudget: ESTATE_SCAN.requestBudget,
      carryOnDays: ESTATE_SCAN.carryOnDays,
      createClient: (beforeRequest) => createEstateClient({ cloudId: env.cloudId, auth: env.auth, beforeRequest }),
      assess,
      log: console.log,
    });
    console.log('Scan', result.runId, result.status);
    console.log(`${result.requests} requests sent, ${result.notRead.length} things not read.`);
    for (const u of result.notRead) console.log(`  ${u.kind} ${u.id}: ${u.reason}`);
    for (const e of result.errors) console.error(e.text);
    if (result.status === 'partial') console.log(`At least ${result.left} things are left to read. Run the same command within ${ESTATE_SCAN.carryOnDays} days to carry on.`);
    if (kind === 'delta') console.log('A delta cannot notice an edit inside a scheme it already knows. A full scan does.');
    if (result.status !== 'complete') process.exitCode = 1;
    if (values.json) {
      try {
        writeFileSync(values.json, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
      } catch {
        console.error('Could not save the JSON report. The scan itself was saved.');
        process.exitCode = 1;
      }
    }
  }
} catch (e) {
  // Nothing of the error itself is printed: a database error can carry the address, the user and the database name.
  if (e instanceof JiraError) console.error(e.message);
  else if (isDatabaseFault(e)) console.error('The database could not be reached, or the connection to it was lost. What was saved stays saved, and the next run carries on from there.');
  else console.error('The estate scan failed unexpectedly. Check that the database can be reached and is migrated.');
  process.exitCode = 1;
} finally {
  await handle?.close().catch(() => undefined);
}
