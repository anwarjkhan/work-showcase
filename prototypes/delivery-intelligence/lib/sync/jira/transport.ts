/**
 * How every Jira client in the app sends a request: to one fixed address, one at a time, with retries
 * on 429, 502, 503, 504 and network errors (a connection cut mid-body and a request that outlasts
 * `timeoutMs` included). Each client brings its own list of allowed requests, and no other can pass.
 *
 * It never holds a credential: it asks `JiraAuth` for the Authorization header value on every try and
 * puts it in that one header. Nothing here logs, stores or throws that value, and nothing an auth
 * object throws reaches the caller.
 */
import { bodyNamesLevel, JiraAuthError, JiraBadRequestError, JiraError, JiraNotFoundError, JiraRateLimitError, JiraUnavailableError, type SignInReason } from './errors';

export interface JiraAuth {
  readonly kind: 'api-token' | 'client-credentials';
  /** The full Authorization header value. May fetch a new token first, within the client's `timeoutMs` when given. */
  authorization(request?: { timeoutMs?: number }): Promise<string>;
  /** Called after a 401. Drops any cached token; true when one retry with a new header is worth trying. */
  invalidate(): boolean;
}

export interface JiraTransportOptions {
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
  /** Injected in tests, so none waits in real time. Defaults to `AbortSignal.timeout`. */
  timeoutSignal?: (ms: number) => AbortSignal;
  /** Tries in all, the first included. Default 5. */
  maxTries?: number;
  /** A Retry-After longer than this is not waited for: the error is thrown at once. Finite, 0 or more. Default 5 minutes. */
  maxRetryAfterMs?: number;
  /** One request, response body included, may take this long before it counts as a network error. Finite, above 0. Default 60 seconds. */
  timeoutMs?: number;
  /** The points meter of the sync (packet 12, 4.2). The estate scan has none. */
  meter?: JiraMeter;
  /** Called just before each request goes out, retries included. Throw to stop it, for a request budget. Not awaited, so never async. */
  beforeRequest?: () => void;
}

export type MeterKind = 'search' | 'changelogs' | 'users' | 'sprints' | 'fields' | 'statuses';

export interface JiraMeter {
  /** Before every try, retries included, before the sign-in call. Throws (or rejects with) JiraBudgetError to stop. */
  beforeRequest(label: string, attempt: number): void | Promise<void>;
  /** After every try: charges the try and reads the rate-limit headers. A try with no response passes empty headers. */
  afterResponse(label: string, headers: Headers): void;
  /** After a page is parsed: charges its items. */
  items(label: string, items: number): void;
}

export const JIRA_BASE_URL = 'https://api.atlassian.com/ex/jira';
export const DEFAULT_MAX_TRIES = 5;
export const DEFAULT_MAX_RETRY_AFTER_MS = 5 * 60 * 1000;
export const DEFAULT_TIMEOUT_MS = 60 * 1000;
const MAX_BACKOFF_MS = 30_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Printable ASCII, so `fetch` cannot refuse it and nothing can smuggle in a line break. */
const HEADER_VALUE = /^[\x20-\x7e]+$/;

type Method = 'GET' | 'POST';

/** A request a client may send. `pattern` matches the path alone, without a query string. */
export interface AllowedRequest {
  method: Method;
  label: string;
  pattern: RegExp;
}

/** Throws unless the method and path (no query string) are on the list. */
export function assertRequest(allowed: readonly AllowedRequest[], method: string, path: string): void {
  if (!allowed.some((r) => r.method === method && r.pattern.test(path))) {
    throw new JiraError(`${method} ${path}: this request is not on the client's list of allowed requests.`);
  }
}

export interface RequestSpec {
  method: Method;
  /** Path under the base URL, without a query string. Used in error messages. */
  path: string;
  query?: URLSearchParams;
  body?: unknown;
  boardId?: number;
  /** What the meter charges for. */
  kind?: MeterKind;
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

/**
 * What the client says when sign-in fails, one fixed sentence per reason (review 2.2b, S1). Only the reason code is
 * read from what sign-in threw, and the status, which is checked to be a number; never its message, cause or any other
 * property, so nothing the token endpoint sent can reach a run record or a command's output.
 */
export const SIGN_IN_SENTENCES: Readonly<Record<SignInReason, string>> = Object.freeze({
  input: 'sign-in failed: a sign-in credential is blank or not usable. Check the sign-in variables.',
  'refused-400': 'sign-in was refused (400): the token request was not accepted. Check the client id, and that the app may use client credentials.',
  'refused-401': 'sign-in was refused (401): the client id or secret was not accepted. Check both.',
  'refused-403': 'sign-in was refused (403): the app may not get a token. Check its access to this site.',
  refused: 'sign-in was refused by the token endpoint',
  redirect: 'sign-in failed: the token endpoint answered with a redirect, which is never followed.',
  json: 'sign-in failed: the token response was not valid JSON.',
  'access-token': 'sign-in failed: the token response had no usable access_token.',
  'token-type': 'sign-in failed: the token response had no token_type of Bearer.',
  expiry: 'sign-in failed: the token response gave an expires_in that is missing or out of range.',
});
/** For anything sign-in throws that carries no reason from the list. */
export const SIGN_IN_FAILED = "sign-in failed. Check the credentials, the scopes given to them, and the account's project permissions.";

/** ` (503)` for a status that is a whole number in range, else nothing. */
function statusOf(value: unknown): string {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599 ? ` (${value})` : '';
}

/** The sentence for a sign-in that failed. A getter that throws, or a reason off the list, gets the general one. */
function signInFailed(err: unknown): string {
  try {
    if (!(err instanceof JiraAuthError)) return SIGN_IN_FAILED;
    const reason: unknown = err.reason;
    if (typeof reason !== 'string' || !Object.hasOwn(SIGN_IN_SENTENCES, reason)) return SIGN_IN_FAILED;
    const sentence = SIGN_IN_SENTENCES[reason as SignInReason];
    return reason === 'refused' ? `${sentence}${statusOf(err.signInStatus)}.` : sentence;
  } catch {
    return SIGN_IN_FAILED;
  }
}

/** The sentence for a sign-in service that could not be used for now. */
function signInUnavailable(err: JiraUnavailableError): string {
  try {
    if (err.reason === 'network') return 'sign-in was unavailable (network error)';
    if (err.reason === 'timeout') return 'sign-in was unavailable (timed out)';
    if (err.reason === 'unavailable') return `sign-in was unavailable${statusOf(err.signInStatus)}`;
  } catch {
    // As below.
  }
  return 'sign-in was unavailable';
}

export interface JiraTransport {
  request<T>(spec: RequestSpec): Promise<T>;
  /** Requests sent to Jira, retries included. Sign-in calls are not counted. */
  readonly requestCount: number;
}

export function createJiraTransport(options: JiraTransportOptions, allowed: readonly AllowedRequest[]): JiraTransport {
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
    assertRequest(allowed, spec.method, spec.path);
    const refusedHeader = `${label}: sign-in gave no usable Authorization header. Check the credentials, the scopes given to them, and the account's project permissions.`;
    let tries = 0;
    let reauthenticated = false;
    for (;;) {
      tries += 1;
      const kind = spec.kind ?? label;
      // Outside every try, so a JiraBudgetError is never retried or turned into another error.
      await options.meter?.beforeRequest(kind, tries);
      let retry: { error: JiraRateLimitError | JiraUnavailableError; waitMs?: number } | null = null;

      let header: unknown = null;
      try {
        header = await auth.authorization({ timeoutMs });
      } catch (err) {
        // Whatever auth threw is dropped: it may carry a secret. Only the kind and a wait survive.
        if (err instanceof JiraRateLimitError) {
          const waitMs = cleanWait(err.retryAfterMs);
          retry = { error: new JiraRateLimitError(`${label}: sign-in was rate limited`, { tries, retryAfterMs: waitMs }), waitMs };
        } else if (err instanceof JiraUnavailableError) {
          const waitMs = cleanWait(err.retryAfterMs);
          retry = { error: new JiraUnavailableError(`${label}: ${signInUnavailable(err)}`, { tries, retryAfterMs: waitMs }), waitMs };
        } else {
          throw new JiraAuthError(`${label}: ${signInFailed(err)}`);
        }
      }

      if (!retry) {
        if (typeof header !== 'string' || !HEADER_VALUE.test(header) || header.trim() === '') throw new JiraAuthError(refusedHeader);
        options.beforeRequest?.();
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
          // A 400 body is read only to see whether it names the field level (packet 13, 6.2 item 1); it is never kept.
          if (res.ok || res.status === 400) text = await res.text();
          else void res.body?.cancel().catch(() => undefined);
        } catch {
          // The cause is dropped on purpose: it could echo the request.
          res = null;
          retry = { error: new JiraUnavailableError(`${label}: network error`, { tries }) };
        }
        options.meter?.afterResponse(kind, res?.headers ?? new Headers());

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
            throw new JiraAuthError(`${label}: Jira refused the credentials (401). Check the credentials, the scopes given to them, and the account's project permissions.`, 401);
          }
          if (status === 403) {
            throw new JiraAuthError(`${label}: Jira refused access (403). Check the credentials, the scopes given to them, and the account's project permissions.`, 403);
          }
          if (status === 400) throw new JiraBadRequestError(`${label}: unexpected status 400`, bodyNamesLevel(text));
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

  return {
    request,
    get requestCount() {
      return requests;
    },
  };
}
