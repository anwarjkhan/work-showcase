/**
 * A read-only Jira Cloud client. Every call goes to
 * `https://api.atlassian.com/ex/jira/{cloudId}`, one request at a time, with
 * retries on 429, 502, 503, 504, network errors (a connection cut mid-body and
 * a request that outlasts `timeoutMs` included). The client never holds a
 * credential: it asks `JiraAuth` for the Authorization header value on every
 * try and puts it in that one header. Nothing here logs, stores or throws that
 * value, and nothing an auth object throws reaches the caller.
 *
 * Its most important rule: a short list is never returned as a complete one.
 * Reconcile soft-deletes whatever is missing from `idsInScope`, so every 200 is
 * shape-checked and a page that says more is coming, but cannot be followed,
 * is an error.
 */
import { JiraAuthError, JiraError, JiraNotFoundError, JiraRateLimitError, JiraUnavailableError } from './errors';
import type {
  JiraBulkChangelogPage,
  JiraChangelogHistory,
  JiraFieldDefinition,
  JiraIssue,
  JiraSprint,
  JiraStatus,
  JiraUser,
} from './types';

export type JiraField = JiraFieldDefinition;
export type JiraHistory = JiraChangelogHistory;

export interface JiraAuth {
  readonly kind: 'api-token' | 'client-credentials';
  /** The full Authorization header value. May fetch a new token first. */
  authorization(): Promise<string>;
  /** Called after a 401. Drops any cached token; true when one retry with a new header is worth trying. */
  invalidate(): boolean;
}

export interface JiraClientOptions {
  cloudId: string;
  /** The client never sees a credential, only a header value. */
  auth: JiraAuth;
  /** Injected in tests. */
  fetch?: typeof fetch;
  /** Injected in tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected in tests, for jitter. Returns a number in [0, 1). */
  random?: () => number;
  /** Injected in tests, for a Retry-After that is a date. Milliseconds since the epoch. */
  now?: () => number;
  /** Where cross-check warnings go. Defaults to `console.warn`. */
  warn?: (message: string) => void;
  /** Injected in tests, so none waits in real time. Defaults to `AbortSignal.timeout`. */
  timeoutSignal?: (ms: number) => AbortSignal;
  /** Tries in all, the first included. Default 5. */
  maxTries?: number;
  /** A Retry-After longer than this is not waited for: the error is thrown at once. Finite, 0 or more. Default 5 minutes. */
  maxRetryAfterMs?: number;
  /** One request, response body included, may take this long before it counts as a network error. Finite, above 0. Default 60 seconds. */
  timeoutMs?: number;
}

export interface JiraClient {
  fields(): Promise<JiraField[]>;
  statuses(): Promise<JiraStatus[]>;
  /** One page at a time. Throws, rather than ending quietly, if Jira says more pages follow but sends no token. */
  searchAll(jql: string, fields: string[]): AsyncIterable<JiraIssue[]>;
  /**
   * Histories by issue id, joined across pages in the order Jira returns them.
   * The map has an entry only for an issue Jira returned: an id that is missing from it was left out by Jira
   * (or was not an issue id), which is not the same as an issue with no history. Callers must tell the two apart.
   */
  changelogs(issueIds: string[]): Promise<Map<string, JiraHistory[]>>;
  sprints(boardId: number): Promise<JiraSprint[]>;
  /** May return fewer rows than ids asked for: Jira leaves out an account it will not show. Repeated accounts are dropped. */
  users(accountIds: string[]): Promise<JiraUser[]>;
  /** Reconcile: `fields=id` only. */
  idsInScope(jql: string): Promise<string[]>;
  /** Requests sent to Jira, retries included. Sign-in calls are not counted. */
  readonly requestCount: number;
}

export const JIRA_BASE_URL = 'https://api.atlassian.com/ex/jira';
export const DEFAULT_MAX_TRIES = 5;
export const DEFAULT_MAX_RETRY_AFTER_MS = 5 * 60 * 1000;
export const DEFAULT_TIMEOUT_MS = 60 * 1000;
export const SEARCH_PAGE_SIZE = 100;
export const CHANGELOG_BATCH_SIZE = 1000;
export const SPRINT_PAGE_SIZE = 50;
export const USER_BATCH_SIZE = 50;
/** A token loop cannot run for ever. */
export const MAX_PAGES = 10_000;
const MAX_BACKOFF_MS = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Printable ASCII, so `fetch` cannot refuse it and nothing can smuggle in a line break. */
const HEADER_VALUE = /^[\x20-\x7e]+$/;

type Method = 'GET' | 'POST';

/** Every request the client may send. Checked on each request just before it goes out. */
export const JIRA_ALLOWED_REQUESTS: ReadonlyArray<{ method: Method; label: string; pattern: RegExp }> = [
  { method: 'GET', label: '/rest/api/3/field', pattern: /^\/rest\/api\/3\/field$/ },
  { method: 'GET', label: '/rest/api/3/status', pattern: /^\/rest\/api\/3\/status$/ },
  { method: 'POST', label: '/rest/api/3/search/jql', pattern: /^\/rest\/api\/3\/search\/jql$/ },
  { method: 'POST', label: '/rest/api/3/changelog/bulkfetch', pattern: /^\/rest\/api\/3\/changelog\/bulkfetch$/ },
  { method: 'GET', label: '/rest/agile/1.0/board/{id}/sprint', pattern: /^\/rest\/agile\/1\.0\/board\/[1-9]\d*\/sprint$/ },
  { method: 'GET', label: '/rest/api/3/user/bulk', pattern: /^\/rest\/api\/3\/user\/bulk$/ },
];

/** Throws unless the method and path (no query string) are on the list. Read only: no PUT, PATCH or DELETE can pass. */
export function assertAllowedRequest(method: string, path: string): void {
  if (!JIRA_ALLOWED_REQUESTS.some((r) => r.method === method && r.pattern.test(path))) {
    throw new JiraError(`${method} ${path}: this request is not on the client's list of allowed requests.`);
  }
}

interface RequestSpec {
  method: Method;
  /** Path under the base URL, without a query string. Used in error messages. */
  path: string;
  query?: URLSearchParams;
  body?: unknown;
  boardId?: number;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const HTTP_DATE = /^[A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/**
 * `Retry-After` as milliseconds: whole seconds, or an HTTP date ending in GMT.
 * Anything else (1.5, -5, "2, 3", an ISO date) counts as absent, so the caller backs off instead.
 * A date in the past is 0.
 */
export function parseRetryAfter(value: string | null | undefined, now: number): number | undefined {
  if (value === null || value === undefined) return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) {
    const ms = Number(text) * 1000;
    return Number.isFinite(ms) ? Math.min(ms, Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
  }
  if (HTTP_DATE.test(text)) {
    const at = Date.parse(text);
    if (Number.isNaN(at)) return undefined;
    return Math.max(0, at - now);
  }
  return undefined;
}

/** A wait that came from outside is used only if it is a finite number of 0 or more. */
function cleanWait(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

export function createJiraClient(options: JiraClientOptions): JiraClient {
  const { cloudId, auth } = options;
  if (typeof cloudId !== 'string' || !UUID.test(cloudId)) {
    throw new JiraError('The Jira cloud id must be a UUID.');
  }
  const maxTries = options.maxTries ?? DEFAULT_MAX_TRIES;
  if (!Number.isInteger(maxTries) || maxTries < 1) throw new JiraError('maxTries must be a whole number of at least 1.');
  const maxRetryAfterMs = options.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS;
  if (typeof maxRetryAfterMs !== 'number' || !Number.isFinite(maxRetryAfterMs) || maxRetryAfterMs < 0) {
    throw new JiraError('maxRetryAfterMs must be a finite number of 0 or more.');
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new JiraError('timeoutMs must be a finite number above 0.');
  }
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const warn = options.warn ?? ((message: string) => console.warn(message));
  const timeoutSignal = options.timeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms));
  const baseUrl = `${JIRA_BASE_URL}/${cloudId}`;
  let requests = 0;

  // One queue per client: a request, with its retries, starts only when the one before it has ended.
  let tail: Promise<unknown> = Promise.resolve();
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = tail.then(job);
    tail = run.catch(() => undefined);
    return run;
  }

  async function attempt(spec: RequestSpec): Promise<unknown> {
    const label = `${spec.method} ${spec.path}`;
    assertAllowedRequest(spec.method, spec.path);
    const refusedHeader = `${label}: sign-in gave no usable Authorization header. Check the credentials, the scopes given to them, and the account's project permissions.`;
    let tries = 0;
    let reauthenticated = false;
    for (;;) {
      tries += 1;
      let retry: { error: JiraRateLimitError | JiraUnavailableError; waitMs?: number } | null = null;

      let header: unknown = null;
      try {
        header = await auth.authorization();
      } catch (err) {
        // Whatever auth threw is dropped: it may carry a secret. Only the kind and a wait survive.
        if (err instanceof JiraRateLimitError) {
          const waitMs = cleanWait(err.retryAfterMs);
          retry = { error: new JiraRateLimitError(`${label}: sign-in was rate limited`, { tries, retryAfterMs: waitMs }), waitMs };
        } else if (err instanceof JiraUnavailableError) {
          const waitMs = cleanWait(err.retryAfterMs);
          retry = { error: new JiraUnavailableError(`${label}: sign-in was unavailable`, { tries, retryAfterMs: waitMs }), waitMs };
        } else {
          throw new JiraAuthError(`${label}: sign-in failed. Check the credentials, the scopes given to them, and the account's project permissions.`);
        }
      }

      if (!retry) {
        if (typeof header !== 'string' || !HEADER_VALUE.test(header) || header.trim() === '') throw new JiraAuthError(refusedHeader);
        const url = `${baseUrl}${spec.path}${spec.query?.toString() ? `?${spec.query.toString()}` : ''}`;
        const headers: Record<string, string> = { Authorization: header, Accept: 'application/json' };
        if (spec.body !== undefined) headers['Content-Type'] = 'application/json';
        let res: Response | null = null;
        let text = '';
        try {
          requests += 1;
          res = await (options.fetch ?? globalThis.fetch)(url, {
            method: spec.method,
            headers,
            body: spec.body === undefined ? undefined : JSON.stringify(spec.body),
            redirect: 'error',
            signal: timeoutSignal(timeoutMs),
          });
          // The body is read here, inside the same guard, so a connection cut part-way through is a network error.
          if (res.ok) text = await res.text();
          else void res.body?.cancel().catch(() => undefined);
        } catch {
          // The cause is dropped on purpose: it could echo the request.
          res = null;
          retry = { error: new JiraUnavailableError(`${label}: network error`, { tries }) };
        }

        if (res) {
          const status = res.status;
          if (res.ok) {
            try {
              return JSON.parse(text);
            } catch {
              throw new JiraError(`${label}: the response was not valid JSON (status ${status})`);
            }
          }
          if (status === 401) {
            let again = false;
            try {
              again = !reauthenticated && auth.invalidate() === true;
            } catch {
              again = false;
            }
            if (again) {
              // The one retry with a new header does not use up a try.
              reauthenticated = true;
              tries -= 1;
              continue;
            }
            throw new JiraAuthError(`${label}: Jira refused the credentials (401). Check the credentials, the scopes given to them, and the account's project permissions.`);
          }
          if (status === 403) {
            throw new JiraAuthError(`${label}: Jira refused access (403). Check the credentials, the scopes given to them, and the account's project permissions.`);
          }
          if (status === 404) {
            if (spec.boardId !== undefined) {
              throw new JiraNotFoundError(`${label}: board ${spec.boardId} was not found (404)`, { boardId: spec.boardId });
            }
            throw new JiraNotFoundError(`${label}: not found (404)`);
          }
          if (status === 429) {
            const waitMs = parseRetryAfter(res.headers.get('retry-after'), now());
            retry = { error: new JiraRateLimitError(`${label}: rate limited (429)`, { tries, retryAfterMs: waitMs }), waitMs };
          } else if (status === 502 || status === 503 || status === 504) {
            const waitMs = parseRetryAfter(res.headers.get('retry-after'), now());
            retry = { error: new JiraUnavailableError(`${label}: unavailable (${status})`, { tries, retryAfterMs: waitMs }), waitMs };
          } else {
            throw new JiraError(`${label}: unexpected status ${status}`);
          }
        }
      }

      if (!retry) throw new JiraError(`${label}: request failed`);
      const tooLong = retry.waitMs !== undefined && retry.waitMs > maxRetryAfterMs;
      if (tries >= maxTries || tooLong) {
        const e = retry.error;
        const suffix = tooLong
          ? ` (asked to wait longer than ${maxRetryAfterMs} ms, after ${tries} ${tries === 1 ? 'try' : 'tries'})`
          : ` after ${tries} ${tries === 1 ? 'try' : 'tries'}`;
        if (e instanceof JiraRateLimitError) throw new JiraRateLimitError(`${e.message}${suffix}`, { tries, retryAfterMs: e.retryAfterMs });
        throw new JiraUnavailableError(`${e.message}${suffix}`, { tries, retryAfterMs: e.retryAfterMs });
      }
      // Never less than the jittered backoff, so a Retry-After of 0 cannot spin through every try.
      const backoff = random() * Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (tries - 1));
      await sleep(Math.max(backoff, retry.waitMs ?? 0));
    }
  }

  function request<T>(spec: RequestSpec): Promise<T> {
    return enqueue(() => attempt(spec)) as Promise<T>;
  }

  function tooManyPages(what: string): JiraError {
    return new JiraError(`${what} did not end after ${MAX_PAGES} pages. Stopping.`);
  }

  function badShape(label: string): JiraError {
    return new JiraError(`${label}: the response was not in the expected shape, so it was not used.`);
  }

  /** A page token: a non-empty string, or null, absent or empty for none. Anything else is refused. */
  function readToken(label: string, body: Record<string, unknown>): string | undefined {
    const token = body.nextPageToken;
    if (token === undefined || token === null || token === '') return undefined;
    if (typeof token !== 'string') throw badShape(label);
    return token;
  }

  function readIsLast(label: string, body: Record<string, unknown>, required: boolean): boolean | undefined {
    const isLast = body.isLast;
    if (isLast === undefined) {
      if (required) throw badShape(label);
      return undefined;
    }
    if (typeof isLast !== 'boolean') throw badShape(label);
    return isLast;
  }

  const SEARCH_LABEL = 'POST /rest/api/3/search/jql';
  const CHANGELOG_LABEL = 'POST /rest/api/3/changelog/bulkfetch';

  async function* searchAll(jql: string, fields: string[]): AsyncGenerator<JiraIssue[]> {
    let sentToken: string | undefined;
    for (let page = 1; ; page += 1) {
      if (page > MAX_PAGES) throw tooManyPages(SEARCH_LABEL);
      const body: Record<string, unknown> = { jql, fields, maxResults: SEARCH_PAGE_SIZE };
      if (sentToken !== undefined) body.nextPageToken = sentToken;
      const res = await request<unknown>({ method: 'POST', path: '/rest/api/3/search/jql', body });
      if (!isRecord(res) || !Array.isArray(res.issues)) throw badShape(SEARCH_LABEL);
      for (const issue of res.issues) {
        if (!isRecord(issue) || !isNonEmptyString(issue.id)) throw badShape(SEARCH_LABEL);
      }
      const token = readToken(SEARCH_LABEL, res);
      const isLast = readIsLast(SEARCH_LABEL, res, false);
      if (isLast === true && token) {
        warn(`${SEARCH_LABEL}: isLast is true but a nextPageToken came back. Reading on.`);
      } else if (isLast === false && !token) {
        // Jira has said the list is incomplete and given no way to read the rest: never pass this off as the whole list.
        throw new JiraError(`${SEARCH_LABEL}: isLast is false but no nextPageToken came back, so the list is incomplete.`);
      }
      if (token !== undefined && token === sentToken) {
        throw new JiraError(`${SEARCH_LABEL}: Jira sent the same nextPageToken twice, so the pages would not end.`);
      }
      yield res.issues as JiraIssue[];
      if (!token) return;
      sentToken = token;
    }
  }

  return {
    async fields() {
      const label = 'GET /rest/api/3/field';
      const res = await request<unknown>({ method: 'GET', path: '/rest/api/3/field' });
      if (!Array.isArray(res) || !res.every((f) => isRecord(f) && isNonEmptyString(f.id) && typeof f.name === 'string')) throw badShape(label);
      return res as JiraField[];
    },

    async statuses() {
      const label = 'GET /rest/api/3/status';
      const res = await request<unknown>({ method: 'GET', path: '/rest/api/3/status' });
      if (!Array.isArray(res) || !res.every((s) => isRecord(s) && isNonEmptyString(s.id) && typeof s.name === 'string')) throw badShape(label);
      return res as JiraStatus[];
    },

    searchAll(jql, fields) {
      return { [Symbol.asyncIterator]: () => searchAll(jql, fields) };
    },

    async changelogs(issueIds) {
      const result = new Map<string, JiraHistory[]>();
      const unique = [...new Set(issueIds)];
      for (const batch of chunk(unique, CHANGELOG_BATCH_SIZE)) {
        let sentToken: string | undefined;
        for (let page = 1; ; page += 1) {
          if (page > MAX_PAGES) throw tooManyPages(CHANGELOG_LABEL);
          const body: Record<string, unknown> = { issueIdsOrKeys: batch };
          if (sentToken !== undefined) body.nextPageToken = sentToken;
          const res = await request<unknown>({ method: 'POST', path: '/rest/api/3/changelog/bulkfetch', body });
          if (!isRecord(res) || !Array.isArray(res.issueChangeLogs)) throw badShape(CHANGELOG_LABEL);
          const token = readToken(CHANGELOG_LABEL, res);
          const entries = res.issueChangeLogs as unknown[];
          for (const entry of entries) {
            if (!isRecord(entry) || !isNonEmptyString(entry.issueId) || !Array.isArray(entry.changeHistories)) throw badShape(CHANGELOG_LABEL);
          }
          if (token !== undefined && token === sentToken) {
            throw new JiraError(`${CHANGELOG_LABEL}: Jira sent the same nextPageToken twice, so the pages would not end.`);
          }
          for (const entry of entries as JiraBulkChangelogPage['issueChangeLogs']) {
            const list = result.get(entry.issueId);
            if (list) list.push(...entry.changeHistories);
            else result.set(entry.issueId, [...entry.changeHistories]);
          }
          if (!token) break;
          sentToken = token;
        }
      }
      return result;
    },

    async sprints(boardId) {
      if (!Number.isInteger(boardId) || boardId <= 0) throw new JiraError('A board id must be a positive whole number.');
      const label = 'GET /rest/agile/1.0/board/{id}/sprint';
      const out: JiraSprint[] = [];
      const seen = new Set<number>();
      let startAt = 0;
      for (let page = 1; ; page += 1) {
        if (page > MAX_PAGES) throw tooManyPages(label);
        const query = new URLSearchParams({ startAt: String(startAt), maxResults: String(SPRINT_PAGE_SIZE) });
        const res = await request<unknown>({ method: 'GET', path: `/rest/agile/1.0/board/${boardId}/sprint`, query, boardId });
        if (!isRecord(res) || !Array.isArray(res.values)) throw badShape(label);
        const isLast = readIsLast(label, res, true);
        const values = res.values as unknown[];
        for (const v of values) {
          if (!isRecord(v) || typeof v.id !== 'number') throw badShape(label);
        }
        for (const v of values as JiraSprint[]) {
          if (!seen.has(v.id)) {
            seen.add(v.id);
            out.push(v);
          }
        }
        if (isLast === true) break;
        if (values.length === 0) throw new JiraError(`${label}: an empty page was marked isLast: false, so the list may be incomplete.`);
        startAt += values.length;
      }
      return out;
    },

    async users(accountIds) {
      const label = 'GET /rest/api/3/user/bulk';
      const out: JiraUser[] = [];
      const seen = new Set<string>();
      const unique = [...new Set(accountIds)];
      for (const batch of chunk(unique, USER_BATCH_SIZE)) {
        let startAt = 0;
        for (let page = 1; ; page += 1) {
          if (page > MAX_PAGES) throw tooManyPages(label);
          const query = new URLSearchParams();
          for (const id of batch) query.append('accountId', id);
          query.set('startAt', String(startAt));
          query.set('maxResults', String(USER_BATCH_SIZE));
          const res = await request<unknown>({ method: 'GET', path: '/rest/api/3/user/bulk', query });
          if (!isRecord(res) || !Array.isArray(res.values)) throw badShape(label);
          const isLast = readIsLast(label, res, true);
          const values = res.values as unknown[];
          for (const v of values) {
            if (!isRecord(v) || !isNonEmptyString(v.accountId)) throw badShape(label);
          }
          for (const v of values as JiraUser[]) {
            if (!seen.has(v.accountId)) {
              seen.add(v.accountId);
              out.push(v);
            }
          }
          if (isLast === true) break;
          if (values.length === 0) throw new JiraError(`${label}: an empty page was marked isLast: false, so the list may be incomplete.`);
          startAt += values.length;
        }
      }
      return out;
    },

    async idsInScope(jql) {
      const ids: string[] = [];
      for await (const page of searchAll(jql, ['id'])) for (const issue of page) ids.push(issue.id);
      return ids;
    },

    get requestCount() {
      return requests;
    },
  };
}
