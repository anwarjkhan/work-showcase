// A read-only check for packet 12-13, P2: on a real Jira site, do `ORDER BY id` and `id > N` use the numeric issue
// id, or the issue key? The user runs it against the sandbox; nothing in the app or the tests calls it.
//
//   node scripts/jira-p2-check.mjs --project <KEY> --after <N>
//
// It reads JIRA_CLOUD_ID and the API token sign-in (JIRA_EMAIL and JIRA_API_TOKEN, with JIRA_AUTH unset or api-token)
// from .env (or the environment), and sends only POST /rest/api/3/search/jql, three times, at most 100 issues each. It
// writes nothing, to Jira or to disk. The token stays inside this process: it is never on a command line. It prints
// only each issue's id and key.
//
// Sign-in, the checks on the variables and the request itself are the app's own (review 2.2b, S2): `env.ts` reads and
// checks the variables as the sync does, `auth.ts` builds the header, and the shared transport sends the request with
// a time limit, no redirects and only this one request on its list. Any failure is a plain sentence, never a stack.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

function fail(message) {
  console.error(message);
  process.exit(1);
}

let values;
try {
  ({ values } = parseArgs({ options: { project: { type: 'string' }, after: { type: 'string' } } }));
} catch {
  fail('Usage: node scripts/jira-p2-check.mjs --project <KEY> --after <N>');
}
const project = values.project ?? '';
const after = values.after ?? '';
if (!/^[A-Z][A-Z0-9]{1,9}$/.test(project)) fail('--project must be a Jira project key, such as DEMO.');
if (!/^\d+$/.test(after)) fail('--after must be a whole number: an issue id from the middle of the first list.');

/** One request, response body included, may take this long. */
const TIME_LIMIT_MS = 30_000;
const SEARCH = { method: 'POST', label: 'POST /rest/api/3/search/jql', pattern: /^\/rest\/api\/3\/search\/jql$/ };

/** Loaded with the app's modules; until then, nothing thrown is known to hold fixed text. */
let JiraError = null;
try {
  if (existsSync('.env')) process.loadEnvFile('.env');
  registerTsLoader(fileURLToPath(new URL('../', import.meta.url)), fail);
  const { envReader, readSignIn, UUID } = await import('@/lib/sync/jira/env');
  ({ JiraError } = await import('@/lib/sync/jira/errors'));
  const { createJiraTransport } = await import('@/lib/sync/jira/transport');

  // The sync's own reading of the variables: trimmed, checked, and naming variables, never values.
  const problems = [];
  const { read, required } = envReader(process.env, problems);
  const cloudId = required('JIRA_CLOUD_ID', (v) => UUID.test(v), 'it must be a UUID');
  const makeAuth = readSignIn(read, required, 'JIRA', problems);
  if (problems.length > 0 || !makeAuth) fail(`The Jira environment cannot be used: ${problems.join('; ')}.`);
  const auth = makeAuth();
  // Client credentials would first ask the token endpoint, a fourth request this check does not make.
  if (auth.kind !== 'api-token') fail('This check supports API token sign-in only: set JIRA_AUTH=api-token, JIRA_EMAIL and JIRA_API_TOKEN.');

  const transport = createJiraTransport({ cloudId, auth, maxTries: 1, timeoutMs: TIME_LIMIT_MS }, [SEARCH]);

  async function search(title, jql) {
    console.log(`\n${title}\n  ${jql}`);
    let body;
    try {
      body = await transport.request({ method: 'POST', path: '/rest/api/3/search/jql', body: { jql, fields: ['key'], maxResults: 100 } });
    } catch (e) {
      // The transport's messages hold the method, the path and the status only: never the body, which may echo the query.
      console.log(`  ${e instanceof JiraError ? e.message : 'The search failed.'}`);
      return;
    }
    const issues = Array.isArray(body?.issues) ? body.issues : [];
    for (const issue of issues) console.log(`  ${String(issue?.id)} ${String(issue?.key)}`);
    console.log(`  (${issues.length} issues${body?.nextPageToken ? ', more follow: use a smaller project' : ''})`);
  }

  await search('1. Ordered by id', `project = "${project}" ORDER BY id ASC`);
  await search(`2. Ids above ${after}`, `project = "${project}" AND id > ${after} ORDER BY id ASC`);
  await search('3. Ids above 9', `project = "${project}" AND id > 9 ORDER BY id ASC`);
} catch (e) {
  // Only a JiraError's message is fixed text: anything else may quote a value, so it gets a sentence of its own.
  fail(JiraError && e instanceof JiraError ? e.message : 'The check failed unexpectedly. Nothing was written.');
}
