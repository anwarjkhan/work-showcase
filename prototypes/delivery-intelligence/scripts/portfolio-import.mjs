import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const usage = 'npm run import:portfolio -- <folder> [--confirm-deletions <extract-id>] [--json <file>]';
function fail(message) {
  console.error(message);
  process.exit(1);
}
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { 'confirm-deletions': { type: 'string' }, json: { type: 'string' }, help: { type: 'boolean' } },
});
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (positionals.length !== 1) fail(usage);
if (existsSync('.env')) process.loadEnvFile('.env');
registerTsLoader(root, fail);
const { createDb } = await import('@/lib/db/client');
const { CsvFolderFeed } = await import('@/lib/sync/portfolio/csv-folder-feed');
const { importExtract } = await import('@/lib/sync/portfolio/import');
const { db, close } = createDb();
try {
  const result = await importExtract(db, new CsvFolderFeed(positionals[0]), {
    now: Date.now,
    confirmDeletions: values['confirm-deletions'],
  });
  const byCode = (items) =>
    Object.fromEntries(Object.entries(Object.groupBy(items, (item) => item.code)).map(([key, group]) => [key, group.length]));
  console.log('Run', result.runId, result.status);
  console.log('Counts', result.counts);
  console.log('Errors', byCode(result.errors));
  console.log('Findings', byCode(result.findings));
  if (result.status === 'rejected') console.error(result.errors[0]?.message);
  if (result.status === 'paused') {
    for (const f of result.findings) if (f.refs) console.log(f.message, f.refs);
    console.log('Review the deletions and rerun with --confirm-deletions', result.extractId);
  }
  if (result.status !== 'succeeded') process.exitCode = 1;
  if (values.json) {
    try {
      writeFileSync(values.json, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
    } catch {
      console.error('Could not save the JSON report.');
      process.exitCode = 1;
    }
  }
} catch {
  // The error can hold the statement and its values, so it is not printed.
  console.error('The import failed unexpectedly and changed nothing. Check database connectivity and the sync run log.');
  process.exitCode = 1;
} finally {
  await close();
}
