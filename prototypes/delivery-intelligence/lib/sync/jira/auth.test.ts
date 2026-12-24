import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiTokenAuth, clientCredentialsAuth, TOKEN_URL } from './auth';
import { createJiraClient, DEFAULT_TIMEOUT_MS, type JiraAuth } from './client';
import { JiraAuthError, JiraError, JiraRateLimitError, JiraUnavailableError } from './errors';
import { testMeter } from './test-meter';

// No test here touches the network: every auth object and client gets a fake fetch, and the global one fails.

const CLOUD_ID = '11111111-2222-4333-8444-555555555555';
const EXPECTED_TOKEN_URL = 'https://auth.atlassian.com/oauth/token';

// Each secret holds an alphanumeric core that survives URL encoding and string escaping, so one search finds every form.
const EMAIL = 'EMAILMARKER1a@example.com';
const API_TOKEN = 'APITOKENMARKER2b+/=&%\u00e9';
const CLIENT_ID = 'CLIENTIDMARKER3c&x=1';
const CLIENT_SECRET = 'CLIENTSECRETMARKER4d+/=&% \u00e9';
const ACCESS_TOKEN = 'ACCESSTOKENMARKER5e.abc-_~+/=';

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const BASIC = b64(`${EMAIL}:${API_TOKEN}`);
const FORBIDDEN = [
  'EMAILMARKER1a',
  'APITOKENMARKER2b',
  'CLIENTIDMARKER3c',
  'CLIENTSECRETMARKER4d',
  'ACCESSTOKENMARKER5e',
  BASIC,
  b64(API_TOKEN),
  b64(CLIENT_SECRET),
  b64(`${CLIENT_ID}:${CLIENT_SECRET}`),
  b64(ACCESS_TOKEN),
];
/** What a hostile server or a careless fetch might send back. */
const ECHO = `${EMAIL} ${API_TOKEN} ${BASIC} ${CLIENT_ID} ${CLIENT_SECRET} ${encodeURIComponent(CLIENT_SECRET)} ${ACCESS_TOKEN}`;

function expectClean(text: string, where: string): void {
  for (const secret of FORBIDDEN) expect(text.includes(secret), `${where} holds ${secret}`).toBe(false);
}

/** Every way a value could be shown by a log, a debugger or a serialiser, with hidden properties and causes walked. */
function everything(value: unknown): string {
  const out: string[] = [String(value)];
  for (const customInspect of [true, false]) {
    out.push(inspect(value, { showHidden: true, depth: null, getters: true, customInspect, maxStringLength: null, maxArrayLength: null }));
  }
  const seen = new Set<unknown>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    if ((typeof v !== 'object' && typeof v !== 'function') || v === null || seen.has(v)) return;
    seen.add(v);
    try {
      out.push(JSON.stringify(v) ?? '');
    } catch {
      // A circular value: its parts are still walked below.
    }
    for (const key of Reflect.ownKeys(v)) {
      out.push(String(key));
      try {
        walk((v as Record<PropertyKey, unknown>)[key]);
      } catch {
        // Some built-in properties (a function's `caller`) throw when read.
      }
    }
  };
  walk(value);
  return out.join('\n');
}

/** Replaces every console method there is, and the two streams under them, and records what they are given. */
function captureOutput() {
  const calls: unknown[][] = [];
  const record = (...args: unknown[]) => {
    calls.push(args);
  };
  const target = console as unknown as Record<string, (...args: unknown[]) => void>;
  const methods = Object.getOwnPropertyNames(console).filter((k) => k !== 'Console' && typeof target[k] === 'function');
  for (const method of methods) vi.spyOn(target, method).mockImplementation(record);
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation(((...args: unknown[]) => {
      record(...args);
      return true;
    }) as typeof stream.write);
  }
  return { calls, methods };
}

interface Call {
  url: string;
  init: RequestInit;
}
type Step = (init: RequestInit) => Response | Promise<Response>;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function tokenResponse(overrides: Record<string, unknown> = {}): Response {
  return json({ access_token: ACCESS_TOKEN, expires_in: 3600, token_type: 'Bearer', scope: 'read:jira-work', ...overrides });
}

/** Steps run in order; the last one repeats. */
function fakeFetch(steps: Step[]) {
  const calls: Call[] = [];
  const fn = (async (input: unknown, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return steps[Math.min(calls.length - 1, steps.length - 1)]!(init);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

/** A response the test releases by hand. */
function gate() {
  let resolve!: (r: Response) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { step: () => promise, resolve, reject };
}

/** An error as thrown by a fetch that quotes its whole request, in every place an error can hold text. */
function quotingError(init: RequestInit = {}): Error {
  const error = new TypeError(`fetch failed ${ECHO} ${String(init.body)}`, { cause: new Error(`cause ${ECHO}`) });
  Object.assign(error, { request: { body: init.body, headers: init.headers } });
  Object.defineProperty(error, 'hidden', { value: ECHO, enumerable: false });
  return error;
}

/** A 200 that sends some text, then breaks. */
function cutBody(start: string): Response {
  let sent = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent) controller.error(quotingError());
      else controller.enqueue(new TextEncoder().encode(start));
      sent = true;
    },
  });
  return new Response(stream, { status: 200 });
}

/** A time limit that never runs out. */
function never(): AbortSignal {
  return new AbortController().signal;
}

const START = 1_800_000_000_000;

function setup(steps: Step[], extra: { timeoutSignal?: (ms: number) => AbortSignal } = {}) {
  const f = fakeFetch(steps);
  const clock = { now: START };
  const auth = clientCredentialsAuth({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: f.fn,
    now: () => clock.now,
    timeoutSignal: extra.timeoutSignal ?? never,
  });
  return { auth, calls: f.calls, clock };
}

/** A new token each time: t1, t2 and so on. */
function numbered(overrides: Record<string, unknown> = {}): Step {
  let n = 0;
  return () => tokenResponse({ access_token: `t${(n += 1)}`, ...overrides });
}

async function caught(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected a failure');
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => {
    throw new Error('a test forgot to pass a fake fetch');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('apiTokenAuth', () => {
  it('gives Basic with the base64 of email:token, as UTF-8', async () => {
    const auth = apiTokenAuth({ email: 'sync@example.com', apiToken: 'tok\u00e9n' });
    expect(auth.kind).toBe('api-token');
    // Written out, so the test does not repeat the code it checks.
    expect(await auth.authorization()).toBe('Basic c3luY0BleGFtcGxlLmNvbTp0b2vDqW4=');
  });

  it('is not worth retrying after a 401', async () => {
    const auth = apiTokenAuth({ email: EMAIL, apiToken: API_TOKEN });
    expect(auth.invalidate()).toBe(false);
    expect(await auth.authorization()).toBe(`Basic ${BASIC}`);
  });

  it.each([
    ['an empty email', { email: '', apiToken: API_TOKEN }],
    ['a blank email', { email: '  ', apiToken: API_TOKEN }],
    ['an email with a colon, which would move the split', { email: `a:${EMAIL}`, apiToken: API_TOKEN }],
    ['an empty token', { email: EMAIL, apiToken: '' }],
    ['a blank token', { email: EMAIL, apiToken: ' \t' }],
    ['no token', { email: EMAIL, apiToken: undefined as unknown as string }],
  ])('refuses %s, without showing a value', async (_name, options) => {
    const err = await caught(() => apiTokenAuth(options));
    expect(err).toBeInstanceOf(JiraAuthError);
    expectClean(everything(err), 'the error');
  });
});

describe('clientCredentialsAuth: the request', () => {
  it('posts a form to the fixed URL, and gives a Bearer header', async () => {
    const { auth, calls } = setup([() => tokenResponse()]);
    expect(auth.kind).toBe('client-credentials');
    expect(calls).toHaveLength(0);
    expect(await auth.authorization()).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(TOKEN_URL).toBe(EXPECTED_TOKEN_URL);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe(EXPECTED_TOKEN_URL);
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' });
    expect(typeof init.body).toBe('string');
    expect([...new URLSearchParams(init.body as string)]).toEqual([
      ['grant_type', 'client_credentials'],
      ['client_id', CLIENT_ID],
      ['client_secret', CLIENT_SECRET],
    ]);
  });

  it.each([
    ['a blank client id', { clientId: ' ', clientSecret: CLIENT_SECRET }],
    ['an empty client secret', { clientId: CLIENT_ID, clientSecret: '' }],
    ['no client secret', { clientId: CLIENT_ID, clientSecret: undefined as unknown as string }],
  ])('refuses %s, without showing a value', async (_name, options) => {
    const err = await caught(() => clientCredentialsAuth(options));
    expect(err).toBeInstanceOf(JiraAuthError);
    expectClean(everything(err), 'the error');
  });
});

describe('clientCredentialsAuth: the response', () => {
  it.each(['bearer', 'BEARER'])('accepts token_type %s', async (token_type) => {
    expect(await setup([() => tokenResponse({ token_type })]).auth.authorization()).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it.each<[string, () => Response]>([
    ['null', () => json(null)],
    ['an array', () => json([{ access_token: ACCESS_TOKEN }])],
    ['a string', () => json(ACCESS_TOKEN)],
    ['an empty object', () => json({})],
    ['no access_token', () => tokenResponse({ access_token: undefined })],
    ['an empty access_token', () => tokenResponse({ access_token: '' })],
    ['an access_token that is not a string', () => tokenResponse({ access_token: [ACCESS_TOKEN] })],
    ['an access_token with a space', () => tokenResponse({ access_token: `${ACCESS_TOKEN} x` })],
    ['an access_token with a trailing newline', () => tokenResponse({ access_token: `${ACCESS_TOKEN}\n` })],
    ['an access_token with a line break', () => tokenResponse({ access_token: `${ACCESS_TOKEN}\r\nX-Evil: 1` })],
    ['an access_token with a non-ASCII character', () => tokenResponse({ access_token: `${ACCESS_TOKEN}\u00e9` })],
    ['an access_token with a control character', () => tokenResponse({ access_token: `${ACCESS_TOKEN}\u007f` })],
    ['no expires_in', () => tokenResponse({ expires_in: undefined })],
    ['expires_in 0', () => tokenResponse({ expires_in: 0 })],
    ['a negative expires_in', () => tokenResponse({ expires_in: -1 })],
    ['expires_in as a string', () => tokenResponse({ expires_in: '3600' })],
    ['an infinite expires_in', () => new Response(`{"access_token":"${ACCESS_TOKEN}","token_type":"Bearer","expires_in":1e999}`)],
    ['no token_type', () => tokenResponse({ token_type: undefined })],
    ['another token_type', () => tokenResponse({ token_type: 'mac' })],
    ['a token_type that only starts with Bearer', () => tokenResponse({ token_type: 'Bearer x' })],
    ['text that is not JSON', () => new Response(`<html>${ECHO}</html>`)],
    ['an empty body', () => new Response('')],
  ])('refuses %s, and does not cache it', async (_name, response) => {
    const { auth, calls } = setup([response, () => tokenResponse()]);
    const err = await caught(() => auth.authorization());
    expect(err).toBeInstanceOf(JiraAuthError);
    expectClean(everything(err), 'the error');
    expect(await auth.authorization()).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(calls).toHaveLength(2);
  });
});

describe('clientCredentialsAuth: errors', () => {
  it.each([400, 401, 403, 404, 418])('%i is a JiraAuthError naming the status', async (status) => {
    const err = (await caught(() => setup([() => json({ error: ECHO }, status)]).auth.authorization())) as JiraError;
    expect(err).toBeInstanceOf(JiraAuthError);
    expect(err.message).toContain(`POST ${EXPECTED_TOKEN_URL}`);
    expect(err.message).toContain(String(status));
    expectClean(everything(err), 'the error');
  });

  it.each([201, 206])('refuses %i, even with a good body', async (status) => {
    const body = JSON.stringify({ access_token: ACCESS_TOKEN, expires_in: 3600, token_type: 'Bearer' });
    expect(await caught(() => setup([() => new Response(body, { status })]).auth.authorization())).toBeInstanceOf(JiraAuthError);
  });

  it('429 is a JiraRateLimitError carrying Retry-After, as seconds or a date', async () => {
    const read = async (retryAfter?: string) => {
      const headers: Record<string, string> = retryAfter === undefined ? {} : { 'retry-after': retryAfter };
      const err = await caught(() => setup([() => json({ error: ECHO }, 429, headers)]).auth.authorization());
      expect(err).toBeInstanceOf(JiraRateLimitError);
      expectClean(everything(err), 'the error');
      return (err as JiraRateLimitError).retryAfterMs;
    };
    expect(await read('7')).toBe(7000);
    expect(await read(new Date(START + 9000).toUTCString())).toBe(9000);
    expect(await read()).toBeUndefined();
    expect(await read('soon CLIENTSECRETMARKER4d')).toBeUndefined();
  });

  it.each([500, 502, 503, 504, 599])('%i is a JiraUnavailableError, carrying Retry-After when present', async (status) => {
    const err = await caught(() => setup([() => json({ error: ECHO }, status, { 'retry-after': '3' })]).auth.authorization());
    expect(err).toBeInstanceOf(JiraUnavailableError);
    expect((err as JiraUnavailableError).retryAfterMs).toBe(3000);
    expect((err as JiraUnavailableError).message).toContain(String(status));
    expectClean(everything(err), 'the error');
  });

  it.each<[string, Step]>([
    ['a rejected fetch that quotes the request', (init) => Promise.reject(quotingError(init))],
    ['a fetch that throws a string', () => {
      throw ECHO;
    }],
    ['a connection cut part-way through the body', () => cutBody(`{"access_token":"${ACCESS_TOKEN}",`)],
    ['a connection cut after text that is complete JSON', () => cutBody(JSON.stringify({ access_token: ACCESS_TOKEN, expires_in: 3600, token_type: 'Bearer' }))],
  ])('%s is a JiraUnavailableError with no trace of the cause', async (_name, step) => {
    const { auth, calls } = setup([step, () => tokenResponse()]);
    const err = await caught(() => auth.authorization());
    expect(err).toBeInstanceOf(JiraUnavailableError);
    expect((err as Error).cause).toBeUndefined();
    expectClean(everything(err), 'the error');
    // It reports and does not retry: the client owns that.
    expect(calls).toHaveLength(1);
  });

  it.each(['request', 'body'] as const)('treats a time limit that runs out during the %s as unavailable', async (phase) => {
    const controller = new AbortController();
    const limits: number[] = [];
    const step: Step = (init) => {
      const onAbort = (fail: (e: unknown) => void) => init.signal!.addEventListener('abort', () => fail(quotingError(init)));
      if (phase === 'request') return new Promise<Response>((_resolve, reject) => onAbort(reject));
      return new Response(new ReadableStream({ start: (c) => onAbort((e) => c.error(e)) }));
    };
    const { auth, calls } = setup([step, () => tokenResponse()], {
      timeoutSignal: (ms) => {
        limits.push(ms);
        return controller.signal;
      },
    });
    const pending = caught(() => auth.authorization());
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    controller.abort();
    const err = await pending;
    expect(err).toBeInstanceOf(JiraUnavailableError);
    expectClean(everything(err), 'the error');
    expect(limits).toEqual([DEFAULT_TIMEOUT_MS]);
    expect(await auth.authorization()).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('sets a time limit by default', async () => {
    const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(never);
    const f = fakeFetch([() => tokenResponse()]);
    await clientCredentialsAuth({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, fetch: f.fn }).authorization();
    expect(limit).toHaveBeenCalledWith(DEFAULT_TIMEOUT_MS);
    expect(f.calls[0]!.init.signal).toBe(limit.mock.results[0]!.value);
  });
});

describe('clientCredentialsAuth: the reason of a failure (review 2.2b, S1 and N2 to N4)', () => {
  /** What fetch throws when `redirect: 'error'` meets a redirect, with secrets wherever else an error can hold text. */
  const redirected = (init: RequestInit) => {
    const error = quotingError(init);
    return Object.assign(new TypeError(error.message, { cause: new Error('unexpected redirect') }), { request: ECHO });
  };

  it.each<[string, Step, string]>([
    ['400', () => json({ error: ECHO }, 400, { 'x-echo': BASIC }), 'refused-400'],
    ['401', () => json({ error: ECHO }, 401, { 'x-echo': BASIC }), 'refused-401'],
    ['403', () => json({ error: ECHO }, 403, { 'x-echo': BASIC }), 'refused-403'],
    ['404', () => json({ error: ECHO }, 404), 'refused'],
    ['text that is not JSON', () => new Response(`<html>${ECHO}</html>`), 'json'],
    ['null', () => json(null), 'access-token'],
    ['no access_token', () => tokenResponse({ access_token: undefined }), 'access-token'],
    ['an access_token with a space', () => tokenResponse({ access_token: `${ACCESS_TOKEN} x` }), 'access-token'],
    ['no token_type', () => tokenResponse({ token_type: undefined }), 'token-type'],
    ['another token_type', () => tokenResponse({ token_type: 'mac' }), 'token-type'],
    ['no expires_in', () => tokenResponse({ expires_in: undefined }), 'expiry'],
    ['expires_in 0', () => tokenResponse({ expires_in: 0 }), 'expiry'],
    ['an expires_in over a day', () => tokenResponse({ expires_in: 86_401 }), 'expiry'],
    ['an expires_in of 1e9', () => tokenResponse({ expires_in: 1e9 }), 'expiry'],
    ['a redirect', (init) => Promise.reject(redirected(init)), 'redirect'],
  ])('%s is a JiraAuthError with reason %s', async (_name, step, reason) => {
    const err = await caught(() => setup([step]).auth.authorization());
    expect(err).toBeInstanceOf(JiraAuthError);
    expect((err as JiraAuthError).reason).toBe(reason);
    expect((err as Error).cause).toBeUndefined();
    expectClean(everything(err), 'the error');
  });

  it('keeps the status of a refusal other than 400, 401 or 403, and gives none to a refused shape', async () => {
    expect(await caught(() => setup([() => json({}, 418)]).auth.authorization())).toMatchObject({ reason: 'refused', signInStatus: 418 });
    const shape = await caught(() => setup([() => tokenResponse({ token_type: undefined })]).auth.authorization());
    expect('signInStatus' in (shape as object)).toBe(false);
  });

  it('accepts a token that lasts exactly a day', async () => {
    expect(await setup([() => tokenResponse({ expires_in: 86_400 })]).auth.authorization()).toBe(`Bearer ${ACCESS_TOKEN}`);
  });

  it('tells a network error, a time limit that ran out and a 5xx apart', async () => {
    const network = await caught(() => setup([(init) => Promise.reject(quotingError(init))]).auth.authorization());
    expect(network).toMatchObject({ name: 'JiraUnavailableError', reason: 'network' });
    // Another TypeError whose cause is not the refused redirect stays a network error.
    const other = await caught(() => setup([() => Promise.reject(new TypeError('fetch failed', { cause: new Error(ECHO) }))]).auth.authorization());
    expect(other).toMatchObject({ name: 'JiraUnavailableError', reason: 'network' });
    const timedOut = await caught(() => setup([(init) => Promise.reject(quotingError(init))], { timeoutSignal: () => AbortSignal.abort() }).auth.authorization());
    expect(timedOut).toMatchObject({ name: 'JiraUnavailableError', reason: 'timeout' });
    const down = await caught(() => setup([() => json({ error: ECHO }, 503)]).auth.authorization());
    expect(down).toMatchObject({ name: 'JiraUnavailableError', reason: 'unavailable', signInStatus: 503 });
    for (const err of [network, other, timedOut, down]) expectClean(everything(err), 'the error');
  });

  it('a redirect is not retried by the client, and sends nothing to Jira', async () => {
    const { auth, calls } = setup([(init) => Promise.reject(redirected(init))]);
    const jira = fakeFetch([() => json([])]);
    const client = createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth, fetch: jira.fn, sleep: async () => {}, timeoutSignal: never });
    const err = await caught(() => client.fields());
    expect(err).toBeInstanceOf(JiraAuthError);
    expect((err as Error).message).toContain('redirect');
    expect([calls.length, jira.calls.length]).toEqual([1, 0]);
  });

  it("uses the client's time limit for sign-in, and the default without one", async () => {
    const limits: number[] = [];
    const f = fakeFetch([() => tokenResponse()]);
    const auth = clientCredentialsAuth({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, fetch: f.fn, timeoutSignal: (ms) => (limits.push(ms), never()) });
    const jira = fakeFetch([() => json([])]);
    await createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth, fetch: jira.fn, timeoutSignal: never, timeoutMs: 1234 }).fields();
    auth.invalidate();
    await auth.authorization();
    auth.invalidate();
    for (const timeoutMs of [0, -1, Number.NaN, Infinity]) {
      await auth.authorization({ timeoutMs });
      auth.invalidate();
    }
    expect(limits).toEqual([1234, DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS]);
  });
});

describe('clientCredentialsAuth: the cache', () => {
  it.each([
    ['an hour: 5 minutes before the end', 3600, 3_300_000],
    ['exactly 10 minutes: 5 minutes before the end', 600, 300_000],
    ['just under 10 minutes: half its life', 599, 299_500],
    ['5 minutes: half its life', 300, 150_000],
    ['1 second: half its life', 1, 500],
  ])('refreshes a token that lasts %s', async (_name, expires_in, refreshAfter) => {
    const { auth, calls, clock } = setup([numbered({ expires_in })]);
    expect(await auth.authorization()).toBe('Bearer t1');
    clock.now = START + refreshAfter - 1;
    expect(await auth.authorization()).toBe('Bearer t1');
    expect(calls).toHaveLength(1);
    clock.now = START + refreshAfter;
    expect(await auth.authorization()).toBe('Bearer t2');
    expect(calls).toHaveLength(2);
  });

  it('counts the life from when the token was asked for, not from when it arrived', async () => {
    const g = gate();
    const { auth, calls, clock } = setup([g.step, () => tokenResponse({ access_token: 'second' })]);
    const first = auth.authorization();
    clock.now = START + 60_000;
    g.resolve(tokenResponse({ access_token: 'first' }));
    expect(await first).toBe('Bearer first');
    clock.now = START + 3_300_000;
    expect(await auth.authorization()).toBe('Bearer second');
    expect(calls).toHaveLength(2);
  });

  it('shares one fetch between callers that arrive while it runs', async () => {
    const g = gate();
    const { auth, calls } = setup([g.step, numbered()]);
    const all = [auth.authorization(), auth.authorization()];
    await Promise.resolve();
    all.push(auth.authorization());
    g.resolve(tokenResponse({ access_token: 'shared' }));
    expect(await Promise.all(all)).toEqual(['Bearer shared', 'Bearer shared', 'Bearer shared']);
    expect(await auth.authorization()).toBe('Bearer shared');
    expect(calls).toHaveLength(1);
  });

  it('shares a failed fetch too, but does not cache it', async () => {
    const g = gate();
    const { auth, calls } = setup([g.step, numbered()]);
    const errors = [caught(() => auth.authorization()), caught(() => auth.authorization())];
    g.reject(quotingError());
    for (const err of await Promise.all(errors)) expect(err).toBeInstanceOf(JiraUnavailableError);
    expect(calls).toHaveLength(1);
    expect(await auth.authorization()).toBe('Bearer t1');
    expect(calls).toHaveLength(2);
  });

  it('invalidate() drops the token and says a retry is worth it', async () => {
    const { auth, calls } = setup([numbered()]);
    expect(await auth.authorization()).toBe('Bearer t1');
    expect(auth.invalidate()).toBe(true);
    expect(await auth.authorization()).toBe('Bearer t2');
    expect(calls).toHaveLength(2);
  });

  it('invalidate() during a fetch: its token goes to the caller that was waiting, and is not cached', async () => {
    const g = gate();
    const { auth, calls } = setup([g.step, () => tokenResponse({ access_token: 'new' })]);
    const before = auth.authorization();
    expect(auth.invalidate()).toBe(true);
    g.resolve(tokenResponse({ access_token: 'old' }));
    expect(await before).toBe('Bearer old');
    expect(await auth.authorization()).toBe('Bearer new');
    expect(await auth.authorization()).toBe('Bearer new');
    expect(calls).toHaveLength(2);
  });

  it.each(['the old one ends first', 'the new one ends first', 'the old one fails'])('invalidate() during a fetch: a later caller starts its own (%s)', async (order) => {
    const old = gate();
    const fresh = gate();
    const { auth, calls } = setup([old.step, fresh.step, () => tokenResponse({ access_token: 'extra' })]);
    const before = auth.authorization().catch(() => 'failed');
    auth.invalidate();
    const after = auth.authorization();
    const endOld = async () => {
      if (order === 'the old one fails') old.reject(new Error('cut'));
      else old.resolve(tokenResponse({ access_token: 'old' }));
      expect(await before).toBe(order === 'the old one fails' ? 'failed' : 'Bearer old');
    };
    if (order !== 'the new one ends first') await endOld();
    // While the new fetch runs, a caller joins it, whatever the old one did.
    const joined = auth.authorization();
    fresh.resolve(tokenResponse({ access_token: 'new' }));
    expect(await Promise.all([after, joined])).toEqual(['Bearer new', 'Bearer new']);
    if (order === 'the new one ends first') await endOld();
    expect(await auth.authorization()).toBe('Bearer new');
    expect(calls).toHaveLength(2);
  });
});

describe('a client built with the auth object', () => {
  function clientFor(auth: JiraAuth, steps: Step[]) {
    const f = fakeFetch(steps);
    const sleeps: number[] = [];
    const client = createJiraClient({
      meter: testMeter(),
      cloudId: CLOUD_ID,
      auth,
      fetch: f.fn,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      random: () => 0,
      timeoutSignal: never,
      maxTries: 2,
    });
    return { client, calls: f.calls, sleeps };
  }

  it('signs in again after a 401 and sends the new token', async () => {
    const { client, calls } = clientFor(setup([numbered()]).auth, [() => json({}, 401), () => json([])]);
    await client.fields();
    expect(calls.map((c) => (c.init.headers as Record<string, string>).Authorization)).toEqual(['Bearer t1', 'Bearer t2']);
  });

  it('leaves waiting and retrying to the client: a 429 from sign-in is waited for, a 401 is not retried', async () => {
    const limited = setup([() => json({}, 429, { 'retry-after': '7' }), () => tokenResponse()]);
    const one = clientFor(limited.auth, [() => json([])]);
    await one.client.fields();
    expect(one.sleeps).toEqual([7000]);
    expect(limited.calls).toHaveLength(2);

    const refused = setup([() => json({}, 401)]);
    const two = clientFor(refused.auth, [() => json([])]);
    expect(await caught(() => two.client.fields())).toBeInstanceOf(JiraAuthError);
    expect(refused.calls).toHaveLength(1);
    expect(two.calls).toHaveLength(0);
    expect(two.sleeps).toEqual([]);
  });

  const failures: Array<[string, Step]> = [
    ...[400, 401, 403, 404, 429, 500, 503].map((s): [string, Step] => [String(s), () => json({ echoed: ECHO }, s, { 'x-echo': BASIC })]),
    ['a fetch that quotes the request', (init) => Promise.reject(quotingError(init))],
    ['a cut body', () => cutBody(`{"access_token":"${ACCESS_TOKEN}"`)],
    ['bad JSON', () => new Response(ECHO)],
    ['a bad shape', () => json({ echoed: ECHO })],
  ];

  const kinds: Array<[string, () => JiraAuth]> = [
    ['api-token', () => apiTokenAuth({ email: EMAIL, apiToken: API_TOKEN })],
    ['client-credentials', () => setup([() => tokenResponse({ scope: ECHO })]).auth],
  ];

  it.each(kinds)('%s: no secret in any error, object or output, whatever Jira does', async (kind, make) => {
    const output = captureOutput();
    const shown: Array<[string, string]> = [];
    for (const [name, step] of failures) {
      const auth = make();
      const { client, calls } = clientFor(auth, [step]);
      const err = await caught(() => client.fields());
      expect(err, name).toBeInstanceOf(JiraError);
      expect(calls.length, name).toBeGreaterThan(0);
      shown.push([`${name}: error`, everything(err)], [`${name}: auth`, everything(auth)], [`${name}: client`, everything(client)]);
    }
    const auth = make();
    const { client } = clientFor(auth, [() => json([])]);
    for (const when of ['before use', 'after use']) {
      shown.push([`${when}: auth`, everything(auth)], [`${when}: client`, everything(client)]);
      expect(JSON.stringify(auth), when).toBe(JSON.stringify({ kind }));
      if (when === 'before use') await client.fields();
    }
    vi.restoreAllMocks();
    for (const [where, text] of shown) expectClean(text, where);
    expectClean(everything(output.calls), 'console');
  });

  it('client-credentials: no secret in any error, object or output, whatever the sign-in service does', async () => {
    const output = captureOutput();
    const shown: Array<[string, string]> = [];
    const signInFailures: Array<[string, Step]> = [
      ...failures,
      ['a bad token', () => tokenResponse({ access_token: ECHO })],
      ['a bad type', () => tokenResponse({ token_type: ECHO })],
      ['a bad life', () => tokenResponse({ expires_in: ECHO })],
    ];
    for (const [name, step] of signInFailures) {
      const { auth } = setup([step]);
      shown.push([`${name}: direct`, everything(await caught(() => auth.authorization()))], [`${name}: auth`, everything(auth)]);
      const { client, calls } = clientFor(setup([step]).auth, [() => json([])]);
      shown.push([`${name}: via the client`, everything(await caught(() => client.fields()))], [`${name}: client`, everything(client)]);
      expect(calls, name).toHaveLength(0);
    }
    vi.restoreAllMocks();
    for (const [where, text] of shown) expectClean(text, where);
    expectClean(everything(output.calls), 'console');
  });

  it('shows nothing while a token fetch is running, or after it', async () => {
    const g = gate();
    const { auth } = setup([g.step]);
    const pending = auth.authorization();
    expectClean(everything(auth), 'auth during the fetch');
    g.resolve(tokenResponse());
    await pending;
    expectClean(everything(auth), 'auth after the fetch');
  });

  it('has leak checks that would notice a leak', () => {
    const hidden = new Error('x');
    Object.defineProperty(hidden, 'h', { value: { deep: [CLIENT_SECRET] }, enumerable: false });
    const getter = {
      get token() {
        return ACCESS_TOKEN;
      },
    };
    for (const leaky of [hidden, new Error('x', { cause: new Error(API_TOKEN) }), getter, [[`Basic ${BASIC}`]]]) {
      expect(() => expectClean(everything(leaky), 'leaky')).toThrow(/holds/);
    }
    const output = captureOutput();
    for (const method of ['log', 'debug', 'info', 'warn', 'error', 'trace', 'dir', 'table'] as const) console[method](CLIENT_SECRET);
    process.stderr.write(CLIENT_SECRET);
    vi.restoreAllMocks();
    expect(output.calls).toHaveLength(9);
    expect(output.methods.length).toBeGreaterThan(15);
  });
});
