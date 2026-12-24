// A Jira run in a process of its own, for the tests that kill it (L05, L06). Tests only.
//
//   DATABASE_URL      the scratch database
//   CHILD_HANG        `fetch`: say FETCHING on standard output and never answer the field list
//                     anything else: run to the end and say DONE with the status
//   CHILD_PROJECTS    comma-separated project keys, default DEMO
//   CHILD_SIGNAL      `1`: handle signals as the commands do, and raise SIGINT when a line arrives on standard input
//                     (Windows cannot send one from outside)
//
// The run is a backfill over the fixture book with a fake Jira. Nothing here reaches a network.
import { fileURLToPath } from 'node:url';
import { registerTsLoader } from '../../../scripts/ts-loader.mjs';

registerTsLoader(fileURLToPath(new URL('../../../', import.meta.url)), (message) => {
  console.error(message);
  process.exit(2);
});
const { createDb } = await import('@/lib/db/client');
const { JIRA_CONFIG } = await import('@/lib/config/jira');
const { runJiraSync } = await import('@/lib/sync/jira/run');
const { fakeJira, CLOUD_ID } = await import('@/lib/sync/jira/test-fake');
const { sandboxDirectory } = await import('@/lib/sync/jira/sandbox-book');

const hang = process.env.CHILD_HANG === 'fetch';
if (process.env.CHILD_SIGNAL === '1') {
  const { installInterrupt } = await import('@/lib/sync/watch');
  installInterrupt();
  process.stdin.once('data', () => process.emit('SIGINT'));
}
const { client } = fakeJira({
  before: async (kind) => {
    if (hang && kind === 'field') {
      console.log('FETCHING');
      await new Promise(() => {});
    }
  },
});
const handle = createDb(process.env.DATABASE_URL);
const result = await runJiraSync({
  pointsPerHour: 100_000,
  client,
  cloudId: CLOUD_ID,
  config: JIRA_CONFIG,
  projectKeys: (process.env.CHILD_PROJECTS ?? 'DEMO').split(','),
  boardIds: [42],
  directory: sandboxDirectory,
  now: Date.now,
  pool: handle.pool,
  mode: 'backfill',
});
console.log('DONE', result.status);
await handle.close();
