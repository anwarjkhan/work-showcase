import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { seedSandbox } from '@/scripts/jira-sandbox-seed.mjs';
import { fields } from './fixtures';
import { expectedFile, sandboxPlan, byCode } from './sandbox-book';
import expected from './sandbox-book.expected.json';

const env = {
  JIRA_CLOUD_ID: '00000000-0000-0000-0000-000000000001',
  JIRA_SITE_KIND: 'sandbox',
  JIRA_PROJECT_KEYS: 'TEST',
  JIRA_BOARD_IDS: '42',
  JIRA_AUTH: 'api-token',
  JIRA_API_TOKEN: 'example-only',
  JIRA_EMAIL: 'test@example.com',
};
const options = { project: 'TEST', confirmation: env.JIRA_CLOUD_ID, env, log: () => {} };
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
    { env: { ...env, JIRA_SITE_KIND: 'production' } },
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
    transport.mockResolvedValueOnce(Response.json(fields)).mockResolvedValueOnce(Response.json(response));
    await expect(seedSandbox({ ...options, transport })).rejects.toThrow('empty project');
  }
  expect(transport).toHaveBeenCalledTimes(8);
});
it('uses only the allowed endpoints and real keys issued during this run, even for links and parents', async () => {
  const calls = new Set<string>(),
    created = new Set<string>();
  const moves = [...sandboxPlan().moves];
  const transport: typeof fetch = async (url, init) => {
    const path = new URL(String(url)).pathname.split('/rest/api/3')[1]!;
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
    .mockResolvedValueOnce(Response.json(fields))
    .mockResolvedValueOnce(Response.json({ issues: [], isLast: true }))
    .mockResolvedValueOnce(Response.json({ key: 'OTHER-9' }));
  await expect(seedSandbox({ ...options, transport })).rejects.toThrow('invalid issue key');
  expect(transport).toHaveBeenCalledTimes(3);
});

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
    expect(report.counts).toEqual(expected.counts);
    expect(byCode(report.errors)).toEqual(expected.errors);
    expect(byCode(report.findings)).toEqual(expected.findings);
    expect(run.stdout).toContain('workItem: 40');
    expect(run.stdout).toContain('DQ1: 1');
    expect(run.stdout + run.stderr + JSON.stringify(report)).not.toContain(env.JIRA_API_TOKEN);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}, 20000);
