/**
 * Review 2.2b, S1: each way sign-in can fail reaches the run record and the command's output with its own fixed
 * sentence, and nothing the token endpoint sent (body, headers) or fetch threw (message, cause, properties) gets
 * through with it. No network: every fetch here is a fake.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import * as t from '@/lib/db/schema';
import { openScratch, type Scratch } from '../test-db';
import { clientCredentialsAuth } from './auth';
import { createRunMeter } from './budget';
import { createJiraClient } from './client';
import { dryRunJira, runJiraSync } from './run';
import { sandboxDirectory } from './sandbox-book';
import { SIGN_IN_FAILED, SIGN_IN_SENTENCES } from './transport';

const CLOUD_ID = '00000000-0000-0000-0000-000000000001';
// 1 and 2 are the client id and secret, 3 an access token, 4 a header value, 5 an error's message and cause.
const [M1, M2, M3, M4, M5] = [1, 2, 3, 4, 5].map((n) => `SECRET-MARKER-${n}`) as [string, string, string, string, string];
const ECHO = `${M1} ${M2} ${M3} ${M4} ${M5}`;

/** What the token endpoint does, as data, so the command's child process can act it out too. */
type Reply = { status: number; body: string } | { fail: 'network' | 'redirect' | 'timeout' };
const token = (fields: Record<string, unknown>) => JSON.stringify({ scope: ECHO, ...fields });

/** Each case and the sentence it must give. The texts are written out here, not only read from the transport. */
const CASES: Array<[string, Reply, string]> = [
  ['refused-400', { status: 400, body: JSON.stringify({ error: ECHO }) }, SIGN_IN_SENTENCES['refused-400']],
  ['refused-401', { status: 401, body: JSON.stringify({ error: ECHO }) }, SIGN_IN_SENTENCES['refused-401']],
  ['refused-403', { status: 403, body: JSON.stringify({ error: ECHO }) }, SIGN_IN_SENTENCES['refused-403']],
  ['refused', { status: 404, body: ECHO }, `${SIGN_IN_SENTENCES.refused} (404).`],
  ['json', { status: 200, body: `<html>${ECHO}</html>` }, SIGN_IN_SENTENCES.json],
  ['access-token', { status: 200, body: token({ access_token: `${M3} x`, token_type: 'Bearer', expires_in: 3600 }) }, SIGN_IN_SENTENCES['access-token']],
  ['token-type', { status: 200, body: token({ access_token: M3, expires_in: 3600 }) }, SIGN_IN_SENTENCES['token-type']],
  ['expiry', { status: 200, body: token({ access_token: M3, token_type: 'Bearer', expires_in: 1e9 }) }, SIGN_IN_SENTENCES.expiry],
  ['redirect', { fail: 'redirect' }, SIGN_IN_SENTENCES.redirect],
  ['network', { fail: 'network' }, 'sign-in was unavailable (network error)'],
  ['timeout', { fail: 'timeout' }, 'sign-in was unavailable (timed out)'],
  ['unavailable', { status: 503, body: ECHO }, 'sign-in was unavailable (503)'],
];

/** The fake token endpoint. The child's copy, in `PRELOAD`, does the same. */
function answer(reply: Reply, init?: RequestInit): Response {
  if ('status' in reply) return new Response(reply.body, { status: reply.status, headers: { 'x-echo': M4, 'www-authenticate': `Basic ${M4}` } });
  if (reply.fail === 'timeout' && init?.signal?.aborted) throw Object.assign(new Error(`aborted ${ECHO}`, { cause: new Error(M5) }), { request: ECHO });
  const cause = new Error(reply.fail === 'redirect' ? 'unexpected redirect' : `cause ${ECHO}`);
  throw Object.assign(new TypeError(`fetch failed ${ECHO}`, { cause }), { request: { body: ECHO, headers: { Authorization: M4 } } });
}

function clientFor(reply: Reply) {
  const jira: string[] = [];
  const auth = clientCredentialsAuth({
    clientId: M1,
    clientSecret: M2,
    fetch: (async (_input: unknown, init?: RequestInit) => answer(reply, init)) as typeof fetch,
    timeoutSignal: () => ('fail' in reply && reply.fail === 'timeout' ? AbortSignal.abort() : new AbortController().signal),
  });
  const client = createJiraClient({
    meter: createRunMeter(),
    cloudId: CLOUD_ID,
    auth,
    sleep: async () => {},
    fetch: (async (input: unknown) => {
      jira.push(String(input));
      return new Response('{}');
    }) as typeof fetch,
  });
  return { client, jira };
}

const options = { pointsPerHour: 100_000_000, cloudId: CLOUD_ID, config: JIRA_CONFIG, projectKeys: ['DEMO'], boardIds: [42], directory: sandboxDirectory, now: '2026-12-01T10:00:00.000Z' };

/** The one sentence a message holds: its own, and no other case's. */
function expectOwnSentence(message: string, name: string, sentence: string) {
  expect(message, name).toContain(sentence);
  for (const [other, , text] of CASES) if (text !== sentence && !sentence.includes(text)) expect(message, `${name} holds the text of ${other}`).not.toContain(text);
  expect(message, name).not.toContain(SIGN_IN_FAILED);
}

it('gives each sign-in reason a sentence of its own', () => {
  const texts = CASES.map(([, , text]) => text);
  expect(new Set(texts).size).toBe(texts.length);
  expect(Object.keys(SIGN_IN_SENTENCES).sort()).toEqual(CASES.map(([name]) => name).filter((n) => n in SIGN_IN_SENTENCES).concat('input').sort());
});

it.each(CASES)('%s: the dry run records its own sentence, and nothing the sign-in service sent', async (name, reply, sentence) => {
  const output: unknown[][] = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation((...args) => void output.push(args));
  try {
    const { client, jira } = clientFor(reply);
    const result = await dryRunJira({ ...options, client });
    expect(result.status).toBe('failed');
    expect(result.errors).toHaveLength(1);
    expectOwnSentence(result.errors[0]!.message, name, sentence);
    expect(JSON.stringify(result) + JSON.stringify(output)).not.toContain('SECRET-MARKER');
    expect(jira).toEqual([]);
  } finally {
    vi.restoreAllMocks();
  }
});

// The command, as a process: the preload acts out the token endpoint the variable FAKE_SIGN_IN describes.
const app = fileURLToPath(new URL('../../../', import.meta.url));
const PRELOAD = `const reply = JSON.parse(process.env.FAKE_SIGN_IN);
const ECHO = ${JSON.stringify(ECHO)};
Math.random = () => 0;
if (reply.fail === 'timeout') AbortSignal.timeout = () => AbortSignal.abort();
globalThis.fetch = async (input, init) => {
  if (!String(init?.body ?? '').includes('grant_type=')) { console.log('JIRA-REQUEST'); return new Response('{}'); }
  if ('status' in reply) return new Response(reply.body, { status: reply.status, headers: { 'x-echo': ${JSON.stringify(M4)}, 'www-authenticate': 'Basic ' + ${JSON.stringify(M4)} } });
  if (reply.fail === 'timeout' && init?.signal?.aborted) throw Object.assign(new Error('aborted ' + ECHO, { cause: new Error(ECHO) }), { request: ECHO });
  const cause = new Error(reply.fail === 'redirect' ? 'unexpected redirect' : 'cause ' + ECHO);
  throw Object.assign(new TypeError('fetch failed ' + ECHO, { cause }), { request: ECHO });
};`;

function dryRunCommand(reply: Reply): Promise<{ status: number | null; stdout: string; stderr: string }> {
  const settings = {
    JIRA_CLOUD_ID: CLOUD_ID,
    JIRA_PROJECT_KEYS: 'DEMO',
    JIRA_BOARD_IDS: '42',
    JIRA_BOARD_PROJECTS: '',
    JIRA_AUTH: 'client-credentials',
    JIRA_CLIENT_ID: M1,
    JIRA_CLIENT_SECRET: M2,
    JIRA_EMAIL: '',
    JIRA_API_TOKEN: '',
    JIRA_POINTS_PER_HOUR: '100000000',
    JIRA_SITE_KIND: '',
    JIRA_SANDBOX_ACCOUNTS: '',
    DATABASE_URL: '',
    FAKE_SIGN_IN: JSON.stringify(reply),
  };
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--import', 'data:text/javascript;base64,' + Buffer.from(PRELOAD).toString('base64'), 'scripts/jira-sync.mjs', '--dry-run'], {
      cwd: app,
      env: { ...process.env, ...settings },
    });
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => (stdout += String(d)));
    proc.stderr.on('data', (d) => (stderr += String(d)));
    proc.on('error', reject);
    proc.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

it('sync:jira:dry prints each reason with its own sentence, and no secret, header or body', async () => {
  const runs = await Promise.all(CASES.map(([, reply]) => dryRunCommand(reply)));
  CASES.forEach(([name, , sentence], i) => {
    const { status, stdout, stderr } = runs[i]!;
    expect(status, `${name}: ${stderr}`).toBe(1);
    expectOwnSentence(stderr, name, sentence);
    expect(stdout + stderr, name).not.toContain('SECRET-MARKER');
    expect(stdout, name).not.toContain('JIRA-REQUEST');
  });
}, 120_000);

const url = process.env.DATABASE_URL;
describe.skipIf(!url)('the sync_run record', () => {
  let scratch: Scratch;
  beforeAll(async () => {
    scratch = await openScratch();
  }, 60_000);
  afterAll(async () => {
    await scratch?.close();
  }, 30_000);

  it('holds each reason with its own sentence, and nothing the sign-in service sent', async () => {
    for (const [name, reply, sentence] of CASES) {
      const { client } = clientFor(reply);
      const result = await runJiraSync({ ...options, pool: scratch.handle.pool, client, mode: 'incremental' });
      expect(result.status, name).toBe('failed');
      const [row] = await scratch.handle.db.select().from(t.syncRun).where(eq(t.syncRun.id, result.runId));
      const errors = row!.errors as Array<{ message: string }>;
      expect(errors, name).toHaveLength(1);
      expectOwnSentence(errors[0]!.message, name, sentence);
      expect(JSON.stringify(row), name).not.toContain('SECRET-MARKER');
    }
  }, 120_000);
});
