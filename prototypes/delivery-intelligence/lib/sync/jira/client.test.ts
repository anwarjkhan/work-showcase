import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createJiraClient, MAX_PAGES, type JiraAuth, type JiraClient } from './client';
import { JiraAuthError, JiraError, JiraNotFoundError, JiraRateLimitError, JiraUnavailableError } from './errors';
import { changelogs, fields, searchPage1, searchPage2, sprints, statuses, users } from './fixtures';

// No test here touches the network: every client gets a fake fetch, sleep and random.

const CLOUD_ID = '11111111-2222-4333-8444-555555555555';
const BASE = `https://api.atlassian.com/ex/jira/${CLOUD_ID}`;
const MARKER = 'AUTH-HEADER-MARKER-7c1e90';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect: string | undefined;
}

type Step = () => Response | Promise<Response>;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function networkError(): never {
  throw new TypeError(`fetch failed ${MARKER}`);
}

/** Steps run in order; the last one repeats. Records every call and how many were in flight at once. */
function fakeFetch(steps: Step[]) {
  const calls: Call[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fn = (async (input: string, init?: RequestInit) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        headers,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        redirect: init?.redirect,
      });
      const step = steps[Math.min(calls.length - 1, steps.length - 1)]!;
      await Promise.resolve();
      return await step();
    } finally {
      inFlight -= 1;
    }
  }) as unknown as typeof fetch;
  return { fn, calls, maxInFlight: () => maxInFlight };
}

function fakeAuth(overrides: Partial<JiraAuth> & { header?: string; invalidates?: boolean } = {}) {
  const state = { authorizations: 0, invalidations: 0 };
  const auth: JiraAuth = {
    kind: 'api-token',
    authorization:
      overrides.authorization ??
      (async () => {
        state.authorizations += 1;
        return overrides.header ?? `Bearer ${MARKER}`;
      }),
    invalidate:
      overrides.invalidate ??
      (() => {
        state.invalidations += 1;
        return overrides.invalidates ?? true;
      }),
  };
  return { auth, state };
}

interface SetupOptions {
  maxTries?: number;
  auth?: JiraAuth;
  warn?: (m: string) => void;
  now?: () => number;
  random?: () => number;
}

function setup(steps: Step[], extra: SetupOptions = {}) {
  const f = fakeFetch(steps);
  const sleeps: number[] = [];
  const made = fakeAuth();
  const client = createJiraClient({
    cloudId: CLOUD_ID,
    auth: extra.auth ?? made.auth,
    fetch: f.fn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: extra.random ?? (() => 0.5),
    now: extra.now,
    warn: extra.warn ?? (() => undefined),
    maxTries: extra.maxTries,
  });
  return { client, f, sleeps, state: made.state };
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of iterable) out.push(x);
  return out;
}

async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('expected a rejection');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createJiraClient', () => {
  it('refuses a cloud id that is not a UUID', () => {
    for (const bad of ['', 'not-a-uuid', 'example.atlassian.net', 'https://example.atlassian.net', `${CLOUD_ID}/..`]) {
      expect(() => createJiraClient({ cloudId: bad, auth: fakeAuth().auth, fetch: fakeFetch([]).fn })).toThrow(JiraError);
    }
  });

  it('refuses a maxTries below 1', () => {
    expect(() => createJiraClient({ cloudId: CLOUD_ID, auth: fakeAuth().auth, maxTries: 0 })).toThrow(JiraError);
  });

  it('builds every URL from the api.atlassian.com gateway and the cloud id, and refuses redirects', async () => {
    const { client, f } = setup([() => json([]), () => json([]), () => json({ issues: [] }), () => json({ values: [], isLast: true }), () => json({ values: [], isLast: true })]);
    await client.fields();
    await client.statuses();
    await collect(client.searchAll('project = X', ['summary']));
    await client.sprints(7);
    await client.users(['a']);
    expect(f.calls.length).toBe(5);
    for (const call of f.calls) {
      expect(call.url.startsWith(`${BASE}/rest/`)).toBe(true);
      expect(call.redirect).toBe('error');
      expect(call.headers.Authorization).toBe(`Bearer ${MARKER}`);
    }
  });

  it('asks auth for the header on every try and sends no body on a GET', async () => {
    const { client, f, state } = setup([() => json({}, 429), () => json([])]);
    await client.fields();
    expect(state.authorizations).toBe(2);
    expect(f.calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    expect(f.calls.every((c) => c.body === undefined)).toBe(true);
  });
});

describe('simple reads', () => {
  it('returns the field list and the statuses', async () => {
    const { client, f } = setup([() => json(fields), () => json(statuses)]);
    expect(await client.fields()).toEqual(fields);
    expect(await client.statuses()).toEqual(statuses);
    expect(f.calls[0]!.url).toBe(`${BASE}/rest/api/3/field`);
    expect(f.calls[1]!.url).toBe(`${BASE}/rest/api/3/status`);
  });
});

describe('searchAll', () => {
  it('pages with nextPageToken and sends the documented body', async () => {
    const { client, f } = setup([() => json(searchPage1), () => json(searchPage2)]);
    const pages = await collect(client.searchAll('project = DEMO ORDER BY updated ASC', ['summary', 'status']));
    expect(pages.map((p) => p.length)).toEqual([searchPage1.issues.length, searchPage2.issues.length]);
    expect(f.calls.map((c) => c.method)).toEqual(['POST', 'POST']);
    expect(f.calls[0]!.url).toBe(`${BASE}/rest/api/3/search/jql`);
    expect(f.calls[0]!.body).toEqual({ jql: 'project = DEMO ORDER BY updated ASC', fields: ['summary', 'status'], maxResults: 100 });
    expect(f.calls[1]!.body).toEqual({ jql: 'project = DEMO ORDER BY updated ASC', fields: ['summary', 'status'], maxResults: 100, nextPageToken: searchPage1.nextPageToken });
  });

  it('does not send a request until the iterator is read', async () => {
    const { client, f } = setup([() => json(searchPage2)]);
    const iterable = client.searchAll('x', []);
    expect(f.calls.length).toBe(0);
    await collect(iterable);
    expect(f.calls.length).toBe(1);
  });

  it('warns and trusts the token when isLast says true with a token present', async () => {
    const warn = vi.fn();
    const { client, f } = setup([() => json({ issues: [], nextPageToken: 't2', isLast: true }), () => json({ issues: [], isLast: true })], { warn });
    expect((await collect(client.searchAll('x', []))).length).toBe(2);
    expect(f.calls.length).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('warns and trusts the token when isLast says false with no token', async () => {
    const warn = vi.fn();
    const { client, f } = setup([() => json({ issues: [], isLast: false })], { warn });
    expect((await collect(client.searchAll('x', []))).length).toBe(1);
    expect(f.calls.length).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('does not warn when isLast is absent', async () => {
    const warn = vi.fn();
    const { client } = setup([() => json({ issues: [] })], { warn });
    await collect(client.searchAll('x', []));
    expect(warn).not.toHaveBeenCalled();
  });

  it('stops with an error when the token never ends', async () => {
    const { client, f } = setup([() => json({ issues: [], nextPageToken: 'again' })]);
    const err = await caught(collect(client.searchAll('x', [])));
    expect(err).toBeInstanceOf(JiraError);
    expect(f.calls.length).toBe(MAX_PAGES);
  });

  it('uses the console for warnings by default', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const f = fakeFetch([() => json({ issues: [], isLast: false })]);
    const client = createJiraClient({ cloudId: CLOUD_ID, auth: fakeAuth().auth, fetch: f.fn });
    await collect(client.searchAll('x', []));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('idsInScope', () => {
  it('asks for fields=id only and returns the ids across pages', async () => {
    const { client, f } = setup([() => json({ issues: [{ id: '1' }, { id: '2' }], nextPageToken: 't' }), () => json({ issues: [{ id: '3' }] })]);
    expect(await client.idsInScope('project = DEMO')).toEqual(['1', '2', '3']);
    expect((f.calls[0]!.body as { fields: string[] }).fields).toEqual(['id']);
  });
});

describe('changelogs', () => {
  it('joins one issue across pages, in the order Jira returns them', async () => {
    const { client, f } = setup([() => json(changelogs.pages[0]), () => json(changelogs.pages[1])]);
    const result = await client.changelogs(['20003', '20004']);
    const first = changelogs.pages[0]!.issueChangeLogs.find((i) => i.issueId === '20003')!.changeHistories;
    const second = changelogs.pages[1]!.issueChangeLogs.find((i) => i.issueId === '20003')!.changeHistories;
    expect(result.get('20003')!.map((h) => h.id)).toEqual([...first, ...second].map((h) => h.id));
    expect(result.get('20003')!.length).toBe(14);
    expect(f.calls.length).toBe(2);
    expect(f.calls[0]!.body).toEqual({ issueIdsOrKeys: ['20003', '20004'] });
    expect(f.calls[1]!.body).toEqual({ issueIdsOrKeys: ['20003', '20004'], nextPageToken: 'fixture-changelog-token-2' });
  });

  it('sends at most 1000 ids a request', async () => {
    const ids = Array.from({ length: 2500 }, (_, i) => String(i + 1));
    const { client, f } = setup([() => json({ issueChangeLogs: [] })]);
    const result = await client.changelogs(ids);
    expect(f.calls.map((c) => (c.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys.length)).toEqual([1000, 1000, 500]);
    expect(result.size).toBe(2500);
    expect(result.get('1')).toEqual([]);
  });

  it('sends nothing for no ids, and each id once', async () => {
    const { client, f } = setup([() => json({ issueChangeLogs: [] })]);
    expect((await client.changelogs([])).size).toBe(0);
    expect(f.calls.length).toBe(0);
    await client.changelogs(['1', '1', '2']);
    expect((f.calls[0]!.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys).toEqual(['1', '2']);
  });
});

describe('sprints', () => {
  it('reads the fixture page', async () => {
    const { client, f } = setup([() => json(sprints)]);
    expect(await client.sprints(42)).toEqual(sprints.values);
    expect(f.calls[0]!.url).toBe(`${BASE}/rest/agile/1.0/board/42/sprint?startAt=0&maxResults=50`);
  });

  it('pages with startAt until isLast', async () => {
    const { client, f } = setup([
      () => json({ startAt: 0, maxResults: 2, isLast: false, values: [{ id: 1 }, { id: 2 }] }),
      () => json({ startAt: 2, maxResults: 2, isLast: true, values: [{ id: 3 }] }),
    ]);
    expect((await client.sprints(5)).map((s) => s.id)).toEqual([1, 2, 3]);
    expect(f.calls.map((c) => new URL(c.url).searchParams.get('startAt'))).toEqual(['0', '2']);
  });

  it('stops on an empty page that is not marked last', async () => {
    const { client, f } = setup([() => json({ isLast: false, values: [] })]);
    expect(await client.sprints(5)).toEqual([]);
    expect(f.calls.length).toBe(1);
  });

  it('throws JiraNotFoundError naming the board on a 404', async () => {
    const { client, f } = setup([() => json({}, 404)]);
    const err = await caught(client.sprints(99));
    expect(err).toBeInstanceOf(JiraNotFoundError);
    expect((err as JiraNotFoundError).boardId).toBe(99);
    expect((err as Error).message).toContain('99');
    expect(f.calls.length).toBe(1);
  });

  it('refuses a board id that is not a positive whole number', async () => {
    const { client, f } = setup([() => json({})]);
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(await caught(client.sprints(bad))).toBeInstanceOf(JiraError);
    }
    expect(f.calls.length).toBe(0);
  });
});

describe('users', () => {
  it('repeats accountId and pages with startAt', async () => {
    const { client, f } = setup([
      () => json({ startAt: 0, maxResults: 2, isLast: false, values: [{ accountId: 'a' }, { accountId: 'b' }] }),
      () => json({ startAt: 2, maxResults: 2, isLast: true, values: [{ accountId: 'c' }] }),
    ]);
    const result = await client.users(['a', 'b', 'c']);
    expect(result.map((u) => u.accountId)).toEqual(['a', 'b', 'c']);
    const first = new URL(f.calls[0]!.url);
    expect(first.pathname).toBe(`/ex/jira/${CLOUD_ID}/rest/api/3/user/bulk`);
    expect(first.searchParams.getAll('accountId')).toEqual(['a', 'b', 'c']);
    expect(first.searchParams.get('startAt')).toBe('0');
    expect(new URL(f.calls[1]!.url).searchParams.get('startAt')).toBe('2');
  });

  it('sends at most 50 account ids a request', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => `acct-${i}`);
    const { client, f } = setup([() => json({ startAt: 0, maxResults: 50, isLast: true, values: [] })]);
    await client.users(ids);
    expect(f.calls.map((c) => new URL(c.url).searchParams.getAll('accountId').length)).toEqual([50, 50, 20]);
  });

  it('returns the fixture response and sends nothing for no ids', async () => {
    const { client, f } = setup([() => json(users.response)]);
    expect(await client.users([])).toEqual([]);
    expect(f.calls.length).toBe(0);
    expect(await client.users(users.request.accountId)).toEqual(users.response.values);
  });
});

describe('one request at a time', () => {
  it('never has two requests in flight when three calls start together', async () => {
    const { client, f } = setup([() => json([]), () => json([]), () => json({ values: [], isLast: true })]);
    await Promise.all([client.fields(), client.statuses(), client.users(['a'])]);
    expect(f.calls.length).toBe(3);
    expect(f.maxInFlight()).toBe(1);
  });

  it('keeps the queue moving after a failure', async () => {
    const { client } = setup([() => json({}, 403), () => json([])]);
    const results = await Promise.allSettled([client.fields(), client.statuses()]);
    expect(results[0]!.status).toBe('rejected');
    expect(results[1]!.status).toBe('fulfilled');
  });

  it('holds the queue while a request waits to retry', async () => {
    const order: string[] = [];
    const f = fakeFetch([() => json({}, 429), () => json([]), () => json([])]);
    const client = createJiraClient({
      cloudId: CLOUD_ID,
      auth: fakeAuth().auth,
      fetch: ((url: string, init?: RequestInit) => {
        order.push(String(url).split('/').pop()!);
        return f.fn(url, init);
      }) as typeof fetch,
      sleep: async () => undefined,
      random: () => 0,
    });
    await Promise.all([client.fields(), client.statuses()]);
    expect(order).toEqual(['field', 'field', 'status']);
  });
});

describe('retries and rate limits', () => {
  it('follows Retry-After in seconds', async () => {
    const { client, sleeps } = setup([() => json({}, 429, { 'retry-after': '7' }), () => json([])]);
    await client.fields();
    expect(sleeps).toEqual([7000]);
  });

  it('follows Retry-After as an HTTP date', async () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    const { client, sleeps } = setup([() => json({}, 503, { 'retry-after': 'Tue, 01 Dec 2026 10:00:12 GMT' }), () => json([])], { now: () => now });
    await client.fields();
    expect(sleeps).toEqual([12000]);
  });

  it('waits nothing for a Retry-After date in the past', async () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    const { client, sleeps } = setup([() => json({}, 429, { 'retry-after': 'Mon, 30 Nov 2026 10:00:00 GMT' }), () => json([])], { now: () => now });
    await client.fields();
    expect(sleeps).toEqual([0]);
  });

  it('backs off min(30s, 1s x 2^(try-1)) with full jitter when there is no Retry-After', async () => {
    const { client, sleeps } = setup([() => json({}, 503), () => json({}, 503), () => json({}, 503), () => json({}, 503), () => json([])], { maxTries: 5, random: () => 0.5 });
    await client.fields();
    expect(sleeps).toEqual([500, 1000, 2000, 4000]);
  });

  it('caps the backoff at 30 seconds', async () => {
    const { client, sleeps } = setup([() => json({}, 503)], { maxTries: 9, random: () => 1 });
    await caught(client.fields());
    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });

  it('uses the injected random for jitter', async () => {
    const { client, sleeps } = setup([() => json({}, 429), () => json([])], { random: () => 0 });
    await client.fields();
    expect(sleeps).toEqual([0]);
  });

  it('retries a network error', async () => {
    const { client, sleeps, f } = setup([networkError, () => json([])]);
    expect(await client.fields()).toEqual([]);
    expect(sleeps.length).toBe(1);
    expect(f.calls.length).toBe(2);
  });

  it('throws JiraRateLimitError with the try count after maxTries on 429', async () => {
    const { client, f, sleeps } = setup([() => json({}, 429)], { maxTries: 3 });
    const err = (await caught(client.fields())) as JiraRateLimitError;
    expect(err).toBeInstanceOf(JiraRateLimitError);
    expect(err.tries).toBe(3);
    expect(err.message).toContain('GET /rest/api/3/field');
    expect(err.message).toContain('429');
    expect(f.calls.length).toBe(3);
    expect(sleeps.length).toBe(2);
  });

  it('carries Retry-After on the final JiraRateLimitError', async () => {
    const { client } = setup([() => json({}, 429, { 'retry-after': '4' })], { maxTries: 2 });
    const err = (await caught(client.fields())) as JiraRateLimitError;
    expect(err.retryAfterMs).toBe(4000);
  });

  it('throws JiraUnavailableError with the try count after maxTries on 503 and on network errors', async () => {
    const a = setup([() => json({}, 503)], { maxTries: 2 });
    const e1 = (await caught(a.client.statuses())) as JiraUnavailableError;
    expect(e1).toBeInstanceOf(JiraUnavailableError);
    expect(e1.tries).toBe(2);
    const b = setup([networkError], { maxTries: 2 });
    const e2 = (await caught(b.client.statuses())) as JiraUnavailableError;
    expect(e2).toBeInstanceOf(JiraUnavailableError);
    expect(e2.tries).toBe(2);
  });

  it('makes one try and does not sleep when maxTries is 1', async () => {
    const { client, f, sleeps } = setup([() => json({}, 429)], { maxTries: 1 });
    await caught(client.fields());
    expect(f.calls.length).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('retries 502 and 504 like 503', async () => {
    for (const status of [502, 504]) {
      const { client, f } = setup([() => json({}, status), () => json([])]);
      expect(await client.fields()).toEqual([]);
      expect(f.calls.length).toBe(2);
    }
  });

  it('waits for a Retry-After exactly at the cap', async () => {
    const { client, sleeps } = setup([() => json({}, 429, { 'retry-after': '300' }), () => json([])]);
    await client.fields();
    expect(sleeps).toEqual([300000]);
  });

  it('throws at once, without sleeping, when Retry-After is over the cap', async () => {
    const { client, sleeps, f } = setup([() => json({}, 429, { 'retry-after': '301' }), () => json([])]);
    const err = (await caught(client.fields())) as JiraRateLimitError;
    expect(err).toBeInstanceOf(JiraRateLimitError);
    expect(err.retryAfterMs).toBe(301000);
    expect(err.tries).toBe(1);
    expect(sleeps).toEqual([]);
    expect(f.calls.length).toBe(1);
  });

  it('applies the cap to an HTTP date and to 503, and honours maxRetryAfterMs', async () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    const a = setup([() => json({}, 503, { 'retry-after': 'Tue, 01 Dec 2026 10:10:00 GMT' })], { now: () => now });
    const e1 = (await caught(a.client.fields())) as JiraUnavailableError;
    expect(e1).toBeInstanceOf(JiraUnavailableError);
    expect(e1.retryAfterMs).toBe(600000);
    expect(a.sleeps).toEqual([]);
    const f = fakeFetch([() => json({}, 429, { 'retry-after': '3' })]);
    const sleeps: number[] = [];
    const client = createJiraClient({ cloudId: CLOUD_ID, auth: fakeAuth().auth, fetch: f.fn, sleep: async (ms) => void sleeps.push(ms), maxRetryAfterMs: 2000 });
    expect(await caught(client.fields())).toBeInstanceOf(JiraRateLimitError);
    expect(sleeps).toEqual([]);
  });

  it('applies the cap to a long wait thrown by auth', async () => {
    const rate = fakeAuth({ authorization: async () => { throw new JiraRateLimitError('slow', { retryAfterMs: 400000 }); } });
    const a = setup([() => json([])], { auth: rate.auth });
    const e1 = (await caught(a.client.fields())) as JiraRateLimitError;
    expect(e1).toBeInstanceOf(JiraRateLimitError);
    expect(e1.retryAfterMs).toBe(400000);
    expect(a.sleeps).toEqual([]);
    const down = fakeAuth({ authorization: async () => { throw new JiraUnavailableError('down', { retryAfterMs: 400000 }); } });
    const b = setup([() => json([])], { auth: down.auth });
    const e2 = (await caught(b.client.fields())) as JiraUnavailableError;
    expect(e2).toBeInstanceOf(JiraUnavailableError);
    expect(e2.retryAfterMs).toBe(400000);
    expect(b.sleeps).toEqual([]);
  });

  it('never retries other 4xx or an unexpected status', async () => {
    for (const status of [400, 404, 405, 409, 410, 422, 500]) {
      const { client, f } = setup([() => json({}, status)]);
      const err = await caught(client.fields());
      expect(err).toBeInstanceOf(JiraError);
      expect(f.calls.length).toBe(1);
    }
  });

  it('throws JiraNotFoundError without a board id for another 404', async () => {
    const { client } = setup([() => json({}, 404)]);
    const err = (await caught(client.fields())) as JiraNotFoundError;
    expect(err).toBeInstanceOf(JiraNotFoundError);
    expect(err.boardId).toBeUndefined();
  });

  it('throws a JiraError when a success body is not JSON', async () => {
    const { client } = setup([() => new Response('<html>', { status: 200 })]);
    expect(await caught(client.fields())).toBeInstanceOf(JiraError);
  });

  it('counts every request sent, retries included', async () => {
    const { client } = setup([() => json({}, 429), () => json([]), () => json([])]);
    expect(client.requestCount).toBe(0);
    await client.fields();
    expect(client.requestCount).toBe(2);
    await client.statuses();
    expect(client.requestCount).toBe(3);
  });
});

describe('401, 403 and failures from auth', () => {
  it('retries once with a new header after a 401 when invalidate says true', async () => {
    const headers = ['Bearer old', 'Bearer new'];
    let i = 0;
    const { auth, state } = fakeAuth({ authorization: async () => headers[i++]!, invalidates: true });
    const { client, f } = setup([() => json({}, 401), () => json([])], { auth });
    expect(await client.fields()).toEqual([]);
    expect(f.calls.map((c) => c.headers.Authorization)).toEqual(['Bearer old', 'Bearer new']);
    expect(state.invalidations).toBe(1);
  });

  it('does not use up a try on the 401 retry, even with maxTries 1', async () => {
    const { client, f } = setup([() => json({}, 401), () => json([])], { maxTries: 1 });
    expect(await client.fields()).toEqual([]);
    expect(f.calls.length).toBe(2);
  });

  it('throws JiraAuthError on a second 401', async () => {
    const made = fakeAuth();
    const { client, f } = setup([() => json({}, 401)], { auth: made.auth });
    expect(await caught(client.fields())).toBeInstanceOf(JiraAuthError);
    expect(f.calls.length).toBe(2);
    expect(made.state.invalidations).toBe(1);
  });

  it('throws JiraAuthError at once when invalidate says false', async () => {
    const { auth } = fakeAuth({ invalidates: false });
    const { client, f } = setup([() => json({}, 401)], { auth });
    expect(await caught(client.fields())).toBeInstanceOf(JiraAuthError);
    expect(f.calls.length).toBe(1);
  });

  it('throws JiraAuthError on a 403, naming the path and what to check, without calling invalidate', async () => {
    const made = fakeAuth();
    const { client, f } = setup([() => json({}, 403)], { auth: made.auth });
    const err = (await caught(client.statuses())) as JiraAuthError;
    expect(err).toBeInstanceOf(JiraAuthError);
    expect(err.message).toContain('GET /rest/api/3/status');
    expect(err.message).toContain('credentials');
    expect(err.message).toContain('scopes');
    expect(err.message).toContain('permissions');
    expect(f.calls.length).toBe(1);
    expect(made.state.invalidations).toBe(0);
  });

  it('retries a JiraUnavailableError thrown by auth, inside maxTries', async () => {
    let n = 0;
    const { auth } = fakeAuth({
      authorization: async () => {
        n += 1;
        if (n < 3) throw new JiraUnavailableError('sign-in down');
        return 'Bearer ok';
      },
    });
    const { client, f, sleeps } = setup([() => json([])], { auth, maxTries: 5 });
    expect(await client.fields()).toEqual([]);
    expect(sleeps.length).toBe(2);
    expect(f.calls.length).toBe(1);
    expect(client.requestCount).toBe(1);
  });

  it('retries a JiraRateLimitError thrown by auth and follows its retry-after', async () => {
    let n = 0;
    const { auth } = fakeAuth({
      authorization: async () => {
        n += 1;
        if (n === 1) throw new JiraRateLimitError('slow down', { retryAfterMs: 9000 });
        return 'Bearer ok';
      },
    });
    const { client, sleeps } = setup([() => json([])], { auth });
    await client.fields();
    expect(sleeps).toEqual([9000]);
  });

  it('gives up with the right class after maxTries when auth keeps failing', async () => {
    const down = fakeAuth({
      authorization: async () => {
        throw new JiraUnavailableError('down');
      },
    });
    const a = setup([() => json([])], { auth: down.auth, maxTries: 3 });
    const e1 = (await caught(a.client.fields())) as JiraUnavailableError;
    expect(e1).toBeInstanceOf(JiraUnavailableError);
    expect(e1.tries).toBe(3);
    expect(a.f.calls.length).toBe(0);
    const slow = fakeAuth({
      authorization: async () => {
        throw new JiraRateLimitError('slow');
      },
    });
    const b = setup([() => json([])], { auth: slow.auth, maxTries: 2 });
    const e2 = (await caught(b.client.fields())) as JiraRateLimitError;
    expect(e2).toBeInstanceOf(JiraRateLimitError);
    expect(e2.tries).toBe(2);
  });

  it('does not retry a JiraAuthError from auth', async () => {
    let n = 0;
    const { auth } = fakeAuth({
      authorization: async () => {
        n += 1;
        throw new JiraAuthError('refused');
      },
    });
    const { client, f } = setup([() => json([])], { auth });
    expect(await caught(client.fields())).toBeInstanceOf(JiraAuthError);
    expect(n).toBe(1);
    expect(f.calls.length).toBe(0);
  });

  it('turns an unknown error from auth into a JiraAuthError without its message or cause', async () => {
    const { auth } = fakeAuth({
      authorization: async () => {
        throw new Error(`boom ${MARKER}`);
      },
    });
    const { client } = setup([() => json([])], { auth });
    const err = (await caught(client.fields())) as JiraAuthError;
    expect(err).toBeInstanceOf(JiraAuthError);
    expect(err.message).not.toContain(MARKER);
    expect(err.cause).toBeUndefined();
  });
});

describe('the header value never leaks', () => {
  function everything(err: unknown): string {
    const e = err as Error;
    return [e.message, e.stack ?? '', inspect(e.cause ?? '', { showHidden: true, depth: null }), String(e.cause ?? '')].join('\n');
  }

  it('is absent from every error message, stack and cause, and from console output', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const echo = () => json({ echoed: `Bearer ${MARKER}`, message: MARKER }, 500, { 'x-echo': MARKER });
    const scenarios: Array<[string, Step[], number?]> = [
      ['401', [() => json({ echoed: MARKER }, 401)]],
      ['403', [() => json({ echoed: MARKER }, 403)]],
      ['404', [() => json({ echoed: MARKER }, 404)]],
      ['429', [() => json({ echoed: MARKER }, 429)], 2],
      ['503', [() => json({ echoed: MARKER }, 503)], 2],
      ['500', [echo]],
      ['network', [networkError], 2],
      ['bad json', [() => new Response(`not json ${MARKER}`, { status: 200 })]],
    ];
    for (const [name, steps, maxTries] of scenarios) {
      const { client } = setup(steps, { maxTries });
      const err = await caught(client.sprints(3));
      expect(everything(err), name).not.toContain(MARKER);
    }
    const mismatch = createJiraClient({ cloudId: CLOUD_ID, auth: fakeAuth().auth, fetch: fakeFetch([() => json({ issues: [], isLast: false })]).fn });
    await collect(mismatch.searchAll('x', []));
    for (const spy of [log, warn, error, info]) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(MARKER);
    }
    expect(warn).toHaveBeenCalled();
  });

  it('is absent from JSON.stringify and inspect of the client', async () => {
    const { client } = setup([() => json([])]);
    await client.fields();
    expect(JSON.stringify(client)).not.toContain(MARKER);
    expect(inspect(client, { showHidden: true, depth: null })).not.toContain(MARKER);
    expect(Object.keys(client).sort()).toEqual(['changelogs', 'fields', 'idsInScope', 'requestCount', 'searchAll', 'sprints', 'statuses', 'users']);
  });

  it('is sent in the Authorization header only', async () => {
    const { client, f } = setup([() => json([])]);
    await client.fields();
    expect(f.calls[0]!.url).not.toContain(MARKER);
    expect(Object.entries(f.calls[0]!.headers).filter(([, v]) => v.includes(MARKER)).map(([k]) => k)).toEqual(['Authorization']);
  });
});

describe('read only', () => {
  // The only paths the client may call. A new path fails this test until someone adds it here on purpose.
  const ALLOWED = [
    'GET /rest/api/3/field',
    'GET /rest/api/3/status',
    'POST /rest/api/3/search/jql',
    'POST /rest/api/3/changelog/bulkfetch',
    'GET /rest/agile/1.0/board/{id}/sprint',
    'GET /rest/api/3/user/bulk',
  ];

  it('calls only the allowlisted paths, and sends no PUT, PATCH or DELETE', async () => {
    const { client, f } = setup([
      () => json([]),
      () => json([]),
      () => json({ issues: [] }),
      () => json({ issues: [] }),
      () => json({ issueChangeLogs: [] }),
      () => json({ values: [], isLast: true }),
      () => json({ values: [], isLast: true }),
    ]);
    await client.fields();
    await client.statuses();
    await collect(client.searchAll('x', []));
    await client.idsInScope('x');
    await client.changelogs(['1']);
    await client.sprints(1);
    await client.users(['a']);
    const seen = new Set(
      f.calls.map((c) => {
        const path = new URL(c.url).pathname.replace(`/ex/jira/${CLOUD_ID}`, '').replace(/\/board\/\d+\//, '/board/{id}/');
        return `${c.method} ${path}`;
      }),
    );
    expect([...seen].sort()).toEqual([...ALLOWED].sort());
    expect(f.calls.every((c) => c.method === 'GET' || c.method === 'POST')).toBe(true);
  });

  it('exposes no method that writes', () => {
    const { client } = setup([]);
    const names = Object.keys(client) as (keyof JiraClient)[];
    expect(names.some((n) => /^(put|delete|patch|create|update|remove|transition|assign|comment|write)/i.test(n))).toBe(false);
  });
});
