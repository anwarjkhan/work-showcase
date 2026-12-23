import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const usage =
  'npm run sync:held\nnpm run sync:held -- --release <deliverable ref> <stage id> <slot> --by <person id> --reason "<text>"';
function fail(message) {
  console.error(message);
  process.exit(1);
}
let values, positionals;
try {
  ({ values, positionals } = parseArgs({
    allowPositionals: true,
    options: { release: { type: 'string' }, by: { type: 'string' }, reason: { type: 'string' }, help: { type: 'boolean' } },
  }));
} catch {
  fail('Invalid argument.\n' + usage);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
const releasing = values.release !== undefined;
// All three options are required to release, and none of them is used to list.
if (releasing ? positionals.length !== 2 || values.by === undefined || values.reason === undefined : positionals.length || values.by !== undefined || values.reason !== undefined)
  fail(usage);
if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.DATABASE_URL) fail('DATABASE_URL is required.');
registerTsLoader(root, fail);
const { createDb } = await import('@/lib/db/client');
const { listHolds, releaseHold, HoldRefused, RELEASED } = await import('@/lib/sync/jira/held');
let handle;
try {
  handle = createDb();
  if (!releasing) {
    const holds = await listHolds(handle.db);
    if (!holds.length) console.log('No slot is held.');
    for (const h of holds) console.log([h.deliverableRef ?? '(deliverable not loaded)', h.stageId, h.slot, h.ceiling, 'since ' + h.since].join('  '));
  } else {
    const basis = await releaseHold(handle.db, {
      deliverableRef: values.release,
      stageId: positionals[0],
      slot: positionals[1],
      by: values.by,
      reason: values.reason,
      at: new Date().toISOString(),
      productOwner: process.env.SYNC_PRODUCT_OWNER || undefined,
    });
    console.log(RELEASED, basis === 'product-owner' ? '(as the product owner that SYNC_PRODUCT_OWNER names for this command)' : "(as the deliverable's product manager)");
  }
} catch (e) {
  console.error(e instanceof HoldRefused ? 'Refused. ' + e.message : 'sync:held failed unexpectedly. Check database connectivity.');
  process.exitCode = 1;
} finally {
  await handle?.close();
}
