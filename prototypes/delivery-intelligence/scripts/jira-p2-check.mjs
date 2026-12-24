// A read-only check for packet 12-13, P2: on a real Jira site, do `ORDER BY id` and `id > N` use the numeric issue
// id, or the issue key? The user runs it against the sandbox; nothing in the app or the tests calls it.
//
//   node scripts/jira-p2-check.mjs --project <KEY> --after <N>
//
// It reads JIRA_CLOUD_ID, JIRA_EMAIL and JIRA_API_TOKEN from .env (or the environment), and sends only
// POST /rest/api/3/search/jql, three times, at most 100 issues each. It writes nothing, to Jira or to disk. The token
// stays inside this process: it is never on a command line. It prints only each issue's id and key.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';

function fail(message) {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({ options: { project: { type: 'string' }, after: { type: 'string' } } });
const project = values.project ?? '';
const after = values.after ?? '';
if (!/^[A-Z][A-Z0-9]{1,9}$/.test(project)) fail('--project must be a Jira project key, such as DEMO.');
if (!/^\d+$/.test(after)) fail('--after must be a whole number: an issue id from the middle of the first list.');

if (existsSync('.env')) process.loadEnvFile('.env');
const { JIRA_CLOUD_ID: cloudId = '', JIRA_EMAIL: email = '', JIRA_API_TOKEN: token = '' } = process.env;
if (!/^[0-9a-f-]{36}$/i.test(cloudId) || !email || !token)
  fail('Set JIRA_CLOUD_ID, JIRA_EMAIL and JIRA_API_TOKEN in .env (API token sign-in) for the sandbox.');

const url = `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3/search/jql`;
const authorization = 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');

async function search(title, jql) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, fields: ['key'], maxResults: 100 }),
    redirect: 'error',
  });
  console.log(`\n${title}\n  ${jql}`);
  if (!res.ok) {
    // The body is not printed: it may echo the query or name an issue.
    console.log(`  Jira answered ${res.status}.`);
    return;
  }
  const body = await res.json();
  const issues = Array.isArray(body.issues) ? body.issues : [];
  for (const issue of issues) console.log(`  ${issue.id} ${issue.key}`);
  console.log(`  (${issues.length} issues${body.nextPageToken ? ', more follow: use a smaller project' : ''})`);
}

await search('1. Ordered by id', `project = "${project}" ORDER BY id ASC`);
await search(`2. Ids above ${after}`, `project = "${project}" AND id > ${after} ORDER BY id ASC`);
await search('3. Ids above 9', `project = "${project}" AND id > 9 ORDER BY id ASC`);
