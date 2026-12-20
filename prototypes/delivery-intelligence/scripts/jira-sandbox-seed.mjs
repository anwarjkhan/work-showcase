import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const usage =
  'npm run jira:sandbox-seed -- --dry-run [--project KEY]\nnpm run jira:sandbox-seed -- --project KEY --confirm-sandbox CLOUD_ID';
class SeedError extends Error {}
function check(ok, message) {
  if (!ok) throw new SeedError(message);
}

/** The only Jira writes. This client is deliberately separate from the sync client.
 * Both modes walk the same operations. Dry mode returns symbolic keys and transitions. */
export async function seedSandbox({
  project,
  dry = false,
  confirmation,
  env = process.env,
  transport = globalThis.fetch,
  log = console.log,
}) {
  check(typeof project === 'string' && /^[A-Z][A-Z0-9]{1,9}$/.test(project), 'Supply a valid project key.');
  if (!dry)
    check(
      env.JIRA_SITE_KIND === 'sandbox' && confirmation && confirmation === env.JIRA_CLOUD_ID,
      'Expected a sandbox site and exact cloud id confirmation.',
    );
  const { sandboxPlan, accountMap } = await import('@/lib/sync/jira/sandbox-book');
  const { JIRA_CONFIG } = await import('@/lib/config/jira');
  const { resolveFieldMap } = await import('@/lib/sync/jira/fields');
  const { readJiraEnv } = await import('@/lib/sync/jira/env');
  const config = dry ? null : readJiraEnv(env);
  check(dry || config.projectKeys.includes(project), 'The project is outside the configured scope.');
  const plan = sandboxPlan(accountMap(env.JIRA_SANDBOX_ACCOUNTS));
  const created = new Map();
  const base = 'https://api.atlassian.com/ex/jira/' + config?.cloudId + '/rest/api/3';
  const get = (key) => {
    const actual = created.get(key);
    check(actual, 'Refusing a reference to an issue outside this seed run.');
    return actual;
  };
  async function request(method, path, body, preview) {
    if (dry) {
      log(JSON.stringify({ method, path: '/rest/api/3' + path, body }));
      return preview;
    }
    const authorization = await config.auth.authorization();
    const response = await transport(base + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      headers: { Authorization: authorization, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (response.status === 400 && path.endsWith('/transitions') && method === 'POST') return false;
    check(response.ok, `Sandbox ${method} ${path} failed (${response.status}). Inspect the project before retrying.`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
  const fields = await request('GET', '/field', undefined, []);
  let map = {};
  if (!dry) {
    const resolved = resolveFieldMap(JIRA_CONFIG, fields);
    check(!resolved.missing.length && !resolved.ambiguous.length, 'The sandbox fields do not match the template.');
    map = resolved.map;
  }
  const translate = (fields) =>
    Object.fromEntries(
      Object.entries(fields).flatMap(([name, value]) => {
        if (dry || ['summary', 'issuetype', 'description', 'labels'].includes(name)) return [[name, value]];
        return map[name] ? [[map[name], value]] : [];
      }),
    );
  const scope = await request(
    'POST',
    '/search/jql',
    { jql: 'project = ' + project, fields: ['id'], maxResults: 1 },
    { issues: [], isLast: true },
  );
  check(
    Array.isArray(scope?.issues) && scope.issues.length === 0 && scope.isLast === true && !scope.nextPageToken,
    'Could not verify an empty project. No issues were created.',
  );
  const actualKeys = new Set();
  for (const item of plan.create) {
    const fields = { ...translate(item.fields), project: { key: project } };
    if (item.parent) fields.parent = { key: get(item.parent) };
    const result = await request('POST', '/issue', { fields }, { key: '<' + item.key + '>' });
    check(
      dry ||
        (typeof result?.key === 'string' && new RegExp('^' + project + '-[1-9][0-9]*$').test(result.key) && !actualKeys.has(result.key)),
      'Create returned a duplicate or invalid issue key. Stopping.',
    );
    created.set(item.key, result.key);
    actualKeys.add(result.key);
    if (!dry) log(item.key + ' created as ' + result.key);
  }
  for (const { key, outcome } of plan.edits) await request('PUT', '/issue/' + get(key), { fields: translate({ outcomeId: get(outcome) }) });
  for (const { type, inward, outward } of plan.links)
    await request('POST', '/issueLink', { type: { name: type }, inwardIssue: { key: get(inward) }, outwardIssue: { key: get(outward) } });
  const blocked = new Set();
  for (const { key, to, fields } of plan.moves) {
    if (blocked.has(key)) continue;
    const path = '/issue/' + get(key) + '/transitions';
    const available = await request('GET', path, undefined, { transitions: [{ id: '<' + to + '>', to: { name: to } }] });
    const choices = available.transitions.filter((t) => t.to?.name === to);
    const extra = translate(fields);
    const id = choices[0]?.id;
    if (
      choices.length !== 1 ||
      (!dry && !/^[0-9]+$/.test(id)) ||
      (await request('POST', path, { transition: { id }, ...(Object.keys(extra).length ? { fields: extra } : {}) })) === false
    ) {
      blocked.add(key);
      log('Manual transition required for ' + get(key) + ' to ' + to + '. Remaining moves on this issue are pending.');
    }
  }
  for (const note of plan.notes) log(note);
  for (const item of plan.manualCases) log(item.id + ' ' + get(item.issue) + ' ' + item.field + ' = ' + JSON.stringify(item.value));
  log((dry ? 'Planned ' : 'Created ') + created.size + ' issues. ' + blocked.size + ' issues need workflow review.');
  return { created, blocked };
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        project: { type: 'string' },
        'dry-run': { type: 'boolean' },
        'confirm-sandbox': { type: 'string' },
        help: { type: 'boolean' },
      },
    }));
  } catch {
    throw new SeedError(usage);
  }
  if (values.help) {
    console.log(usage);
    return;
  }
  const dry = Boolean(values['dry-run']);
  if (!dry && existsSync('.env')) process.loadEnvFile('.env');
  registerTsLoader(fileURLToPath(new URL('../', import.meta.url)), (message) => {
    throw new SeedError(message);
  });
  const { blocked } = await seedSandbox({
    project: values.project ?? (dry ? 'DEMO' : undefined),
    dry,
    confirmation: values['confirm-sandbox'],
  });
  if (blocked.size) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((e) => {
    console.error(e instanceof SeedError ? e.message : 'Sandbox seed stopped. Check settings and inspect any issues already created.');
    process.exitCode = 1;
  });
