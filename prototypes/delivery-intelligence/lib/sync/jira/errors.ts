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

/** 401 after the one retry, 403, or a refused sign-in. Never retried. */
export class JiraAuthError extends JiraError {
  /** 401 or 403 when Jira itself refused. Absent when the sign-in failed before Jira was asked. */
  declare readonly status?: 401 | 403;
  constructor(message: string, status?: 401 | 403) {
    super(message);
    if (status) this.status = status;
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
  constructor(message: string, options: JiraRetryOptions = {}) {
    super(message);
    this.retryAfterMs = options.retryAfterMs;
    this.tries = options.tries;
  }
}

/** 404. Names the board id when the path was a board. */
export class JiraNotFoundError extends JiraError {
  readonly boardId: number | undefined;
  constructor(message: string, options: { boardId?: number } = {}) {
    super(message);
    this.boardId = options.boardId;
  }
}

/** 400: Jira refused the request as written, a query it cannot run for one. Never retried. */
export class JiraBadRequestError extends JiraError {}
