import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertAllowedRequest,
  createJiraClient,
  JIRA_ALLOWED_REQUESTS,
  MAX_PAGES,
  parseRetryAfter,
  type JiraAuth,
  type JiraClient,
} from './client';
import { JiraAuthError, JiraError, JiraNotFoundError, JiraRateLimitError, JiraUnavailableError } from './errors';
import { changelogs, fields, searchPage1, searchPage2, sprints, statuses, users } from './fixtures';
import { testMeter } from './test-meter';

// No test here touches the network: every client gets a fake fetch, sleep and random, and a fake timeout signal where it matters.

const CLOUD_ID = '11111111-2222-4333-8444-555555555555';
const BASE = `https://api.atlassian.com/ex/jira/${CLOUD_ID}`;
const MARKER = 'AUTH-HEADER-MARKER-7c1e90';

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  redirect: string | undefined;
  signal: AbortSignal | null | undefined;
}

type Step = (init: RequestInit) => Response | Promise<Response>;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function networkError(): never {
  throw new TypeError(`fetch failed ${MARKER}`);
}

/** A 200 whose body stream breaks part-way through. */
function cutBody(): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode('{"issues":['));
      controller.error(new TypeError(`terminated ${MARKER}`));
    },
  });
  return new Response(stream, { status: 200 });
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
        signal: init?.signal,
      });
      const step = steps[Math.min(calls.length - 1, steps.length - 1)]!;
      await Promise.resolve();
      return await step(init ?? {});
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
  maxRetryAfterMs?: number;
  timeoutMs?: number;
  timeoutSignal?: (ms: number) => AbortSignal;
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
    meter: testMeter(),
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
    maxRetryAfterMs: extra.maxRetryAfterMs,
    timeoutMs: extra.timeoutMs,
    // Never a real timer: by default a signal that never fires.
    timeoutSignal: extra.timeoutSignal ?? (() => new AbortController().signal),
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

/** Everything an error could show a caller or a log. */
function everything(err: unknown): string {
  const e = err as Error;
  return [
    e.message,
    e.stack ?? '',
    String(e.cause ?? ''),
    inspect(e, { showHidden: true, depth: null }),
    JSON.stringify(Object.fromEntries(Object.getOwnPropertyNames(e).map((k) => [k, String((e as unknown as Record<string, unknown>)[k])]))),
  ].join('\n');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createJiraClient', () => {
  it('refuses a cloud id that is not a UUID', () => {
    for (const bad of ['', 'not-a-uuid', 'example.atlassian.net', 'https://example.atlassian.net', `${CLOUD_ID}/..`]) {
      expect(() => createJiraClient({ meter: testMeter(), cloudId: bad, auth: fakeAuth().auth, fetch: fakeFetch([]).fn })).toThrow(JiraError);
    }
  });

  it('refuses a maxTries below 1', () => {
    expect(() => createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth: fakeAuth().auth, maxTries: 0 })).toThrow(JiraError);
  });

  it('refuses a maxRetryAfterMs that is not a finite number of 0 or more', () => {
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth: fakeAuth().auth, maxRetryAfterMs: bad }), String(bad)).toThrow(JiraError);
    }
    expect(() => createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth: fakeAuth().auth, maxRetryAfterMs: 0 })).not.toThrow();
  });

  it('refuses a timeoutMs that is not a finite number above 0', () => {
    for (const bad of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
      expect(() => createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth: fakeAuth().auth, timeoutMs: bad }), String(bad)).toThrow(JiraError);
    }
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

  it('sends Content-Type: application/json on a POST and none on a GET', async () => {
    const { client, f } = setup([() => json({ issues: [] }), () => json({ issueChangeLogs: [] }), () => json([])]);
    await collect(client.searchAll('x', []));
    await client.changelogs(['1']);
    await client.fields();
    expect(f.calls[0]!.headers['Content-Type']).toBe('application/json');
    expect(f.calls[1]!.headers['Content-Type']).toBe('application/json');
    expect(f.calls[2]!.headers['Content-Type']).toBeUndefined();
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

describe('a short list is never returned as a complete one (response shapes)', () => {
  const notLists: unknown[] = [{}, null, 'text', 5, { errorMessages: ['x'] }];

  it('fields() and statuses() refuse anything but an array of objects with an id and a name', async () => {
    for (const body of [...notLists, [{ id: 1, name: 'x' }], [{ id: 'a' }], [null], [{}]]) {
      const a = setup([() => json(body)]);
      expect(await caught(a.client.fields()), JSON.stringify(body)).toBeInstanceOf(JiraError);
      const b = setup([() => json(body)]);
      expect(await caught(b.client.statuses()), JSON.stringify(body)).toBeInstanceOf(JiraError);
    }
  });

  const badSearchBodies: unknown[] = [{}, { issues: null }, { errorMessages: ['x'] }, [], null, { issues: [{}] }, { issues: [{ id: '' }] }, { issues: [{ id: 5 }] }, { issues: [], nextPageToken: 5 }, { issues: [], isLast: 'yes' }];

  it('idsInScope throws a JiraError, not an empty list, for each malformed body', async () => {
    for (const body of badSearchBodies) {
      const { client } = setup([() => json(body)]);
      const err = await caught(client.idsInScope('x'));
      expect(err, JSON.stringify(body)).toBeInstanceOf(JiraError);
      expect((err as Error).message).toContain('POST /rest/api/3/search/jql');
    }
  });

  it('searchAll throws a JiraError for each malformed body', async () => {
    for (const body of badSearchBodies) {
      const { client } = setup([() => json(body)]);
      expect(await caught(collect(client.searchAll('x', []))), JSON.stringify(body)).toBeInstanceOf(JiraError);
    }
  });

  it('throws when only page 2 is malformed, rather than returning page 1 as the whole list', async () => {
    for (const body of [{}, { issues: null }, null, { issues: [{}] }]) {
      const { client, f } = setup([() => json({ issues: [{ id: '1' }], nextPageToken: 't2' }), () => json(body)]);
      expect(await caught(client.idsInScope('x')), JSON.stringify(body)).toBeInstanceOf(JiraError);
      expect(f.calls.length).toBe(2);
    }
  });

  it('accepts a null token as the last page', async () => {
    const { client } = setup([() => json({ issues: [{ id: '1' }], nextPageToken: null })]);
    expect(await client.idsInScope('x')).toEqual([{id: '1', restricted: false}]);
  });

  it('changelogs throws for each malformed body, also on page 2', async () => {
    const bad: unknown[] = [{}, null, [], { issueChangeLogs: null }, { issueChangeLogs: [{ issueId: '1' }] }, { issueChangeLogs: [{ changeHistories: [] }] }, { issueChangeLogs: [null] }, { issueChangeLogs: [], nextPageToken: 7 }];
    for (const body of bad) {
      const { client } = setup([() => json(body)]);
      expect(await caught(client.changelogs(['1'])), JSON.stringify(body)).toBeInstanceOf(JiraError);
    }
    const page2 = setup([() => json({ issueChangeLogs: [], nextPageToken: 't' }), () => json({})]);
    expect(await caught(page2.client.changelogs(['1']))).toBeInstanceOf(JiraError);
  });

  it('sprints throws for each malformed body, also on page 2', async () => {
    const bad: unknown[] = [{}, null, [], { values: null, isLast: true }, { values: [] }, { values: [{ name: 'x' }], isLast: true }, { values: [], isLast: 'true' }];
    for (const body of bad) {
      const { client } = setup([() => json(body)]);
      expect(await caught(client.sprints(1)), JSON.stringify(body)).toBeInstanceOf(JiraError);
    }
    const page2 = setup([() => json({ isLast: false, values: [{ id: 1 }] }), () => json({})]);
    expect(await caught(page2.client.sprints(1))).toBeInstanceOf(JiraError);
  });

  it('users throws for each malformed body, also on page 2', async () => {
    const bad: unknown[] = [{}, null, [], { values: null, isLast: true }, { values: [] }, { values: [{}], isLast: true }, { values: [{ accountId: '' }], isLast: true }];
    for (const body of bad) {
      const { client } = setup([() => json(body)]);
      expect(await caught(client.users(['a'])), JSON.stringify(body)).toBeInstanceOf(JiraError);
    }
    const page2 = setup([() => json({ isLast: false, values: [{ accountId: 'a' }] }), () => json({})]);
    expect(await caught(page2.client.users(['a']))).toBeInstanceOf(JiraError);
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

  it('warns and reads on when isLast says true with a token present', async () => {
    const warn = vi.fn();
    const { client, f } = setup([() => json({ issues: [], nextPageToken: 't2', isLast: true }), () => json({ issues: [], isLast: true })], { warn });
    expect((await collect(client.searchAll('x', []))).length).toBe(2);
    expect(f.calls.length).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('throws when isLast says false and no token comes back, because Jira has said the list is incomplete', async () => {
    const { client, f } = setup([() => json({ issues: [{ id: '1' }], isLast: false })]);
    const err = await caught(collect(client.searchAll('x', [])));
    expect(err).toBeInstanceOf(JiraError);
    expect((err as Error).message).toContain('POST /rest/api/3/search/jql');
    expect(f.calls.length).toBe(1);
  });

  it('idsInScope does not return page 1 as the whole list when isLast is false with no token', async () => {
    const { client } = setup([() => json({ issues: [{ id: '1' }], isLast: false })]);
    expect(await caught(client.idsInScope('x'))).toBeInstanceOf(JiraError);
  });

  it('does not warn when isLast is absent', async () => {
    const warn = vi.fn();
    const { client } = setup([() => json({ issues: [] })], { warn });
    await collect(client.searchAll('x', []));
    expect(warn).not.toHaveBeenCalled();
  });

  it('stops with an error after 10,000 pages when the tokens never end', async () => {
    expect(MAX_PAGES).toBe(10_000);
    let n = 0;
    const { client, f } = setup([() => json({ issues: [], nextPageToken: `t${n++}` })]);
    const err = await caught(collect(client.searchAll('x', [])));
    expect(err).toBeInstanceOf(JiraError);
    expect(f.calls.length).toBe(10_000);
  });

  it('throws at once when a token equals the one just sent', async () => {
    const { client, f } = setup([() => json({ issues: [], nextPageToken: 'same' })]);
    const err = await caught(collect(client.searchAll('x', [])));
    expect(err).toBeInstanceOf(JiraError);
    expect(f.calls.length).toBe(2);
  });

  it('uses the console for warnings by default', async () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const f = fakeFetch([() => json({ issues: [], nextPageToken: 't', isLast: true }), () => json({ issues: [] })]);
    const client = createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth: fakeAuth().auth, fetch: f.fn, timeoutSignal: () => new AbortController().signal });
    await collect(client.searchAll('x', []));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('idsInScope', () => {
  it('asks for fields=id,security only and returns the ids across pages, each saying whether it has a security level', async () => {
    const { client, f } = setup([
      () => json({ issues: [{ id: '1' }, { id: '2', fields: { security: { id: '10000', name: 'Restricted' } } }], nextPageToken: 't' }),
      () => json({ issues: [{ id: '3', fields: { security: null } }] }),
    ]);
    expect(await client.idsInScope('project = DEMO')).toEqual([
      { id: '1', restricted: false },
      { id: '2', restricted: true },
      { id: '3', restricted: false },
    ]);
    expect((f.calls[0]!.body as { fields: string[] }).fields).toEqual(['id', 'security']);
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

  it('has an entry only for the issues Jira returned', async () => {
    const { client } = setup([() => json({ issueChangeLogs: [{ issueId: '2', changeHistories: [] }] })]);
    const result = await client.changelogs(['1', '2', '3']);
    expect([...result.keys()]).toEqual(['2']);
    expect(result.get('1')).toBeUndefined();
  });

  it('sends at most 1000 ids a request', async () => {
    const ids = Array.from({ length: 2500 }, (_, i) => String(i + 1));
    const { client, f } = setup([() => json({ issueChangeLogs: [] })]);
    const result = await client.changelogs(ids);
    expect(f.calls.map((c) => (c.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys.length)).toEqual([1000, 1000, 500]);
    expect(result.size).toBe(0);
  });

  it('sends nothing for no ids, and each id once', async () => {
    const { client, f } = setup([() => json({ issueChangeLogs: [] })]);
    expect((await client.changelogs([])).size).toBe(0);
    expect(f.calls.length).toBe(0);
    await client.changelogs(['1', '1', '2']);
    expect((f.calls[0]!.body as { issueIdsOrKeys: string[] }).issueIdsOrKeys).toEqual(['1', '2']);
  });

  it('throws at once when a token equals the one just sent', async () => {
    const { client, f } = setup([() => json({ issueChangeLogs: [], nextPageToken: 'same' })]);
    expect(await caught(client.changelogs(['1']))).toBeInstanceOf(JiraError);
    expect(f.calls.length).toBe(2);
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

  it('throws on an empty page marked isLast: false', async () => {
    const { client, f } = setup([() => json({ isLast: false, values: [] })]);
    expect(await caught(client.sprints(5))).toBeInstanceOf(JiraError);
    expect(f.calls.length).toBe(1);
  });

  it('accepts an empty page marked isLast: true', async () => {
    const { client } = setup([() => json({ isLast: true, values: [] })]);
    expect(await client.sprints(5)).toEqual([]);
  });

  it('drops a sprint id that comes back twice', async () => {
    const { client } = setup([
      () => json({ isLast: false, values: [{ id: 1 }, { id: 2 }] }),
      () => json({ isLast: true, values: [{ id: 2 }, { id: 3 }] }),
    ]);
    expect((await client.sprints(5)).map((s) => s.id)).toEqual([1, 2, 3]);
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

  it('throws on an empty page marked isLast: false', async () => {
    const { client } = setup([() => json({ isLast: false, values: [] })]);
    expect(await caught(client.users(['a']))).toBeInstanceOf(JiraError);
  });

  it('drops an account id that comes back twice, also across batches', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `acct-${i}`);
    const { client } = setup([
      () => json({ isLast: false, values: [{ accountId: 'a' }, { accountId: 'b' }] }),
      () => json({ isLast: true, values: [{ accountId: 'b' }, { accountId: 'c' }] }),
      () => json({ isLast: true, values: [{ accountId: 'c' }, { accountId: 'd' }] }),
    ]);
    expect((await client.users(ids)).map((u) => u.accountId)).toEqual(['a', 'b', 'c', 'd']);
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
      meter: testMeter(),
      cloudId: CLOUD_ID,
      auth: fakeAuth().auth,
      fetch: ((url: string, init?: RequestInit) => {
        order.push(String(url).split('/').pop()!);
        return f.fn(url, init);
      }) as typeof fetch,
      sleep: async () => undefined,
      random: () => 0,
      timeoutSignal: () => new AbortController().signal,
    });
    await Promise.all([client.fields(), client.statuses()]);
    expect(order).toEqual(['field', 'field', 'status']);
  });
});

describe('parseRetryAfter', () => {
  const now = Date.parse('2026-12-01T10:00:00Z');

  it('reads whole seconds', () => {
    expect(parseRetryAfter('7', now)).toBe(7000);
    expect(parseRetryAfter(' 12 ', now)).toBe(12000);
    expect(parseRetryAfter('0', now)).toBe(0);
  });

  it('reads an HTTP date ending in GMT', () => {
    expect(parseRetryAfter('Tue, 01 Dec 2026 10:00:12 GMT', now)).toBe(12000);
    expect(parseRetryAfter('Mon, 30 Nov 2026 10:00:00 GMT', now)).toBe(0);
  });

  it('counts anything else as absent', () => {
    for (const bad of ['1.5', '-5', '2, 3', '', ' ', 'soon', '1e3', '0x10', '2026-12-01T10:00:12Z', 'Tue, 01 Dec 2026 10:00:12', '+5']) {
      expect(parseRetryAfter(bad, now), JSON.stringify(bad)).toBeUndefined();
    }
    expect(parseRetryAfter(null, now)).toBeUndefined();
    expect(parseRetryAfter(undefined, now)).toBeUndefined();
  });

  it('does not overflow on a huge number of seconds', () => {
    const ms = parseRetryAfter('9'.repeat(400), now)!;
    expect(Number.isFinite(ms)).toBe(true);
    expect(ms).toBeGreaterThan(300_000);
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

  it('waits the jittered backoff for a Retry-After date in the past, and for 0', async () => {
    const now = Date.parse('2026-12-01T10:00:00Z');
    const a = setup([() => json({}, 429, { 'retry-after': 'Mon, 30 Nov 2026 10:00:00 GMT' }), () => json([])], { now: () => now });
    await a.client.fields();
    expect(a.sleeps).toEqual([500]);
    const b = setup([() => json({}, 429, { 'retry-after': '0' }), () => json([])]);
    await b.client.fields();
    expect(b.sleeps).toEqual([500]);
  });

  it('waits the longer of Retry-After and the backoff', async () => {
    const { client, sleeps } = setup([() => json({}, 429), () => json({}, 429), () => json({}, 429, { 'retry-after': '1' }), () => json([])]);
    await client.fields();
    // random 0.5: try 1 backoff 500, try 2 backoff 1000, try 3 backoff 2000 beats a Retry-After of 1000.
    expect(sleeps).toEqual([500, 1000, 2000]);
  });

  it('treats a malformed Retry-After as absent', async () => {
    for (const bad of ['1.5', '-5', '2, 3', 'soon']) {
      const { client, sleeps } = setup([() => json({}, 429, { 'retry-after': bad }), () => json([])]);
      await client.fields();
      expect(sleeps, bad).toEqual([500]);
    }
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

  it('makes 5 tries by default', async () => {
    const { client, f, sleeps } = setup([() => json({}, 503)]);
    const err = (await caught(client.fields())) as JiraUnavailableError;
    expect(f.calls.length).toBe(5);
    expect(sleeps.length).toBe(4);
    expect(err.tries).toBe(5);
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

  it('throws a JiraError, without retrying, when a success body is not JSON', async () => {
    const { client, f } = setup([() => new Response('<html>', { status: 200 })]);
    const err = await caught(client.fields());
    expect(err).toBeInstanceOf(JiraError);
    expect(err).not.toBeInstanceOf(JiraUnavailableError);
    expect(f.calls.length).toBe(1);
  });

  it('retries a connection cut part-way through a 200 body', async () => {
    const { client, f, sleeps } = setup([cutBody, () => json([])]);
    expect(await client.fields()).toEqual([]);
    expect(f.calls.length).toBe(2);
    expect(sleeps.length).toBe(1);
  });

  it('retries a cut body inside a paged read, and gives up as JiraUnavailableError without leaking', async () => {
    const a = setup([() => json({ issues: [{ id: '1' }], nextPageToken: 't' }), cutBody, () => json({ issues: [{ id: '2' }] })]);
    expect(await a.client.idsInScope('x')).toEqual([{id: '1', restricted: false}, {id: '2', restricted: false}]);
    const b = setup([cutBody], { maxTries: 2 });
    const err = await caught(b.client.fields());
    expect(err).toBeInstanceOf(JiraUnavailableError);
    expect((err as JiraUnavailableError).tries).toBe(2);
    expect(everything(err)).not.toContain(MARKER);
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

describe('the retry-after cap', () => {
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
    const b = setup([() => json({}, 429, { 'retry-after': '3' })], { maxRetryAfterMs: 2000 });
    expect(await caught(b.client.fields())).toBeInstanceOf(JiraRateLimitError);
    expect(b.sleeps).toEqual([]);
  });

  it('with a cap of 0, waits for Retry-After 0 and refuses Retry-After 1', async () => {
    const a = setup([() => json({}, 429, { 'retry-after': '0' }), () => json([])], { maxRetryAfterMs: 0 });
    await a.client.fields();
    expect(a.sleeps).toEqual([500]);
    const b = setup([() => json({}, 429, { 'retry-after': '1' })], { maxRetryAfterMs: 0 });
    expect(await caught(b.client.fields())).toBeInstanceOf(JiraRateLimitError);
    expect(b.sleeps).toEqual([]);
  });

  it('applies the cap to a long wait thrown by auth', async () => {
    const rate = fakeAuth({
      authorization: async () => {
        throw new JiraRateLimitError('slow', { retryAfterMs: 400000 });
      },
    });
    const a = setup([() => json([])], { auth: rate.auth });
    const e1 = (await caught(a.client.fields())) as JiraRateLimitError;
    expect(e1).toBeInstanceOf(JiraRateLimitError);
    expect(e1.retryAfterMs).toBe(400000);
    expect(a.sleeps).toEqual([]);
    const down = fakeAuth({
      authorization: async () => {
        throw new JiraUnavailableError('down', { retryAfterMs: 400000 });
      },
    });
    const b = setup([() => json([])], { auth: down.auth });
    const e2 = (await caught(b.client.fields())) as JiraUnavailableError;
    expect(e2).toBeInstanceOf(JiraUnavailableError);
    expect(e2.retryAfterMs).toBe(400000);
    expect(b.sleeps).toEqual([]);
  });
});

describe('the request time limit', () => {
  it('passes a timeout signal to fetch on every try, from timeoutMs (default 60 seconds)', async () => {
    const asked: number[] = [];
    const a = setup([() => json({}, 429), () => json([])], {
      timeoutSignal: (ms) => {
        asked.push(ms);
        return new AbortController().signal;
      },
    });
    await a.client.fields();
    expect(asked).toEqual([60_000, 60_000]);
    expect(a.f.calls.every((c) => c.signal instanceof AbortSignal)).toBe(true);
    const b = setup([() => json([])], {
      timeoutMs: 1234,
      timeoutSignal: (ms) => {
        asked.push(ms);
        return new AbortController().signal;
      },
    });
    await b.client.fields();
    expect(asked[2]).toBe(1234);
  });

  it('uses AbortSignal.timeout when no signal is injected', async () => {
    const f = fakeFetch([() => json([])]);
    const client = createJiraClient({ meter: testMeter(), cloudId: CLOUD_ID, auth: fakeAuth().auth, fetch: f.fn });
    await client.fields();
    expect(f.calls[0]!.signal).toBeInstanceOf(AbortSignal);
  });

  it('treats a request that times out as a network error, and retries it', async () => {
    const controllers: AbortController[] = [];
    const hang: Step = (init) =>
      new Promise<Response>((_, reject) => {
        const fail = () => reject(new DOMException(`timed out ${MARKER}`, 'TimeoutError'));
        if (init.signal!.aborted) fail();
        else init.signal!.addEventListener('abort', fail);
      });
    const { client, sleeps } = setup([hang, () => json([])], {
      timeoutSignal: () => {
        const c = new AbortController();
        controllers.push(c);
        return c.signal;
      },
    });
    const pending = client.fields();
    await vi.waitFor(() => expect(controllers.length).toBe(1));
    controllers[0]!.abort();
    expect(await pending).toEqual([]);
    expect(controllers.length).toBe(2);
    expect(sleeps.length).toBe(1);
  });

  it('gives up as JiraUnavailableError when every try times out, without leaking', async () => {
    const hang: Step = (init) =>
      new Promise<Response>((_, reject) => {
        const fail = () => reject(new DOMException(`timed out ${MARKER}`, 'TimeoutError'));
        if (init.signal!.aborted) fail();
        else init.signal!.addEventListener('abort', fail);
      });
    const { client } = setup([hang], {
      maxTries: 2,
      timeoutSignal: () => {
        const c = new AbortController();
        queueMicrotask(() => c.abort());
        return c.signal;
      },
    });
    const err = await caught(client.fields());
    expect(err).toBeInstanceOf(JiraUnavailableError);
    expect((err as JiraUnavailableError).tries).toBe(2);
    expect(everything(err)).not.toContain(MARKER);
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

  it('does not use up a try on the 401 retry', async () => {
    // With maxTries 2: 401 (free retry), 503 (try 1), 200 (try 2). If the 401 used a try, the 503 would be the last.
    const { client, f } = setup([() => json({}, 401), () => json({}, 503), () => json([])], { maxTries: 2 });
    expect(await client.fields()).toEqual([]);
    expect(f.calls.length).toBe(3);
  });

  it('works with maxTries 1', async () => {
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

  it('counts invalidate() throwing as false, and does not let what it threw out', async () => {
    const error = Object.assign(new Error(`invalidate failed ${MARKER}`, { cause: new Error(MARKER) }), { token: MARKER });
    const { auth } = fakeAuth({
      invalidate: () => {
        throw error;
      },
    });
    const { client, f } = setup([() => json({}, 401)], { auth });
    const err = await caught(client.fields());
    expect(err).toBeInstanceOf(JiraAuthError);
    expect(f.calls.length).toBe(1);
    expect(everything(err)).not.toContain(MARKER);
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

  it('ignores a wait from auth that is not a finite number of 0 or more', async () => {
    for (const bad of [Number.NaN, -5, Number.POSITIVE_INFINITY]) {
      let n = 0;
      const { auth } = fakeAuth({
        authorization: async () => {
          n += 1;
          if (n === 1) throw new JiraRateLimitError('slow down', { retryAfterMs: bad });
          return 'Bearer ok';
        },
      });
      const { client, sleeps } = setup([() => json([])], { auth });
      await client.fields();
      expect(sleeps, String(bad)).toEqual([500]);
    }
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

  it('makes every error from auth again with its own wording, whatever class, message, cause or property it carried', async () => {
    const make = (Class: new (m: string) => Error) => {
      const e = new Class(`message ${MARKER}`);
      (e as Error & { cause?: unknown }).cause = new Error(`cause ${MARKER}`);
      Object.assign(e, { headers: { Authorization: MARKER }, body: MARKER });
      return e;
    };
    const kinds: Array<[string, () => Error, number]> = [
      ['JiraAuthError', () => make(JiraAuthError), 1],
      ['JiraError', () => make(JiraError), 1],
      ['Error', () => make(Error), 1],
      ['JiraRateLimitError', () => make(JiraRateLimitError), 2],
      ['JiraUnavailableError', () => make(JiraUnavailableError), 2],
    ];
    for (const [name, build, maxTries] of kinds) {
      const { auth } = fakeAuth({
        authorization: async () => {
          throw build();
        },
      });
      const { client } = setup([() => json([])], { auth, maxTries });
      const err = await caught(client.fields());
      expect(everything(err), name).not.toContain(MARKER);
      expect((err as Error).cause, name).toBeUndefined();
      expect((err as Error).message, name).toContain('GET /rest/api/3/field');
    }
  });

  it('throws a JiraAuthError for anything auth throws that is not an error object', async () => {
    const { auth } = fakeAuth({
      authorization: async () => {
        throw MARKER;
      },
    });
    const { client } = setup([() => json([])], { auth });
    const err = await caught(client.fields());
    expect(err).toBeInstanceOf(JiraAuthError);
    expect(everything(err)).not.toContain(MARKER);
  });
});

describe('the header value is checked before it is sent', () => {
  const bad: Array<[string, unknown]> = [
    ['undefined', undefined],
    ['null', null],
    ['a number', 12345],
    ['an object', { toString: () => `Bearer ${MARKER}` }],
    ['an empty string', ''],
    ['only spaces', '   '],
    ['a line break', `Bearer ${MARKER}\r\nX-Evil: 1`],
    ['a tab', `Bearer\t${MARKER}`],
    ['a non-ASCII character', `Bearer ${MARKER}\u00e9`],
    ['a control character', `Bearer ${MARKER}\u0000`],
  ];

  it('throws JiraAuthError without sending anything or showing the value', async () => {
    for (const [name, value] of bad) {
      const { auth } = fakeAuth({ authorization: async () => value as string });
      const { client, f } = setup([() => json([])], { auth });
      const err = await caught(client.fields());
      expect(err, name).toBeInstanceOf(JiraAuthError);
      expect(f.calls.length, name).toBe(0);
      expect(everything(err), name).not.toContain(MARKER);
      expect(everything(err), name).not.toContain('undefined');
    }
  });

  it('accepts printable ASCII with inner spaces', async () => {
    const { auth } = fakeAuth({ header: 'Basic dXNlcjpwYXNz' });
    const { client, f } = setup([() => json([])], { auth });
    await client.fields();
    expect(f.calls[0]!.headers.Authorization).toBe('Basic dXNlcjpwYXNz');
  });
});

describe('the header value never leaks', () => {
  it('is absent from every error message, stack, cause and property, and from console output', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const echo = () => json({ echoed: `Bearer ${MARKER}`, message: MARKER }, 500, { 'x-echo': MARKER });
    const scenarios: Array<[string, Step[], number?]> = [
      ['401', [() => json({ echoed: MARKER }, 401)]],
      ['403', [() => json({ echoed: MARKER }, 403)]],
      ['404', [() => json({ echoed: MARKER }, 404)]],
      ['429', [() => json({ echoed: MARKER }, 429)], 2],
      ['503', [() => json({ echoed: MARKER }, 503)], 2],
      ['500', [echo]],
      ['network', [networkError], 2],
      ['cut body', [cutBody], 2],
      ['bad json', [() => new Response(`not json ${MARKER}`, { status: 200 })]],
      ['bad shape', [() => json({ echoed: MARKER })]],
    ];
    for (const [name, steps, maxTries] of scenarios) {
      const { client } = setup(steps, { maxTries });
      const err = await caught(client.sprints(3));
      expect(everything(err), name).not.toContain(MARKER);
    }
    const mismatch = createJiraClient({
      meter: testMeter(),
      cloudId: CLOUD_ID,
      auth: fakeAuth().auth,
      fetch: fakeFetch([() => json({ issues: [], nextPageToken: 't', isLast: true }), () => json({ issues: [] })]).fn,
      timeoutSignal: () => new AbortController().signal,
    });
    await collect(mismatch.searchAll('x', []));
    for (const spy of [log, warn, error, info, debug]) {
      for (const call of spy.mock.calls) expect(JSON.stringify(call)).not.toContain(MARKER);
    }
    expect(warn).toHaveBeenCalled();
  });

  it('is absent from JSON.stringify and inspect of the client', async () => {
    const { client } = setup([() => json([])]);
    await client.fields();
    expect(JSON.stringify(client)).not.toContain(MARKER);
    expect(inspect(client, { showHidden: true, depth: null })).not.toContain(MARKER);
    expect(Object.keys(client).sort()).toEqual(['changelogs', 'fields', 'idsInScope', 'meter', 'requestCount', 'searchAll', 'sprints', 'statuses', 'users']);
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

  it('keeps the run-time list the same as the list in this test', () => {
    expect(JIRA_ALLOWED_REQUESTS.map((r) => `${r.method} ${r.label}`).sort()).toEqual([...ALLOWED].sort());
  });

  it('refuses at run time any method and path that is not on the list', () => {
    for (const [method, path] of [
      ['GET', '/rest/api/3/field'],
      ['POST', '/rest/api/3/search/jql'],
      ['GET', '/rest/agile/1.0/board/12/sprint'],
    ] as const) {
      expect(() => assertAllowedRequest(method, path), `${method} ${path}`).not.toThrow();
    }
    for (const [method, path] of [
      ['PUT', '/rest/api/3/field'],
      ['DELETE', '/rest/api/3/issue/1'],
      ['PATCH', '/rest/api/3/status'],
      ['POST', '/rest/api/3/field'],
      ['POST', '/rest/api/3/issue'],
      ['POST', '/rest/api/3/issue/1/transitions'],
      ['GET', '/rest/api/3/issue/1'],
      ['GET', '/rest/agile/1.0/board/12'],
      ['GET', '/rest/agile/1.0/board/x/sprint'],
      ['GET', '/rest/agile/1.0/board/12/sprint/../../x'],
      ['GET', '/rest/api/3/field/extra'],
      ['GET', 'https://other.example.com/rest/api/3/field'],
    ] as const) {
      expect(() => assertAllowedRequest(method, path), `${method} ${path}`).toThrow(JiraError);
    }
  });

  it('exposes no method that writes', () => {
    const { client } = setup([]);
    const names = Object.keys(client) as (keyof JiraClient)[];
    expect(names.some((n) => /^(put|delete|patch|create|update|remove|transition|assign|comment|write)/i.test(n))).toBe(false);
  });
});
