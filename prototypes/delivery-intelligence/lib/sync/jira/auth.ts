/**
 * The two ways to sign in to Jira Cloud. Secrets, headers and tokens live only
 * in closures: an auth object shows nothing but its `kind` when it is logged,
 * inspected or serialised, and nothing here logs or writes to disk.
 *
 * Errors hold fixed text and a status, never a cause, a value or a response
 * body, because any of those can quote the request and so the secret. Failures
 * are reported, not retried: waiting and retrying belong to the client.
 */
import { DEFAULT_TIMEOUT_MS, parseRetryAfter, type JiraAuth } from './client';
import { JiraAuthError, JiraRateLimitError, JiraUnavailableError, type SignInReason } from './errors';

export interface ApiTokenAuthOptions {
  email: string;
  apiToken: string;
}

export interface ClientCredentialsAuthOptions {
  clientId: string;
  clientSecret: string;
  /** Injected in tests. */
  fetch?: typeof fetch;
  /** Injected in tests. Milliseconds since the epoch. */
  now?: () => number;
  /** Injected in tests, so none waits in real time. Defaults to `AbortSignal.timeout`. */
  timeoutSignal?: (ms: number) => AbortSignal;
}

/** A constant, not a setting: the client secret can be sent nowhere else. */
export const TOKEN_URL = 'https://auth.atlassian.com/oauth/token';
const LABEL = `POST ${TOKEN_URL}`;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** A token said to last longer than a day is refused (review 2.2b, N2): nothing would ask for a new one for years. */
const MAX_EXPIRES_IN_S = 24 * 60 * 60;
/** Printable ASCII with no spaces: it goes into a header as it is. */
const ACCESS_TOKEN = /^[\x21-\x7e]+$/;

/** Every sign-in failure carries its reason, so the client can say which it was without passing on this error. */
const refuse = (message: string, reason: SignInReason, status?: number) => new JiraAuthError(message, undefined, { reason, ...(status === undefined ? {} : { status }) });

function requireText(value: unknown, name: string): void {
  if (typeof value !== 'string' || value.trim() === '') throw refuse(`Sign-in needs a non-empty ${name}.`, 'input');
}

/** `redirect: 'error'` makes fetch reject with a TypeError whose cause says so. Only that fixed text is compared; nothing of it is kept. */
function isRefusedRedirect(e: unknown): boolean {
  try {
    const cause = (e as { cause?: unknown }).cause;
    return e instanceof TypeError && cause instanceof Error && cause.message === 'unexpected redirect';
  } catch {
    return false;
  }
}

export function apiTokenAuth({ email, apiToken }: ApiTokenAuthOptions): JiraAuth {
  requireText(email, 'email');
  requireText(apiToken, 'apiToken');
  // Basic splits at the first colon, so a colon here would move part of the email into the password.
  if (email.includes(':')) throw refuse('The sign-in email must not hold a colon.', 'input');
  const header = `Basic ${Buffer.from(`${email}:${apiToken}`, 'utf8').toString('base64')}`;
  return Object.freeze<JiraAuth>({
    kind: 'api-token',
    authorization: async () => header,
    // The same token would be refused again.
    invalidate: () => false,
  });
}

interface Token {
  header: string;
  /** From this time on, a new token is fetched. */
  refreshAt: number;
}

/** Reads a 200 from the token endpoint. `requestedAt` starts the clock, so a slow answer cannot stretch a token's life. */
function readToken(text: string, requestedAt: number): Token {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // The parser's own message quotes the text.
    throw refuse(`${LABEL}: the response was not valid JSON (status 200)`, 'json');
  }
  const { access_token, expires_in, token_type } = (body !== null && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  if (typeof access_token !== 'string' || !ACCESS_TOKEN.test(access_token)) {
    throw refuse(`${LABEL}: the response had no usable access_token, so it was not used (status 200)`, 'access-token');
  }
  if (typeof token_type !== 'string' || token_type.toLowerCase() !== 'bearer') {
    throw refuse(`${LABEL}: the response had no token_type of Bearer, so it was not used (status 200)`, 'token-type');
  }
  if (typeof expires_in !== 'number' || !Number.isFinite(expires_in) || expires_in <= 0 || expires_in > MAX_EXPIRES_IN_S) {
    throw refuse(`${LABEL}: the response had an expires_in that is missing or out of range, so it was not used (status 200)`, 'expiry');
  }
  const lifeMs = expires_in * 1000;
  // 5 minutes early, or half-way for a token that lasts under 10 minutes.
  const margin = Math.min(REFRESH_MARGIN_MS, lifeMs / 2);
  return { header: `Bearer ${access_token}`, refreshAt: requestedAt + lifeMs - margin };
}

export function clientCredentialsAuth(options: ClientCredentialsAuthOptions): JiraAuth {
  const { clientId, clientSecret } = options;
  requireText(clientId, 'clientId');
  requireText(clientSecret, 'clientSecret');
  const now = options.now ?? Date.now;
  const timeoutSignal = options.timeoutSignal ?? ((ms: number) => AbortSignal.timeout(ms));

  let cached: Token | null = null;
  let inFlight: Promise<Token> | null = null;

  async function fetchToken(timeoutMs: number): Promise<Token> {
    const requestedAt = now();
    let status: number;
    let retryAfter: string | null;
    let text = '';
    const signal = timeoutSignal(timeoutMs);
    try {
      const res = await (options.fetch ?? globalThis.fetch)(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
        // Never carry the secret on to another host.
        redirect: 'error',
        signal,
      });
      status = res.status;
      retryAfter = res.headers.get('retry-after');
      // Read inside the guard, so a connection cut part-way through counts as unavailable. An error body is never read.
      if (status === 200) text = await res.text();
      else void res.body?.cancel().catch(() => undefined);
    } catch (e) {
      // The cause is dropped on purpose: it could quote the request. Only which kind of failure it was is kept.
      if (signal.aborted) throw new JiraUnavailableError(`${LABEL}: timed out`, { reason: 'timeout' });
      // Not retried: the same fixed URL would answer the same way, and the redirect is never followed (review 2.2b, N3).
      if (isRefusedRedirect(e)) throw refuse(`${LABEL}: the answer was a redirect, which is not followed`, 'redirect');
      throw new JiraUnavailableError(`${LABEL}: network error`, { reason: 'network' });
    }
    if (status === 200) return readToken(text, requestedAt);
    const retryAfterMs = parseRetryAfter(retryAfter, now());
    if (status === 429) throw new JiraRateLimitError(`${LABEL}: rate limited (429)`, { retryAfterMs });
    if (status >= 500) throw new JiraUnavailableError(`${LABEL}: unavailable (${status})`, { retryAfterMs, reason: 'unavailable', signInStatus: status });
    const reason = status === 400 ? 'refused-400' : status === 401 ? 'refused-401' : status === 403 ? 'refused-403' : 'refused';
    throw refuse(`${LABEL}: sign-in was refused (${status}). Check the client id and secret.`, reason, status);
  }

  /** Starts the one shared fetch. It may touch the cache only while it is still the current one: `invalidate()` disowns it. */
  function startFetch(timeoutMs: number): Promise<Token> {
    const mine: Promise<Token> = fetchToken(timeoutMs).then(
      (token) => {
        if (inFlight === mine) {
          cached = token;
          inFlight = null;
        }
        return token;
      },
      (err: unknown) => {
        if (inFlight === mine) inFlight = null;
        throw err;
      },
    );
    inFlight = mine;
    return mine;
  }

  return Object.freeze<JiraAuth>({
    kind: 'client-credentials',
    async authorization(request) {
      if (cached && now() < cached.refreshAt) return cached.header;
      // The client's own time limit, when it gives one (review 2.2b, N4).
      const limit = request?.timeoutMs;
      const timeoutMs = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_TIMEOUT_MS;
      return (await (inFlight ?? startFetch(timeoutMs))).header;
    },
    invalidate() {
      cached = null;
      inFlight = null;
      return true;
    },
  });
}
