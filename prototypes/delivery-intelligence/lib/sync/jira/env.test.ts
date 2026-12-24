import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JiraError } from './errors';
import { readJiraEnv } from './env';

// Never touches the network. Only made-up values: no test depends on what the real environment holds.

const CLOUD_ID = '11111111-2222-4333-8444-555555555555';
const base = { JIRA_CLOUD_ID: CLOUD_ID, JIRA_PROJECT_KEYS: 'DEMO' };
const apiToken = { JIRA_EMAIL: 'EMAILMARKER@example.com', JIRA_API_TOKEN: 'APITOKENMARKER' };
const clientCredentials = { JIRA_CLIENT_ID: 'CLIENTIDMARKER', JIRA_CLIENT_SECRET: 'CLIENTSECRETMARKER' };
// Every variable readJiraEnv reads (review 2.2b, S3: JIRA_BOARD_PROJECTS was missing).
const ALL = ['JIRA_CLOUD_ID', 'JIRA_PROJECT_KEYS', 'JIRA_BOARD_IDS', 'JIRA_BOARD_PROJECTS', 'JIRA_AUTH', 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'JIRA_CLIENT_ID', 'JIRA_CLIENT_SECRET'];

type Env = Record<string, string | undefined>;

function failure(env: Env): Error {
  try {
    readJiraEnv(env);
  } catch (e) {
    expect(e).toBeInstanceOf(JiraError);
    return e as Error;
  }
  throw new Error('expected a failure');
}

/** The variables a message names. */
function named(err: Error): string[] {
  return ALL.filter((name) => new RegExp(`\\b${name}\\b`).test(err.message));
}

function show(value: unknown): string {
  return `${JSON.stringify(value)}\n${inspect(value, { showHidden: true, depth: null, getters: true })}\n${value instanceof Error ? value.stack : ''}`;
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('a test forgot to fake fetch');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('readJiraEnv: good environments', () => {
  it('reads an API token environment', async () => {
    const env = readJiraEnv({ ...base, ...apiToken, JIRA_PROJECT_KEYS: 'DEMO,AB2', JIRA_BOARD_IDS: '3,12' });
    expect({ ...env, auth: env.auth.kind }).toEqual({ cloudId: CLOUD_ID, projectKeys: ['DEMO', 'AB2'], boardIds: [3, 12], auth: 'api-token' });
    expect(await env.auth.authorization()).toBe(`Basic ${Buffer.from('EMAILMARKER@example.com:APITOKENMARKER').toString('base64')}`);
  });

  it('reads a client credentials environment', async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(init.body);
      return new Response(JSON.stringify({ access_token: 'ACCESSMARKER', expires_in: 3600, token_type: 'Bearer' }));
    });
    const env = readJiraEnv({ ...base, ...clientCredentials });
    expect(env.auth.kind).toBe('client-credentials');
    expect(env.boardIds).toEqual([]);
    expect(await env.auth.authorization()).toBe('Bearer ACCESSMARKER');
    expect(bodies).toEqual(['grant_type=client_credentials&client_id=CLIENTIDMARKER&client_secret=CLIENTSECRETMARKER']);
  });

  it('reads process.env by default', () => {
    for (const name of ALL) vi.stubEnv(name, '');
    for (const [name, value] of Object.entries({ ...base, ...apiToken })) vi.stubEnv(name, value);
    expect(readJiraEnv().projectKeys).toEqual(['DEMO']);
  });

  it('trims spaces and line ends around values and list items, and drops duplicates in order', async () => {
    const env = readJiraEnv({
      JIRA_CLOUD_ID: ` ${CLOUD_ID}\r`,
      JIRA_PROJECT_KEYS: ' ZED , AB2,ZED ',
      JIRA_BOARD_IDS: '12, 3 ,12',
      JIRA_AUTH: ' api-token ',
      JIRA_EMAIL: ' sync@example.com ',
      JIRA_API_TOKEN: 'abc\r\n',
    });
    expect(env.cloudId).toBe(CLOUD_ID);
    expect(env.projectKeys).toEqual(['ZED', 'AB2']);
    expect(env.boardIds).toEqual([12, 3]);
    expect(await env.auth.authorization()).toBe(`Basic ${Buffer.from('sync@example.com:abc').toString('base64')}`);
  });

  it.each(['', '   '])('reads no boards when JIRA_BOARD_IDS is blank (%j)', (value) => {
    expect(readJiraEnv({ ...base, ...apiToken, JIRA_BOARD_IDS: value })).toMatchObject({ cloudId: CLOUD_ID, boardIds: [] });
  });

  it('uses the method JIRA_AUTH names, and ignores the other method, bad or half-set values included', () => {
    const kind = (env: Env) => readJiraEnv({ ...base, ...env }).auth.kind;
    expect(kind({ ...apiToken, ...clientCredentials, JIRA_AUTH: 'api-token' })).toBe('api-token');
    expect(kind({ ...apiToken, ...clientCredentials, JIRA_AUTH: 'client-credentials' })).toBe('client-credentials');
    expect(kind({ ...clientCredentials, JIRA_AUTH: 'client-credentials', JIRA_EMAIL: 'not an email' })).toBe('client-credentials');
  });

  it('counts blank variables of the other method as not set', () => {
    const env = readJiraEnv({ ...base, ...clientCredentials, JIRA_EMAIL: '', JIRA_API_TOKEN: '  ', JIRA_AUTH: '' });
    expect(env.auth.kind).toBe('client-credentials');
  });
});

describe('readJiraEnv: bad environments', () => {
  it('lists everything missing in one message', () => {
    const always = ['JIRA_CLOUD_ID', 'JIRA_PROJECT_KEYS'];
    expect(named(failure({}))).toEqual([...always, 'JIRA_EMAIL', 'JIRA_API_TOKEN', 'JIRA_CLIENT_ID', 'JIRA_CLIENT_SECRET']);
    expect(named(failure({ JIRA_AUTH: 'client-credentials' }))).toEqual([...always, 'JIRA_CLIENT_ID', 'JIRA_CLIENT_SECRET']);
    expect(named(failure({ JIRA_AUTH: 'api-token' }))).toEqual([...always, 'JIRA_EMAIL', 'JIRA_API_TOKEN']);
  });

  it('lists missing and invalid variables together', () => {
    const { message } = failure({ JIRA_CLOUD_ID: 'nope', JIRA_BOARD_IDS: '0', JIRA_EMAIL: 'sync@example.com' });
    expect(message).toMatch(/JIRA_CLOUD_ID is not valid/);
    expect(message).toMatch(/JIRA_PROJECT_KEYS is missing/);
    expect(message).toMatch(/JIRA_BOARD_IDS is not valid/);
    expect(message).toMatch(/JIRA_API_TOKEN is missing/);
  });

  it.each(['', '  ', '\t\r\n'])('counts %j as missing', (blank) => {
    const err = failure({ JIRA_CLOUD_ID: blank, JIRA_PROJECT_KEYS: blank, JIRA_EMAIL: 'sync@example.com', JIRA_API_TOKEN: blank });
    expect(err.message.match(/is missing/g)).toHaveLength(3);
    expect(named(err)).toEqual(['JIRA_CLOUD_ID', 'JIRA_PROJECT_KEYS', 'JIRA_API_TOKEN']);
  });

  it.each<[string, Env]>([
    ['JIRA_EMAIL', { JIRA_API_TOKEN: 'x' }],
    ['JIRA_API_TOKEN', { JIRA_EMAIL: 'sync@example.com' }],
    ['JIRA_CLIENT_ID', { JIRA_CLIENT_SECRET: 'x' }],
    ['JIRA_CLIENT_SECRET', { JIRA_CLIENT_ID: 'x' }],
    ['JIRA_API_TOKEN', { JIRA_AUTH: 'api-token', JIRA_EMAIL: 'sync@example.com', ...clientCredentials }],
  ])('reports the missing half: %s', (missing, set) => {
    expect(named(failure({ ...base, ...set }))).toEqual([missing]);
  });

  it.each<[string, Env]>([
    ['both methods in full', { ...apiToken, ...clientCredentials }],
    ['one method in full and part of the other', { ...apiToken, JIRA_CLIENT_ID: 'x' }],
    ['part of each', { JIRA_EMAIL: 'sync@example.com', JIRA_CLIENT_SECRET: 'x' }],
  ])('does not guess between methods: %s', (_name, set) => {
    const err = failure({ ...base, ...set });
    expect(err.message).toMatch(/set JIRA_AUTH to api-token or client-credentials/i);
    expect(named(err)).toEqual(ALL.filter((name) => name === 'JIRA_AUTH' || name in set));
  });

  it.each(['basic', 'API-TOKEN', 'api-token,client-credentials'])('refuses JIRA_AUTH %s', (value) => {
    expect(named(failure({ ...base, ...apiToken, JIRA_AUTH: value }))).toEqual(['JIRA_AUTH']);
  });

  it.each(['11111111-2222-4333-8444-55555555555', `${CLOUD_ID}/..`, `x${CLOUD_ID}`, '11111111222243338444555555555555', 'example.com'])('refuses cloud id %s', (value) => {
    expect(named(failure({ ...base, ...apiToken, JIRA_CLOUD_ID: value }))).toEqual(['JIRA_CLOUD_ID']);
  });

  it.each(['demo', 'D', '1AB', 'A-B', 'A B', 'AB_C', 'ABCDEFGHIJK', 'DEMO,', ',', 'DEMO,,AB', 'DEMO;AB', 'AB) OR (project = X', 'AB"', 'AB\nCD', 'D\u00c9MO'])(
    'refuses project keys %j, which would go into JQL',
    (value) => {
      expect(named(failure({ ...base, ...apiToken, JIRA_PROJECT_KEYS: value }))).toEqual(['JIRA_PROJECT_KEYS']);
    },
  );

  it.each(['0', '-1', '1.5', '1e3', '0x10', '007', '+1', 'abc', '1,', '1,,2', '1 2', '9007199254740993', '\u0661'])('refuses board ids %j', (value) => {
    expect(named(failure({ ...base, ...apiToken, JIRA_BOARD_IDS: value }))).toEqual(['JIRA_BOARD_IDS']);
  });

  it.each<[string, Env]>([
    ['JIRA_EMAIL', { ...apiToken, JIRA_EMAIL: 'not-an-email' }],
    ['JIRA_EMAIL', { ...apiToken, JIRA_EMAIL: 'a:b@example.com' }],
    ['JIRA_API_TOKEN', { ...apiToken, JIRA_API_TOKEN: 'two words' }],
    ['JIRA_CLIENT_ID', { ...clientCredentials, JIRA_CLIENT_ID: 'two\nlines' }],
    ['JIRA_CLIENT_SECRET', { ...clientCredentials, JIRA_CLIENT_SECRET: 'zero\u200bwidth' }],
  ])('refuses a malformed %s', (name, set) => {
    expect(named(failure({ ...base, ...set }))).toEqual([name]);
  });
});

describe('readJiraEnv: values are never shown', () => {
  const SECRETS = ['EMAILMARKER', 'APITOKENMARKER', 'CLIENTIDMARKER', 'CLIENTSECRETMARKER', Buffer.from('EMAILMARKER@example.com:APITOKENMARKER').toString('base64')];

  it('not in an error, for any variable', () => {
    const marked = (name: string) => ({ [name]: `VALUEMARKER ${name}` });
    const environments: Env[] = [
      Object.assign({}, ...ALL.map(marked)),
      ...ALL.map((name) => ({ ...base, ...apiToken, ...marked(name) })),
      ...ALL.map((name) => ({ ...base, ...clientCredentials, JIRA_AUTH: 'client-credentials', ...marked(name) })),
      { ...base, ...apiToken, ...clientCredentials },
      { ...apiToken, ...clientCredentials, JIRA_AUTH: 'api-token' },
      // Board pairs well formed but naming a board, or a project, that is not configured.
      { ...base, ...apiToken, JIRA_BOARD_IDS: '12', JIRA_BOARD_PROJECTS: '12:DEMO,99:VALUEMARK' },
      { ...base, ...apiToken, JIRA_BOARD_IDS: '12', JIRA_BOARD_PROJECTS: '12:VALUEMARK' },
    ];
    let failures = 0;
    for (const env of environments) {
      let err: unknown;
      try {
        readJiraEnv(env);
        continue;
      } catch (e) {
        err = e;
      }
      failures += 1;
      for (const value of [...SECRETS, 'VALUEMARK']) expect(show(err)).not.toContain(value);
    }
    // With JIRA_AUTH set, a bad JIRA_EMAIL or JIRA_API_TOKEN is ignored, so those two pass.
    expect(failures).toBe(environments.length - 2);
  });

  it.each<[string, Env]>([
    ['api-token', apiToken],
    ['client-credentials', clientCredentials],
  ])('not in the result, and nothing is logged (%s)', (kind, set) => {
    const calls: unknown[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void calls.push(args));
    }
    const env = readJiraEnv({ ...base, ...set });
    expect(env.auth.kind).toBe(kind);
    expect(Object.keys(env).sort()).toEqual(['auth', 'boardIds', 'cloudId', 'projectKeys']);
    for (const secret of SECRETS) expect(show(env)).not.toContain(secret);
    expect(calls).toEqual([]);
  });
});
