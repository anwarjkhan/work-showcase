/**
 * A read-only Jira Cloud client. Every call goes to
 * `https://api.atlassian.com/ex/jira/{cloudId}`, one request at a time, with
 * retries on 429, 503 and network errors. The client never holds a credential:
 * it asks `JiraAuth` for the Authorization header value on every try and puts
 * it in that one header. Nothing here logs, stores or throws that value.
 */
import { JiraAuthError, JiraError, JiraNotFoundError, JiraRateLimitError, JiraUnavailableError } from './errors';
import type {
  JiraBulkChangelogPage,
  JiraChangelogHistory,
  JiraFieldDefinition,
  JiraIssue,
  JiraSearchPage,
  JiraSprint,
  JiraSprintPage,
  JiraStatus,
  JiraUser,
  JiraUserBulkPage,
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
  /** Tries in all, the first included. Default 5. */
  maxTries?: number;
  /** A Retry-After longer than this is not waited for: the error is thrown at once. Default 5 minutes. */
  maxRetryAfterMs?: number;
}

export interface JiraClient {
  fields(): Promise<JiraField[]>;
  statuses(): Promise<JiraStatus[]>;
  /** One page at a time. */
  searchAll(jql: string, fields: string[]): AsyncIterable<JiraIssue[]>;
  changelogs(issueIds: string[]): Promise<Map<string, JiraHistory[]>>;
  sprints(boardId: number): Promise<JiraSprint[]>;
  users(accountIds: string[]): Promise<JiraUser[]>;
  /** Reconcile: `fields=id` only. */
  idsInScope(jql: string): Promise<string[]>;
  /** Requests sent to Jira, retries included. Sign-in calls are not counted. */
  readonly requestCount: number;
}

export const JIRA_BASE_URL = 'https://api.atlassian.com/ex/jira';
export const DEFAULT_MAX_TRIES = 5;
export const SEARCH_PAGE_SIZE = 100;
export const CHANGELOG_BATCH_SIZE = 1000;
export const SPRINT_PAGE_SIZE = 50;
export const USER_BATCH_SIZE = 50;
/** A token loop cannot run for ever. */
export const MAX_PAGES = 10_000;
export const DEFAULT_MAX_RETRY_AFTER_MS = 5 * 60 * 1000;
const MAX_BACKOFF_MS = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Method = 'GET' | 'POST';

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

/** `Retry-After` as milliseconds: whole seconds, or an HTTP date. Undefined when absent or unreadable. */
function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (value === null) return undefined;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, at - now);
}

export function createJiraClient(options: JiraClientOptions): JiraClient {
  const { cloudId, auth } = options;
  if (typeof cloudId !== 'string' || !UUID.test(cloudId)) {
    throw new JiraError('The Jira cloud id must be a UUID.');
  }
  const maxTries = options.maxTries ?? DEFAULT_MAX_TRIES;
  if (!Number.isInteger(maxTries) || maxTries < 1) throw new JiraError('maxTries must be a whole number of at least 1.');
  const maxRetryAfterMs = options.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const warn = options.warn ?? ((message: string) => console.warn(message));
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
    let tries = 0;
    let reauthenticated = false;
    for (;;) {
      tries += 1;
      let retry: { error: JiraRateLimitError | JiraUnavailableError; waitMs?: number } | null = null;

      let header: string | null = null;
      try {
        header = await auth.authorization();
      } catch (err) {
        if (err instanceof JiraRateLimitError) {
          retry = { error: new JiraRateLimitError(`${label}: sign-in was rate limited`, { tries, retryAfterMs: err.retryAfterMs }), waitMs: err.retryAfterMs };
        } else if (err instanceof JiraUnavailableError) {
          retry = { error: new JiraUnavailableError(`${label}: sign-in was unavailable`, { tries, retryAfterMs: err.retryAfterMs }), waitMs: err.retryAfterMs };
        } else if (err instanceof JiraAuthError) {
          throw err;
        } else {
          // Anything else is a bug in the auth object. Say nothing about it: it may carry a secret.
          throw new JiraAuthError(`${label}: sign-in failed. Check the credentials, the scopes given to them, and the account's project permissions.`);
        }
      }

      if (header !== null) {
        const url = `${baseUrl}${spec.path}${spec.query?.toString() ? `?${spec.query.toString()}` : ''}`;
        const headers: Record<string, string> = { Authorization: header, Accept: 'application/json' };
        if (spec.body !== undefined) headers['Content-Type'] = 'application/json';
        let res: Response | null = null;
        try {
          requests += 1;
          res = await (options.fetch ?? globalThis.fetch)(url, {
            method: spec.method,
            headers,
            body: spec.body === undefined ? undefined : JSON.stringify(spec.body),
            redirect: 'error',
          });
        } catch {
          // The cause is dropped on purpose: it could echo the request.
          retry = { error: new JiraUnavailableError(`${label}: network error`, { tries }) };
        }

        if (res) {
          const status = res.status;
          if (res.ok) {
            try {
              return await res.json();
            } catch {
              throw new JiraError(`${label}: the response was not valid JSON (status ${status})`);
            }
          }
          if (status === 401) {
            if (!reauthenticated && auth.invalidate()) {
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
          } else if (status === 503 || status === 502 || status === 504) {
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
        const suffix = tooLong ? ` (asked to wait longer than ${maxRetryAfterMs} ms, after ${tries} ${tries === 1 ? 'try' : 'tries'})` : ` after ${tries} ${tries === 1 ? 'try' : 'tries'}`;
        if (e instanceof JiraRateLimitError) throw new JiraRateLimitError(`${e.message}${suffix}`, { tries, retryAfterMs: e.retryAfterMs });
        throw new JiraUnavailableError(`${e.message}${suffix}`, { tries, retryAfterMs: e.retryAfterMs });
      }
      const backoff = random() * Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (tries - 1));
      await sleep(retry.waitMs ?? backoff);
    }
  }

  function request<T>(spec: RequestSpec): Promise<T> {
    return enqueue(() => attempt(spec)) as Promise<T>;
  }

  function tooManyPages(what: string): JiraError {
    return new JiraError(`${what} did not end after ${MAX_PAGES} pages. Stopping.`);
  }

  async function* searchAll(jql: string, fields: string[]): AsyncGenerator<JiraIssue[]> {
    let nextPageToken: string | undefined;
    for (let page = 1; ; page += 1) {
      if (page > MAX_PAGES) throw tooManyPages('POST /rest/api/3/search/jql');
      const body: Record<string, unknown> = { jql, fields, maxResults: SEARCH_PAGE_SIZE };
      if (nextPageToken !== undefined) body.nextPageToken = nextPageToken;
      const res = await request<JiraSearchPage>({ method: 'POST', path: '/rest/api/3/search/jql', body });
      const token = res.nextPageToken || undefined;
      if (res.isLast === true && token) {
        warn('POST /rest/api/3/search/jql: isLast is true but a nextPageToken came back. Trusting the token.');
      } else if (res.isLast === false && !token) {
        warn('POST /rest/api/3/search/jql: isLast is false but no nextPageToken came back. Trusting the token.');
      }
      yield res.issues ?? [];
      if (!token) return;
      nextPageToken = token;
    }
  }

  return {
    fields: () => request<JiraField[]>({ method: 'GET', path: '/rest/api/3/field' }),
    statuses: () => request<JiraStatus[]>({ method: 'GET', path: '/rest/api/3/status' }),

    searchAll(jql, fields) {
      return { [Symbol.asyncIterator]: () => searchAll(jql, fields) };
    },

    async changelogs(issueIds) {
      const result = new Map<string, JiraHistory[]>();
      const unique = [...new Set(issueIds)];
      for (const id of unique) result.set(id, []);
      for (const batch of chunk(unique, CHANGELOG_BATCH_SIZE)) {
        let nextPageToken: string | undefined;
        for (let page = 1; ; page += 1) {
          if (page > MAX_PAGES) throw tooManyPages('POST /rest/api/3/changelog/bulkfetch');
          const body: Record<string, unknown> = { issueIdsOrKeys: batch };
          if (nextPageToken !== undefined) body.nextPageToken = nextPageToken;
          const res = await request<JiraBulkChangelogPage>({ method: 'POST', path: '/rest/api/3/changelog/bulkfetch', body });
          for (const entry of res.issueChangeLogs ?? []) {
            const list = result.get(entry.issueId);
            if (list) list.push(...entry.changeHistories);
            else result.set(entry.issueId, [...entry.changeHistories]);
          }
          if (!res.nextPageToken) break;
          nextPageToken = res.nextPageToken;
        }
      }
      return result;
    },

    async sprints(boardId) {
      if (!Number.isInteger(boardId) || boardId <= 0) throw new JiraError('A board id must be a positive whole number.');
      const out: JiraSprint[] = [];
      let startAt = 0;
      for (let page = 1; ; page += 1) {
        if (page > MAX_PAGES) throw tooManyPages('GET /rest/agile/1.0/board/{id}/sprint');
        const query = new URLSearchParams({ startAt: String(startAt), maxResults: String(SPRINT_PAGE_SIZE) });
        const res = await request<JiraSprintPage>({ method: 'GET', path: `/rest/agile/1.0/board/${boardId}/sprint`, query, boardId });
        const values = res.values ?? [];
        out.push(...values);
        if (res.isLast === true || values.length === 0) break;
        startAt += values.length;
      }
      return out;
    },

    async users(accountIds) {
      const out: JiraUser[] = [];
      const unique = [...new Set(accountIds)];
      for (const batch of chunk(unique, USER_BATCH_SIZE)) {
        let startAt = 0;
        for (let page = 1; ; page += 1) {
          if (page > MAX_PAGES) throw tooManyPages('GET /rest/api/3/user/bulk');
          const query = new URLSearchParams();
          for (const id of batch) query.append('accountId', id);
          query.set('startAt', String(startAt));
          query.set('maxResults', String(USER_BATCH_SIZE));
          const res = await request<JiraUserBulkPage>({ method: 'GET', path: '/rest/api/3/user/bulk', query });
          const values = res.values ?? [];
          out.push(...values);
          if (res.isLast === true || values.length === 0) break;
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
