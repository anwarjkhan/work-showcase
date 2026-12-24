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
import { JiraError } from './errors';
import { assertRequest, createJiraTransport, type AllowedRequest, type JiraMeter, type JiraTransportOptions } from './transport';
import type {
  JiraBulkChangelogPage,
  JiraChangelogHistory,
  JiraFieldDefinition,
  JiraIssue,
  JiraSprint,
  JiraStatus,
  JiraUser,
} from './types';

export {
  DEFAULT_MAX_RETRY_AFTER_MS,
  DEFAULT_MAX_TRIES,
  DEFAULT_TIMEOUT_MS,
  JIRA_BASE_URL,
  parseRetryAfter,
  type JiraAuth,
  type JiraMeter,
  type MeterKind,
} from './transport';

export type JiraField = JiraFieldDefinition;
export type JiraHistory = JiraChangelogHistory;

export interface JiraClientOptions extends JiraTransportOptions {
  /** Charges every request against the hourly limit. Tests use `testMeter()`. */
  meter: JiraMeter;
  /** Where cross-check warnings go. Defaults to `console.warn`. */
  warn?: (message: string) => void;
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
  /** Reconcile: `fields=id,security` only. Each id says whether its issue has a security level, so the caller can drop it. */
  idsInScope(jql: string): Promise<{ id: string; restricted: boolean }[]>;
  /** The meter the client charges. A run takes it over to hold it to its reservation. */
  readonly meter: JiraMeter;
  /** Requests sent to Jira, retries included. Sign-in calls are not counted. */
  readonly requestCount: number;
}

import { CHANGELOG_BATCH_SIZE, SEARCH_PAGE_SIZE, SPRINT_PAGE_SIZE, USER_BATCH_SIZE } from './page-sizes';
export { CHANGELOG_BATCH_SIZE, SEARCH_PAGE_SIZE, SPRINT_PAGE_SIZE, USER_BATCH_SIZE };
/** A token loop cannot run for ever. */
export const MAX_PAGES = 10_000;

/** Every request the client may send. Checked on each request just before it goes out. */
export const JIRA_ALLOWED_REQUESTS: readonly AllowedRequest[] = [
  { method: 'GET', label: '/rest/api/3/field', pattern: /^\/rest\/api\/3\/field$/ },
  { method: 'GET', label: '/rest/api/3/status', pattern: /^\/rest\/api\/3\/status$/ },
  { method: 'POST', label: '/rest/api/3/search/jql', pattern: /^\/rest\/api\/3\/search\/jql$/ },
  { method: 'POST', label: '/rest/api/3/changelog/bulkfetch', pattern: /^\/rest\/api\/3\/changelog\/bulkfetch$/ },
  { method: 'GET', label: '/rest/agile/1.0/board/{id}/sprint', pattern: /^\/rest\/agile\/1\.0\/board\/[1-9]\d*\/sprint$/ },
  { method: 'GET', label: '/rest/api/3/user/bulk', pattern: /^\/rest\/api\/3\/user\/bulk$/ },
];

/** Throws unless the method and path (no query string) are on the list. Read only: no PUT, PATCH or DELETE can pass. */
export function assertAllowedRequest(method: string, path: string): void {
  assertRequest(JIRA_ALLOWED_REQUESTS, method, path);
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

export function createJiraClient(options: JiraClientOptions): JiraClient {
  const transport = createJiraTransport(options, JIRA_ALLOWED_REQUESTS);
  const { request } = transport;
  const warn = options.warn ?? ((message: string) => console.warn(message));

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
      const res = await request<unknown>({ method: 'POST', path: '/rest/api/3/search/jql', body, kind: 'search' });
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
      options.meter.items('search', res.issues.length);
      yield res.issues as JiraIssue[];
      if (!token) return;
      sentToken = token;
    }
  }

  return {
    async fields() {
      const label = 'GET /rest/api/3/field';
      const res = await request<unknown>({ method: 'GET', path: '/rest/api/3/field', kind: 'fields' });
      if (!Array.isArray(res) || !res.every((f) => isRecord(f) && isNonEmptyString(f.id) && typeof f.name === 'string')) throw badShape(label);
      return res as JiraField[];
    },

    async statuses() {
      const label = 'GET /rest/api/3/status';
      const res = await request<unknown>({ method: 'GET', path: '/rest/api/3/status', kind: 'statuses' });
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
          const res = await request<unknown>({ method: 'POST', path: '/rest/api/3/changelog/bulkfetch', body, kind: 'changelogs' });
          if (!isRecord(res) || !Array.isArray(res.issueChangeLogs)) throw badShape(CHANGELOG_LABEL);
          const token = readToken(CHANGELOG_LABEL, res);
          const entries = res.issueChangeLogs as unknown[];
          for (const entry of entries) {
            if (!isRecord(entry) || !isNonEmptyString(entry.issueId) || !Array.isArray(entry.changeHistories)) throw badShape(CHANGELOG_LABEL);
          }
          if (token !== undefined && token === sentToken) {
            throw new JiraError(`${CHANGELOG_LABEL}: Jira sent the same nextPageToken twice, so the pages would not end.`);
          }
          // An item is one issue, however many history entries it holds.
          options.meter.items('changelogs', entries.length);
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
        const res = await request<unknown>({ method: 'GET', path: `/rest/agile/1.0/board/${boardId}/sprint`, query, boardId, kind: 'sprints' });
        if (isRecord(res) && Array.isArray(res.values)) options.meter.items('sprints', res.values.length);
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
          const res = await request<unknown>({ method: 'GET', path: '/rest/api/3/user/bulk', query, kind: 'users' });
          if (isRecord(res) && Array.isArray(res.values)) options.meter.items('users', res.values.length);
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
      const ids: { id: string; restricted: boolean }[] = [];
      for await (const page of searchAll(jql, ['id', 'security']))
        for (const issue of page) {
          const security = (issue.fields as { security?: unknown } | undefined)?.security;
          ids.push({ id: issue.id, restricted: security !== undefined && security !== null });
        }
      return ids;
    },

    meter: options.meter,

    get requestCount() {
      return transport.requestCount;
    },
  };
}
