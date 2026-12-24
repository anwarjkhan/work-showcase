import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const usage =
  'npm run sync:jira -- --mode backfill|incremental|reconcile [--project <key>] [--yes] [--confirm-deletions <paused-run-id>] [--json <file>]\nnpm run sync:jira:dry -- [--json <file>]';
function fail(message) {
  console.error(message);
  process.exit(1);
}
let values;
try {
  ({ values } = parseArgs({
    options: {
      mode: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'confirm-deletions': { type: 'string' },
      project: { type: 'string' },
      yes: { type: 'boolean' },
      json: { type: 'string' },
      help: { type: 'boolean' },
    },
  }));
} catch {
  fail('Invalid argument. Jira credentials must come from the environment.\n' + usage);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
const dry = values['dry-run'],
  mode = values.mode,
  confirmDeletions = values['confirm-deletions'];
if (
  (dry ? mode !== undefined : !['backfill', 'incremental', 'reconcile'].includes(mode)) ||
  (confirmDeletions !== undefined && (!confirmDeletions || dry))
)
  fail(usage);
if (existsSync('.env')) process.loadEnvFile('.env');
registerTsLoader(fileURLToPath(new URL('../', import.meta.url)), fail);
const { readJiraEnv } = await import('@/lib/sync/jira/env');
const { JiraError } = await import('@/lib/sync/jira/errors');
const { createJiraClient } = await import('@/lib/sync/jira/client');
const { JIRA_CONFIG } = await import('@/lib/config/jira');
const { runJiraSync, dryRunJira } = await import('@/lib/sync/jira/run');
const { createDb } = await import('@/lib/db/client');
const { createRunMeter, readPointsPerHour } = await import('@/lib/sync/jira/budget');
const { backfillWarning, loadedProjects } = await import('@/lib/sync/jira/backfill');
const byCode = (items) =>
  Object.fromEntries(Object.entries(Object.groupBy(items, (item) => item.code)).map(([code, list]) => [code, list.length]));
let handle;
try {
  const env = readJiraEnv();
  const pointsPerHour = readPointsPerHour();
  if (values.project !== undefined && (dry || !env.projectKeys.includes(values.project))) fail('--project is not one of JIRA_PROJECT_KEYS.');
  let directory;
  if (process.env.JIRA_SITE_KIND === 'sandbox') {
    const sandbox = await import('@/lib/sync/jira/sandbox-book');
    directory = sandbox.mappedDirectory(sandbox.accountMap(process.env.JIRA_SANDBOX_ACCOUNTS));
  }
  const options = {
    client: createJiraClient({ ...env, meter: createRunMeter() }),
    pointsPerHour,
    boardProjects: env.boardProjects,
    cloudId: env.cloudId,
    projectKeys: values.project ? [values.project] : env.projectKeys,
    // The restricted query covers every configured project, so a link into another project is found too (13.1).
    allProjectKeys: env.projectKeys,
    boardIds: env.boardIds,
    directory,
    config: JIRA_CONFIG,
    now: Date.now,
  };
  if (!dry && !process.env.DATABASE_URL) fail('DATABASE_URL is required for a database sync.');
  // A dry run with a database records its points in the ledger; without one it is not recorded.
  if (!dry || process.env.DATABASE_URL) handle = createDb();
  // A full backfill of a loaded project stops its other syncs until it ends (packet 12, 4.3).
  if (mode === 'backfill' && !confirmDeletions && !values.yes) {
    const loaded = await loadedProjects(handle.db, options.projectKeys);
    if (loaded.length) {
      await handle.close();
      fail(backfillWarning(loaded));
    }
  }
  if (dry && !handle) console.log("This dry run's use of Jira is not recorded.");
  const result = dry ? await dryRunJira({ ...options, pool: handle?.pool }) : await runJiraSync({ ...options, pool: handle.pool, mode, confirmDeletions });
  console.log(dry ? 'Dry run' : 'Run', result.runId, result.status);
  console.log('Counts', result.counts);
  console.log('Errors', byCode(result.errors));
  console.log('Findings', byCode(result.findings));
  if (result.status === 'failed') for (const e of result.errors) console.error(e.message);
  // Each record that goes with another is named under it.
  const show = (f) => {
    console.log(f.message, f.issueKeys?.join(', ') ?? '');
    for (const d of f.dependents ?? []) console.log(`  with ${d.ofKey}, ${d.table}:`, d.issueKeys.join(', '));
  };
  if (result.status === 'paused') {
    for (const f of result.findings) if (['deletions', 'retirements', 'key-reused', 'records-orphaned', 'confirmation-differs'].includes(f.code)) show(f);
    console.log(`Review these issues before rerunning --mode ${mode}${values.project ? ' --project ' + values.project : ''} with --confirm-deletions`, result.runId);
  }
  if (result.status === 'succeeded')
    for (const f of result.findings)
      if (['deletions', 'retirements', 'key-reused', 'records-orphaned', 'records-retired', 'deliverable-retired', 'sprints-empty'].includes(f.code)) show(f);
  // Another run holds a project of this one: nothing ran and nothing was written.
  if (result.status === 'refused') console.error(result.message ?? `Another Jira sync is running for ${result.project}. Nothing was run.`);
  if (result.status !== 'succeeded') process.exitCode = 1;
  if (values.json) {
    try {
      writeFileSync(values.json, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
    } catch {
      console.error('Could not save the JSON report.');
      process.exitCode = 1;
    }
  }
} catch (e) {
  console.error(e instanceof JiraError ? e.message : 'Jira sync failed unexpectedly. Check database connectivity and the sync run log.');
  process.exitCode = 1;
} finally {
  await handle?.close();
}
