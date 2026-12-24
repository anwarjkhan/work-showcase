/**
 * Errors the Jira client and sign-in code throw. Messages name the method, the
 * path and the status, never a header, a token or a response body.
 */

export class JiraError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/**
 * Why sign-in failed, from a closed list (review 2.2b, S1). The transport never passes on what sign-in threw: it
 * reads only this code and gives each its own fixed sentence. `refused` is a status other than 400, 401 or 403.
 */
export const SIGN_IN_REASONS = ['input', 'refused-400', 'refused-401', 'refused-403', 'refused', 'redirect', 'json', 'access-token', 'token-type', 'expiry'] as const;
export type SignInReason = (typeof SIGN_IN_REASONS)[number];
/** Why the sign-in service could not be used for now. Retried by the client. */
export type SignInOutage = 'network' | 'timeout' | 'unavailable';

/** 401 after the one retry, 403, or a refused sign-in. Never retried. */
export class JiraAuthError extends JiraError {
  /** 401 or 403 when Jira itself refused. Absent when the sign-in failed before Jira was asked. */
  declare readonly status?: 401 | 403;
  /** Set by sign-in only: why it failed. */
  declare readonly reason?: SignInReason;
  /** The token endpoint's status, set with reason `refused`. */
  declare readonly signInStatus?: number;
  constructor(message: string, status?: 401 | 403, signIn?: { reason: SignInReason; status?: number }) {
    super(message);
    if (status) this.status = status;
    if (signIn) this.reason = signIn.reason;
    if (signIn?.status !== undefined) this.signInStatus = signIn.status;
  }
}

export interface JiraRetryOptions {
  /** How long Jira (or the sign-in service) asked us to wait, in milliseconds. */
  retryAfterMs?: number;
  /** How many tries were made before giving up. */
  tries?: number;
}

/** 429. Retried, then thrown with the try count once `maxTries` is reached. */
export class JiraRateLimitError extends JiraError {
  readonly retryAfterMs: number | undefined;
  readonly tries: number | undefined;
  constructor(message: string, options: JiraRetryOptions | number = {}) {
    super(message);
    const o: JiraRetryOptions = typeof options === 'number' ? { retryAfterMs: options } : options;
    this.retryAfterMs = o.retryAfterMs;
    this.tries = o.tries;
  }
}

/** 502, 503, 504 or a network error (a cut body and a timeout included). Retried, then thrown with the try count once `maxTries` is reached. */
export class JiraUnavailableError extends JiraError {
  readonly retryAfterMs: number | undefined;
  readonly tries: number | undefined;
  /** Set by sign-in only: why the sign-in service could not be used. */
  declare readonly reason?: SignInOutage;
  /** The token endpoint's status, set with reason `unavailable`. */
  declare readonly signInStatus?: number;
  constructor(message: string, options: JiraRetryOptions & { reason?: SignInOutage; signInStatus?: number } = {}) {
    super(message);
    this.retryAfterMs = options.retryAfterMs;
    this.tries = options.tries;
    if (options.reason) this.reason = options.reason;
    if (options.signInStatus !== undefined) this.signInStatus = options.signInStatus;
  }
}

/** The hourly points limit: ours, or Jira's own header. The request was not sent. Never retried. */
export class JiraBudgetError extends JiraError {
  constructor(message = 'Jira, over the hourly limit.') {
    super(message);
  }
}

/**
 * Jira's own `X-RateLimit-Remaining` says there is no room for the next try (review 12.2, M1). Not a ledger stop:
 * the schedule waits until `resetAt` (Jira's `X-RateLimit-Reset`), or the retry ladder when Jira gave none, and it
 * never counts towards a catch-up.
 */
export class JiraLimitError extends JiraBudgetError {
  readonly resetAt: Date | undefined;
  constructor(resetAt?: Date) {
    super('Jira says its hourly limit is used up.');
    this.resetAt = resetAt;
  }
}

/** A backfill step's grant is used up: commit the step, then ask for another reservation. */
export class JiraStepFull extends JiraBudgetError {}

/** 404. Names the board id when the path was a board. */
export class JiraNotFoundError extends JiraError {
  readonly boardId: number | undefined;
  constructor(message: string, options: { boardId?: number } = {}) {
    super(message);
    this.boardId = options.boardId;
  }
}

/** 400: Jira refused the request as written, a query it cannot run for one. Never retried. */
export class JiraBadRequestError extends JiraError {
  /**
   * Whether Jira's answer names the field `level` (its `errorMessages` or the keys of `errors`). Only this flag is
   * kept from the body: the message never holds it.
   */
  readonly namesLevel: boolean;
  constructor(message: string, namesLevel = false) {
    super(message);
    this.namesLevel = namesLevel;
  }
}

/** Does a Jira 400 body name the field `level`? Reads only `errorMessages` and the keys of `errors`. */
export function bodyNamesLevel(text: string): boolean {
  try {
    const body = JSON.parse(text) as { errorMessages?: unknown; errors?: unknown };
    const messages = Array.isArray(body?.errorMessages) ? body.errorMessages.filter((m): m is string => typeof m === 'string') : [];
    const keys = body?.errors && typeof body.errors === 'object' ? Object.keys(body.errors) : [];
    // The field by name: quoted ('level'), or as 'field level'. A word such as 'service level' is not enough.
    return keys.some((k) => k.toLowerCase() === 'level') || messages.some((m) => /(['"])level\1|\bfield\s+level\b/i.test(m));
  } catch {
    return false;
  }
}
