# Work packet 2.2: Jira client, paging and rate limits

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator) |
| Build model | Part A (client, config, field resolver; tasks 09.2, 09.3, 09.5): Sonnet (`claude-sonnet-5-5`). Part B (sign-in and environment; task 09.4): Opus (`claude-opus-5-5`), after part A |
| Review | Part A: a fresh Opus instance that did not build it. Part B: Fable (`claude-fable-5-2`) if available, otherwise a fresh Opus instance. The reviewer reads every line that handles a credential |
| Changed | 19 December 2026 (task 09.1): covers both sign-in options in decision 1 of the platform extensions plan, an API token and OAuth client credentials |
| App folder | `prototypes/delivery-intelligence` |
| Depends on | Packet 2.1 (`lib/sync/jira/types.ts` and the fixtures). It does not need the database |

## 1. Goal

A read-only Jira Cloud client that the sync worker (packet 2.3) uses. Every test runs against a fake `fetch`. No test, script or agent calls a real Jira site. The only real call is the gate run in packet 2.5, which the user starts by hand against the sandbox.

## 2. Files you may touch

Part A creates:

- `lib/config/jira.ts`: the site config from the spec's "Jira Cloud integration" section. Field names come from `CUSTOM_FIELDS` and `SYSTEM_FIELDS` in `lib/jira/template.ts`; do not copy them by hand. It also holds the PDLC status names (from `PDLC_STAGES`), `boards: []`, `pollMinutes: 15`, `overlapMinutes: 5`, `defaultHubId`, and `themeLevel: 'programme'` (see N27). Nothing site-specific is committed: the cloud id, the credentials, the project keys and the board ids come from the environment
- `lib/sync/jira/errors.ts`: the error classes in section 3
- `lib/sync/jira/client.ts`, which also exports the `JiraAuth` interface
- `lib/sync/jira/fields.ts`: resolves field names to ids
- `lib/sync/jira/client.test.ts` and `fields.test.ts`
- `/delivery/phase-2/build-report-2.2a.md`

Part B creates:

- `lib/sync/jira/auth.ts`: the two `JiraAuth` implementations (section 5)
- `lib/sync/jira/env.ts` (section 6)
- `lib/sync/jira/auth.test.ts` and `env.test.ts`
- `.env.example`: add the variables in section 6 with empty values and a comment that they are for the sandbox only. This is the only change to that file
- `/delivery/phase-2/build-report-2.2b.md`

Do not touch anything else.

## 3. The client

```ts
interface JiraClientOptions {
  cloudId: string;
  auth: JiraAuth;                  // the client never sees a credential, only a header value
  fetch?: typeof fetch;            // injected in tests
  sleep?: (ms: number) => Promise<void>; // injected in tests
  random?: () => number;           // injected in tests, for jitter
  maxTries?: number;               // default 5
}
createJiraClient(options): JiraClient

interface JiraAuth {
  readonly kind: 'api-token' | 'client-credentials';
  /** The full Authorization header value. May fetch a new token first. */
  authorization(): Promise<string>;
  /** Called after a 401. Drops any cached token; true when one retry with a new header is worth trying. */
  invalidate(): boolean;
}

interface JiraClient {
  fields(): Promise<JiraField[]>;
  statuses(): Promise<JiraStatus[]>;
  searchAll(jql: string, fields: string[]): AsyncIterable<JiraIssue[]>; // one page at a time
  changelogs(issueIds: string[]): Promise<Map<string, JiraHistory[]>>;
  sprints(boardId: number): Promise<JiraSprint[]>;
  users(accountIds: string[]): Promise<JiraUser[]>;
  idsInScope(jql: string): Promise<string[]>;  // reconcile: fields=id only
  readonly requestCount: number;
}
```

- **Base URL.** `https://api.atlassian.com/ex/jira/{cloudId}`. It is built only from the cloud id, never from a site hostname, so the production site cannot be reached through config. The client refuses a cloud id that is not a UUID. Every request sets `redirect: 'error'`, so the header is never sent on to another host.
- **Auth.** The client asks `auth.authorization()` for the header value on every try, and puts it in the `Authorization` header only.
  - **After a `401`.** If `auth.invalidate()` returns true, retry once with a new header. A second `401`, or `false`, throws `JiraAuthError`.
  - **Failures from `auth`.** A `JiraUnavailableError` or `JiraRateLimitError` thrown by `authorization()` is retried like one from Jira, within the same `maxTries`. A `JiraAuthError` is not retried. Every error from `auth`, including a `JiraAuthError`, is made again with the client's own wording, so nothing it carried reaches the caller. `invalidate()` throwing counts as `false`. A header value that is not a non-empty string of printable ASCII throws `JiraAuthError` before anything is sent.
  - The header value never appears in an error message, a log line, a thrown error's `cause`, or the result of `JSON.stringify(client)`. A test checks each of these, with a fake `auth` whose header holds a marker string.
  - Errors name the method, the path and the status code, never the headers.
- **Methods.**
  - **Checked at run time.** Every request is matched against one list of allowed methods and paths before it is sent. One that is not on the list throws.
  - **Read only.** The client has no method that sends `PUT` or `DELETE`. It sends `POST` only to `search/jql` and `changelog/bulkfetch`, which are reads. The sign-in call in part B is the one other `POST`, and it goes to a different host.
  - **Allowlist.** A test lists every path the client can call and fails if a new one appears.
- **Paging.**
  - **`searchAll`.** Sends `{ jql, fields, maxResults: 100, nextPageToken }` and keeps paging while a `nextPageToken` comes back. `isLast` is only a cross-check. If it says true while a token is present, log a warning and read on. If it says false with no token, Jira has said the list is incomplete: throw a `JiraError`. A token equal to the one just sent also throws. It stops with an error after 10,000 pages.
  - **`changelogs`.** Sends up to 1000 issue ids per request and follows `nextPageToken`. It joins one issue's histories across pages, in the order Jira returns them.
  - **`sprints`.** Pages with `startAt` and `isLast`.
  - **`users`.** Sends up to 50 account ids per request (`accountId` repeated) and pages with `startAt`.
- **A short list is never returned as a complete one** (added 19 December 2026, after the review). Reconcile soft-deletes whatever is missing from the list, so this is the client's most important rule.
  - The client checks the shape of every `200` before using it: each list is an array, each issue has a non-empty string `id`, each changelog entry has an `issueId` and a `changeHistories` array, and a page token is a string, null or absent. Anything else throws a `JiraError` naming the method and path.
  - `sprints` and `users` throw on an empty page marked `isLast: false`, and drop repeated ids.
  - `changelogs` has an entry only for the issues Jira returned.
- **One request at a time.** Every method goes through one queue per client, so two awaits started together still send one request after the other. A test starts three calls at once and checks the fake `fetch` never sees two requests in flight.
- **Rate limits and retries.**
  - **When to retry.** On `429`, `502`, `503`, `504` and network errors, including a connection cut part-way through a response body and a request that takes longer than `timeoutMs` (an option, default 60 seconds). Never on `500` or other `4xx`.
  - **How long to wait.** Back off `min(30s, 1s × 2^(try−1))` with full jitter (`random() × that`), or wait for `Retry-After` when that is longer. `Retry-After` is whole seconds or an HTTP date ending in `GMT`; anything else counts as absent. The parser is exported, so part B uses the same one.
  - **A long wait.** When `Retry-After` asks for more than `maxRetryAfterMs` (an option, default 5 minutes), do not sleep: throw the same error at once, carrying the wait. The run fails, the last good data stays, and the next scheduled run tries again.
  - **When to stop.** After `maxTries` tries in all, throw `JiraRateLimitError` (or `JiraUnavailableError`) holding the try count. The sync worker turns that into a failed `sync_run` (packet 2.3).
  - **Tests.** Use the injected `sleep` and `random`, so no test waits in real time.
- **Errors.** `401` (after the retry above) and `403` throw `JiraAuthError`, whose message names the path and says to check the credentials, the scopes given to them, and the account's project permissions. `404` on a board throws `JiraNotFoundError` naming the board id. Every error class extends `JiraError`.

## 4. Field resolution (`fields.ts`)

`resolveFieldMap(config, fields: JiraField[]): { map: Record<string, string>; missing: string[]; absent: string[]; ambiguous: string[] }`

- **Matching** is on the exact field name, case-sensitive.
- **Built-in fields the site lacks** (`Start date`, `Due date`, `Sprint`, `Assignee`) go in `absent`, by name. The run goes on, and packet 2.3 records them, so nobody wonders why every planned date is empty.
- **Two fields with one name** go in `ambiguous` with both ids, unless the sync never reads the field (`Stage Gate Cleared`). The run then fails: a guess here would read the wrong data silently.
- **A required name** missing from the site goes in `missing`. A required name is every custom field in `CUSTOM_FIELDS`, except those whose `writer` is `automation` and that are `Not read` in `mapsTo`.
- **Story points.** The map takes `Story point estimate` when it exists, otherwise `Story Points` (N07). A site with neither puts `Story point estimate` in `missing`.
- **Tests:** against `fields.json` and `fields-site-b.json` from packet 2.1, plus a missing field, the near-miss name `Deliverable Id`, and two fields with the same name.

## 5. Sign-in (`auth.ts`, part B)

Two implementations of `JiraAuth`. Both take their secrets as arguments, keep them in closures or private `#` fields, and give away nothing but `kind` when logged, inspected or serialised.

```ts
apiTokenAuth({ email, apiToken }): JiraAuth
clientCredentialsAuth({ clientId, clientSecret, fetch?, now? }): JiraAuth
```

- **API token.** `Basic` with base64 of `email:apiToken` (UTF-8). `invalidate()` returns false: the same token would fail again.
- **Client credentials.** The service account flow in [Atlassian's documentation](https://support.atlassian.com/user-management/docs/create-oauth-2-0-credential-for-service-accounts/), read on 19 December 2026.
  - **Request.** `POST https://auth.atlassian.com/oauth/token`, `Content-Type: application/x-www-form-urlencoded`, with `grant_type=client_credentials`, `client_id` and `client_secret` in the body. `redirect: 'error'`. The URL is a constant, not a setting.
  - **Response.** `{ access_token, expires_in, token_type, scope }`, with `expires_in` 3600. There is no documented refresh token: ask for a new token instead. Refuse a response without a non-empty `access_token` and a positive `expires_in`, or with a `token_type` other than `Bearer` (any case).
  - **Cache.** Keep the token in memory until 5 minutes before it expires, or for half its life when it lasts under 10 minutes. Never write it to disk or the database.
  - **One fetch at a time.** Calls that arrive while a token is being fetched share that fetch. A failed fetch is not cached.
  - **`invalidate()`** drops the cached token and returns true.
  - **Errors.** `400`, `401` and `403` throw `JiraAuthError`. `429` throws `JiraRateLimitError`, carrying `Retry-After` when present. `5xx` and network errors throw `JiraUnavailableError`. The response body is never put in an error, because it can echo what was sent.
- **Leak tests, for both methods.** With marker secrets, check the secret, the access token and the base64 form are absent from: every error's `message`, `stack` and `cause`; `JSON.stringify` and `util.inspect` (with `showHidden` and `depth: null`) of the auth object and of a client built with it; and anything written to `console`.

## 6. Environment (`env.ts`, part B)

`readJiraEnv(env = process.env)` returns `{ cloudId, projectKeys, boardIds, auth }`, where `auth` is a ready `JiraAuth`. It never returns a raw secret.

| Variable | Needed |
|---|---|
| `JIRA_CLOUD_ID` | Always. A UUID |
| `JIRA_PROJECT_KEYS` | Always. Comma-separated. Each must look like a Jira project key, because the keys go into JQL |
| `JIRA_BOARD_IDS` | Optional. Comma-separated positive whole numbers; none means no sprints are read |
| `JIRA_AUTH` | Optional. `api-token` or `client-credentials`. Without it, use the method whose variables are set |
| `JIRA_EMAIL`, `JIRA_API_TOKEN` | For `api-token` |
| `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET` | For `client-credentials` |

- It fails with one message that lists every missing or invalid variable by name, and never prints a value.
- If variables for both methods are set and `JIRA_AUTH` is not, it fails and says to set `JIRA_AUTH`. It does not guess.

## 7. Not in this packet

- **A points budget.** The platform extensions plan asks for one. Whether client-credentials traffic counts against Atlassian's points quota is still to be confirmed with Atlassian, so it moves to WP12. This client follows `Retry-After` and counts its requests (`requestCount`, Jira calls only).
- **Scopes.** Atlassian's service account pages name `read:jira-work` for reading Jira and do not mention the boards and sprints endpoints. Packet 2.5 checks what those need in the sandbox.

## 8. Definition of done

- `npm test`, `npm run typecheck` and `npm run lint` pass with no network. Pass `fetch` as a fake in every test, so a test that forgets fails instead of calling out.
- `npm run build` still passes, and the static export does not include `lib/sync`.
- No real hostnames, cloud ids, emails, account ids or tokens are in any file. `.env` stays ignored.
- Each part writes its own build report, as in 2.1.
- Do not commit or push.
