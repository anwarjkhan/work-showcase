import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { seedSandbox } from '@/scripts/jira-sandbox-seed.mjs';
import { fields } from './fixtures';
import { expectedFile, liveBook, manualCases, sandboxPlan, byCode } from './sandbox-book';
import expected from './sandbox-book.expected.json';

const env = {
  JIRA_CLOUD_ID: '00000000-0000-0000-0000-000000000001',
  JIRA_SITE_KIND: 'sandbox',
  JIRA_PROJECT_KEYS: 'TEST',
  JIRA_BOARD_IDS: '42',
  JIRA_AUTH: 'api-token',
  JIRA_API_TOKEN: 'example-only',
  JIRA_EMAIL: 'test@example.com',
  JIRA_POINTS_PER_HOUR: '100000',
};
const SITE = 'sandbox.example.com';
const BASE = 'https://api.atlassian.com/ex/jira/' + env.JIRA_CLOUD_ID + '/rest/api/3';
const options = { project: 'TEST', confirmation: env.JIRA_CLOUD_ID, site: SITE, env, log: () => {}, sleep: async () => {} };
const info = () => Response.json({ baseUrl: 'https://' + SITE });
const emptyProject = () => Response.json({ issues: [], isLast: true });
/** Answers the three checks before the first write, then whatever `writes` gives. */
function site(writes: (call: { method: string; path: string; body: Record<string, never> }) => Response | Promise<Response>) {
  const sent: string[] = [];
  const transport: typeof fetch = async (url, init) => {
    // The credential must only ever go to this host, for this site.
    expect(String(url).startsWith(BASE + '/')).toBe(true);
    const path = String(url).slice(BASE.length);
    if (path === '/serverInfo') return info();
    if (path === '/field') return Response.json(fields);
    if (path === '/search/jql') return emptyProject();
    sent.push(init!.method + ' ' + path);
    return writes({ method: init!.method!, path, body: JSON.parse(String(init!.body ?? '{}')) });
  };
  return { transport, sent };
}
it('keeps expected counts, manual cases, errors and findings tied to the normaliser', () => {
  expect(expectedFile()).toEqual(expected);
  const plan = sandboxPlan();
  expect(plan.create).toHaveLength(65);
  expect(plan.create.some((c) => c.fields.points === -1 || c.fields.deliverableId === 'td-1004')).toBe(false);
  expect(plan.moves.filter((m) => m.key === 'DEMO-8').map((m) => m.to)).toEqual([
    'Design & Specifications',
    'Risk, Control & Compliance Reviews',
  ]);
  expect(plan.links).toHaveLength(10);
  // The evidence evidences the story, not the other way round. Nothing in the normaliser would notice.
  expect(plan.links).toContainEqual({ type: 'Evidences', inward: 'DEMO-80', outward: 'DEMO-20' });
  expect(plan.links).toContainEqual({ type: 'Provides', inward: 'DEMO-3', outward: 'DEMO-100' });
});
it('previews every operation offline without environment or credentials', async () => {
  const transport = vi.fn<typeof fetch>();
  const lines: string[] = [];
  await seedSandbox({ project: 'TEST', dry: true, env: {}, transport, log: (s) => lines.push(s) });
  expect(transport).not.toHaveBeenCalled();
  expect(lines.filter((s) => s.includes('"/rest/api/3/issue"'))).toHaveLength(65);
  expect(lines.some((s) => s.startsWith('N02 '))).toBe(true);
  expect(lines.some((s) => s.startsWith('N08 '))).toBe(true);
});
it('requires both fences, scope, and an unambiguously empty project before writes', async () => {
  const transport = vi.fn<typeof fetch>();
  for (const change of [
    { confirmation: '' },
    { confirmation: 'wrong' },
    { confirmation: undefined },
    { env: { ...env, JIRA_SITE_KIND: 'production' } },
    { env: { ...env, JIRA_SITE_KIND: 'sandbox-production' } },
    { site: undefined },
    { site: 'https://' + SITE },
    { project: 'OTHER' },
    { project: 'TEST/..' },
  ])
    await expect(seedSandbox({ ...options, ...change, transport })).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  for (const response of [
    { issues: [{ id: '1' }], isLast: true },
    { issues: [] },
    { issues: [], isLast: false },
    { issues: [], isLast: true, nextPageToken: 'next' },
  ]) {
    transport.mockResolvedValueOnce(info()).mockResolvedValueOnce(Response.json(fields)).mockResolvedValueOnce(Response.json(response));
    await expect(seedSandbox({ ...options, transport })).rejects.toThrow('empty project');
  }
  expect(transport).toHaveBeenCalledTimes(12);
  for (const [url, init] of transport.mock.calls.filter(([u]) => String(u).includes('/search/'))) {
    expect(url).toBe(BASE + '/search/jql');
    expect(JSON.parse(String(init!.body))).toEqual({ jql: 'project = "TEST"', fields: ['id'], maxResults: 1 });
  }
});
it('uses only the allowed endpoints and real keys issued during this run, even for links and parents', async () => {
  const calls = new Set<string>(),
    created = new Set<string>();
  const moves = [...sandboxPlan().moves];
  const transport: typeof fetch = async (url, init) => {
    expect(String(url).startsWith(BASE + '/')).toBe(true);
    const path = String(url).slice(BASE.length);
    if (path === '/serverInfo') return info();
    const method = init!.method;
    const body = JSON.parse(String(init!.body ?? '{}'));
    expect(init!.redirect).toBe('error');
    calls.add(method + ' ' + path.replace(/TEST-\d+/, 'KEY'));
    if (path === '/field') return Response.json(fields);
    if (path === '/search/jql') return Response.json({ issues: [], isLast: true });
    if (path === '/issue') {
      expect(body.fields.project.key).toBe('TEST');
      if (body.fields.parent) expect(created.has(body.fields.parent.key)).toBe(true);
      const key = 'TEST-' + (created.size + 501);
      created.add(key);
      return Response.json({ key }, { status: 201 });
    }
    if (path === '/issueLink') {
      for (const end of ['inwardIssue', 'outwardIssue']) expect(created.has(body[end].key)).toBe(true);
      return new Response(null, { status: 201 });
    }
    expect(created.has(path.split('/')[2]!)).toBe(true);
    if (method === 'PUT') expect(created.has(body.fields.customfield_10101)).toBe(true);
    if (method === 'GET') return Response.json({ transitions: [{ id: '31', to: { name: moves.shift()!.to } }] });
    if (method === 'POST') expect(body.transition.id).toBe('31');
    return new Response(null, { status: 204 });
  };
  const result = await seedSandbox({ ...options, transport });
  expect(result.created.size).toBe(65);
  expect(moves).toHaveLength(0);
  expect([...calls].sort()).toEqual(
    [
      'GET /field',
      'POST /search/jql',
      'POST /issue',
      'PUT /issue/KEY',
      'POST /issueLink',
      'GET /issue/KEY/transitions',
      'POST /issue/KEY/transitions',
    ].sort(),
  );
});
it('stops on a foreign create response before referencing it', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(info())
    .mockResolvedValueOnce(Response.json(fields))
    .mockResolvedValueOnce(emptyProject())
    .mockResolvedValueOnce(Response.json({ key: 'OTHER-9' }));
  await expect(seedSandbox({ ...options, transport })).rejects.toThrow('invalid issue key');
  expect(transport).toHaveBeenCalledTimes(4);
});
it('stops before reading or writing anything when the cloud id belongs to another site', async () => {
  for (const answer of [{ baseUrl: 'https://production.example.com' }, {}, { baseUrl: 'not a url' }]) {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json(answer));
    await expect(seedSandbox({ ...options, transport })).rejects.toThrow('does not belong to the confirmed site');
    expect(transport).toHaveBeenCalledTimes(1);
  }
});
it('stops before writing when the fields do not match the template', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(info()).mockResolvedValueOnce(Response.json(fields.slice(0, 5)));
  await expect(seedSandbox({ ...options, transport })).rejects.toThrow('do not match the template');
  expect(transport).toHaveBeenCalledTimes(2);
});
it('never repeats a create whose result is not known, and says which issue it was', async () => {
  for (const answer of [() => Promise.reject(new TypeError('cut with secret-sentinel')), () => new Response('<html>')]) {
    let count = 0;
    const { transport, sent } = site(() => (++count === 3 ? answer() : Response.json({ key: 'TEST-' + count })));
    const error = await seedSandbox({ ...options, transport }).catch((e: Error) => e);
    expect((error as Error).message).toContain('may or may not have acted');
    expect((error as Error).message).toContain(sandboxPlan().create[2]!.key);
    expect((error as Error).message).not.toContain('secret-sentinel');
    expect(sent).toHaveLength(3);
  }
});
it('stops at the first refused create', async () => {
  for (const status of [400, 403, 500, 503]) {
    const { transport, sent } = site(() => new Response('{}', { status }));
    await expect(seedSandbox({ ...options, transport })).rejects.toThrow('failed (' + status + ')');
    expect(sent).toEqual(['POST /issue']);
  }
});
it('stops when Jira returns a key twice', async () => {
  const { transport, sent } = site(() => Response.json({ key: 'TEST-1' }));
  await expect(seedSandbox({ ...options, transport })).rejects.toThrow('duplicate');
  expect(sent).toHaveLength(2);
});
it('waits and sends again only after a 429, and gives up after four tries or a long wait', async () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => void waits.push(ms);
  const four = site(() => new Response('', { status: 429, headers: { 'retry-after': '7' } }));
  await expect(seedSandbox({ ...options, sleep, transport: four.transport })).rejects.toThrow('failed (429)');
  expect(four.sent).toHaveLength(4);
  expect(waits).toEqual([7000, 7000, 7000]);
  const long = site(() => new Response('', { status: 429, headers: { 'retry-after': '3600' } }));
  await expect(seedSandbox({ ...options, sleep, transport: long.transport })).rejects.toThrow('failed (429)');
  expect(long.sent).toHaveLength(1);
});
it('edits and moves the right issues, leaves out unmapped people, and skips the rest of a blocked issue', async () => {
  const plan = sandboxPlan();
  const real = new Map<string, string>();
  const puts: string[][] = [];
  const asked: string[] = [];
  const lines: string[] = [];
  const first = plan.moves.find((m) => plan.moves.filter((n) => n.key === m.key).length > 1)!.key;
  const { transport } = site(({ method, path, body }) => {
    if (path === '/issue') {
      const item = plan.create[real.size]!;
      real.set(item.key, 'TEST-' + (real.size + 1));
      expect(JSON.stringify(body)).not.toContain('accountId');
      return Response.json({ key: real.get(item.key) });
    }
    if (path === '/issueLink') return new Response(null, { status: 201 });
    const key = path.split('/')[2]!;
    if (method === 'PUT') {
      puts.push([key, body.fields!['customfield_10101']]);
      return new Response(null, { status: 204 });
    }
    if (method === 'GET') {
      asked.push(key);
      return Response.json({ transitions: plan.moves.map((m) => m.to).filter((v, i, all) => all.indexOf(v) === i).map((name, i) => ({ id: String(i + 1), to: { name } })) });
    }
    return new Response(null, { status: key === real.get(first) ? 400 : 204 });
  });
  const result = await seedSandbox({ ...options, transport, log: (s) => lines.push(s) });
  expect(puts).toEqual(plan.edits.map((e) => [real.get(e.key), real.get(e.outcome)]));
  expect([...result.blocked]).toEqual([first]);
  expect(asked.filter((k) => k === real.get(first))).toHaveLength(1);
  expect(asked).toHaveLength(plan.moves.filter((m) => m.key !== first).length + 1);
  expect(lines.some((l) => l.startsWith('Manual transition required for ' + real.get(first)))).toBe(true);
});
it('moves nothing when two transitions lead to one status, because it cannot tell which is meant', async () => {
  const moved: string[] = [];
  let made = 0;
  const { transport } = site(({ method, path }) => {
    if (path === '/issue') return Response.json({ key: 'TEST-' + ++made });
    if (method !== 'GET') {
      if (path.endsWith('/transitions')) moved.push(path);
      return new Response(null, { status: 204 });
    }
    const names = [...new Set(sandboxPlan().moves.map((m) => m.to))];
    return Response.json({ transitions: [...names, ...names].map((name, i) => ({ id: String(i + 1), to: { name } })) });
  });
  const result = await seedSandbox({ ...options, transport, log: () => undefined });
  expect(moved).toEqual([]);
  expect(result.blocked.size).toBe(new Set(sandboxPlan().moves.map((m) => m.key)).size);
});
it('never shows the sign-in when Jira refuses or does not answer', async () => {
  for (const answer of [() => new Response('no', { status: 403 }), () => Promise.reject(new Error('Basic x'))]) {
    const { transport } = site(answer);
    const error = await seedSandbox({ ...options, transport, log: () => undefined }).then(() => '', (e: Error) => e.message);
    expect(error).toContain('Sandbox POST /issue');
    expect(error).not.toMatch(/Basic|Bearer/);
  }
});
it('creates every issue in the plan before anything refers to it', () => {
  const { create, edits, links, moves, manualCases: cases } = sandboxPlan();
  const made = new Set<string>();
  for (const item of create) {
    if (item.parent) expect(made.has(item.parent)).toBe(true);
    expect(made.has(item.key)).toBe(false);
    made.add(item.key);
  }
  const used = [
    ...edits.flatMap((e) => [e.key, e.outcome]),
    ...links.flatMap((l) => [l.inward, l.outward]),
    ...moves.map((m) => m.key),
    ...cases.map((c) => c.issue),
  ];
  expect(used.filter((key) => !made.has(key))).toEqual([]);
});
it('the command gives one plain line for an unexpected error, with no value or stack', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'seed-'));
  try {
    const run = spawnSync(process.execPath, [join(process.cwd(), 'scripts/jira-sandbox-seed.mjs'), '--dry-run'], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, JIRA_SANDBOX_ACCOUNTS: 'private-account-id' },
    });
    expect(run.status).toBe(1);
    expect(run.stderr.trim()).toBe('Sandbox seed stopped. Check settings and inspect any issues already created.');
  } finally {
    rmSync(cwd, { recursive: true });
  }
});
it('works out the live baseline from the seed plan, not from the fixtures', () => {
  const live = liveBook();
  expect(live.counts.workItem).toBeGreaterThan(0);
  expect(live).not.toEqual(expected.offline);
  // A case with an effect changes the book when it is not set.
  for (const m of manualCases) expect(expected.manualEffects[m.id as 'N02'].length > 0, m.id).toBe(!m.offline);
});
it('the command never confirms itself and reports a bad setting by name only', () => {
  const run = (args: string[], extra: Record<string, string> = {}) =>
    spawnSync(process.execPath, ['--import', 'data:text/javascript,globalThis.fetch=()=>{console.error("NETWORK");throw new Error("network")}', 'scripts/jira-sandbox-seed.mjs', ...args], {
      encoding: 'utf8',
      env: { ...process.env, ...env, JIRA_SANDBOX_ACCOUNTS: '', ...extra },
    });
  const bare = run(['--project', 'TEST', '--confirm-site', SITE]);
  expect(bare.status).toBe(1);
  expect(bare.stderr).toContain('exact cloud id confirmation');
  expect(bare.stderr).not.toContain('NETWORK');
  const bad = run(['--project', 'TEST', '--confirm-sandbox', 'secret-sentinel', '--confirm-site', SITE], { JIRA_CLOUD_ID: 'secret-sentinel' });
  expect(bad.status).toBe(1);
  expect(bad.stderr).toContain('JIRA_CLOUD_ID');
  expect(bad.stderr).not.toContain('secret-sentinel');
}, 20000);
it('the importer reports a database failure without rows, SQL or its connection text', () => {
  const run = spawnSync(process.execPath, ['scripts/portfolio-import.mjs', 'lib/sync/portfolio/fixtures/pts-20261126-1730'], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: 'postgres://u:secret-sentinel@127.0.0.1:1/none' },
  });
  expect(run.status).toBe(1);
  expect(run.stderr.trim()).toBe('Portfolio import failed unexpectedly. Check database connectivity and the sync run log.');
  const bad = spawnSync(process.execPath, ['scripts/portfolio-import.mjs', '--token', 'secret-sentinel'], { encoding: 'utf8' });
  expect(bad.status).toBe(1);
  expect(bad.stderr).not.toContain('secret-sentinel');
}, 20000);

it('refuses token arguments without repeating their value', () => {
  for (const script of ['jira-sync', 'jira-sandbox-seed']) {
    const run = spawnSync(process.execPath, ['scripts/' + script + '.mjs', '--token', 'secret-sentinel'], { encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).not.toContain('secret-sentinel');
  }
});

// Replace fetch before the CLI loads, so this also exercises the plain Node loader and argument parsing.
it('runs sync:jira:dry without a database and prints the same summary as its JSON file', () => {
  const preload = `import {readFileSync} from 'node:fs';
 globalThis.fetch=async (url,init)=>{
 const path=new URL(url).pathname;
 const next=JSON.parse(init.body??'{}').nextPageToken;
 const fixture=name=>JSON.parse(readFileSync('lib/sync/jira/fixtures/'+name+'.json','utf8'));
 if(path.endsWith('/bulkfetch'))return Response.json(fixture('changelogs').pages[next?1:0]);
 if(path.endsWith('/bulk'))return Response.json(fixture('users').response);
 const names={field:'fields',status:'statuses',jql:next?'search-page-2':'search-page-1',sprint:'sprints'};
 return Response.json(fixture(names[path.split('/').at(-1)]));
 };`;
  const folder = mkdtempSync(join(tmpdir(), 'di-dry-'));
  try {
    const file = join(folder, 'report.json');
    const run = spawnSync(
      process.execPath,
      [
        '--import',
        'data:text/javascript;base64,' + Buffer.from(preload).toString('base64'),
        'scripts/jira-sync.mjs',
        '--dry-run',
        '--json',
        file,
      ],
      { encoding: 'utf8', env: { ...process.env, ...env, JIRA_PROJECT_KEYS: 'DEMO', JIRA_SANDBOX_ACCOUNTS: '', DATABASE_URL: '' } },
    );
    expect(run.status, run.stderr).toBe(0);
    const report = JSON.parse(readFileSync(file, 'utf8'));
    expect(report.counts).toEqual(expected.offline.counts);
    expect(byCode(report.errors)).toEqual(expected.offline.errors);
    expect(byCode(report.findings)).toEqual(expected.offline.findings);
    expect(run.stdout).toContain('workItem: 40');
    expect(run.stdout).toContain('DQ1: 1');
    expect(run.stdout + run.stderr + JSON.stringify(report)).not.toContain(env.JIRA_API_TOKEN);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 20000);
