# Work packet 2.2: Jira client, paging and rate limits

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet (`claude-sonnet-5-5`) |
| Review | A fresh Opus instance that did not build it. Auth is an Opus-reviewed area: the reviewer reads every line that handles the token |
| App folder | `prototypes/delivery-intelligence` |
| Depends on | Packet 2.1 (`lib/sync/jira/types.ts` and the fixtures). It does not need the database |

## 1. Goal

A read-only Jira Cloud client that the sync worker (packet 2.3) uses. Every test runs against a fake `fetch`. No test, script or agent calls a real Jira site. The only real call is the gate run in packet 2.5, which the user starts by hand against the sandbox.

## 2. Files you may touch

Create:

- `lib/config/jira.ts`: the site config from the spec's "Jira Cloud integration" section. Field names come from `CUSTOM_FIELDS` and `SYSTEM_FIELDS` in `lib/jira/template.ts`; do not copy them by hand. It also holds the PDLC status names (from `PDLC_STAGES`), `boards: []`, `pollMinutes: 15`, `overlapMinutes: 5`, `defaultHubId`, and `themeLevel: 'programme'` (see N27). Nothing site-specific is committed: the cloud id, the email, the token, the project keys and the board ids come from the environment
- `lib/sync/jira/env.ts`: reads `JIRA_CLOUD_ID`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEYS` (comma-separated) and `JIRA_BOARD_IDS` (comma-separated). It fails with one message listing every missing variable and never prints a value
- `lib/sync/jira/client.ts`
- `lib/sync/jira/fields.ts`: resolves field names to ids
- `lib/sync/jira/*.test.ts`
- `.env.example`: add the five variables with empty values and a comment that they are for the sandbox only. This is the only change to that file
- `/delivery/phase-2/build-report-2.2.md`

Do not touch anything else.

## 3. The client

```ts
interface JiraClientOptions {
  cloudId: string; email: string; apiToken: string;
  fetch?: typeof fetch;            // injected in tests
  sleep?: (ms: number) => Promise<void>; // injected in tests
  random?: () => number;           // injected in tests, for jitter
  maxTries?: number;               // default 5
}
createJiraClient(options): JiraClient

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

- **Base URL.** `https://api.atlassian.com/ex/jira/{cloudId}`. It is built only from the cloud id, never from a site hostname, so the production site cannot be reached through config.
- **Auth.** Basic auth with `email:apiToken`, in the `Authorization` header only.
  - The token never appears in an error message, a log line, a thrown error's `cause`, or the result of `JSON.stringify(client)`. A test checks each of these.
  - Errors name the method, the path and the status code, never the headers.
- **Methods.**
  - **Read only.** The client has no method that sends `PUT` or `DELETE`. It sends `POST` only to `search/jql` and `changelog/bulkfetch`, which are reads.
  - **Allowlist.** A test lists every path the client can call and fails if a new one appears.
- **Paging.**
  - **`searchAll`.** Sends `{ jql, fields, maxResults: 100, nextPageToken }` and keeps paging while a `nextPageToken` comes back. `isLast` is only a cross-check: if it says true while a token is present, or false with no token, log a warning and trust the token. It also stops with an error after 10,000 pages, so a token loop cannot run for ever.
  - **`changelogs`.** Sends up to 1000 issue ids per request and follows `nextPageToken`. It joins one issue's histories across pages, in the order Jira returns them.
  - **`sprints`.** Pages with `startAt` and `isLast`.
  - **`users`.** Sends up to 50 account ids per request (`accountId` repeated) and pages with `startAt`.
- **One request at a time.** Every method goes through one queue per client, so two awaits started together still send one request after the other. A test starts three calls at once and checks the fake `fetch` never sees two requests in flight.
- **Rate limits and retries.**
  - **When to retry.** On `429`, `503`, and network errors. Never on other `4xx`.
  - **How long to wait.** Follow `Retry-After` (seconds or an HTTP date) when it is present. Otherwise back off `min(30s, 1s × 2^(try−1))` with full jitter (`random() × that`).
  - **When to stop.** After `maxTries` tries in all, throw `JiraRateLimitError` (or `JiraUnavailableError`) holding the try count. The sync worker turns that into a failed `sync_run` (packet 2.3).
  - **Tests.** Use the injected `sleep` and `random`, so no test waits in real time.
- **Errors.** `401` and `403` throw `JiraAuthError`, whose message says to check the three environment variables and the account's project permissions. `404` on a board throws `JiraNotFoundError` naming the board id. Every error class extends `JiraError`.

## 4. Field resolution (`fields.ts`)

`resolveFieldMap(config, fields: JiraField[]): { map: Record<string, string>; missing: string[]; ambiguous: string[] }`

- **Matching** is on the exact field name, case-sensitive.
- **Two fields with one name** go in `ambiguous` with both ids. The run then fails: a guess here would read the wrong data silently.
- **A required name** missing from the site goes in `missing`. A required name is every custom field in `CUSTOM_FIELDS`, except those whose `writer` is `automation` and that are `Not read` in `mapsTo`.
- **Story points.** The map takes `Story point estimate` when it exists, otherwise `Story Points` (N07). A site with neither puts `Story point estimate` in `missing`.
- **Tests:** against `fields.json` and `fields-site-b.json` from packet 2.1, plus a missing field, the near-miss name `Deliverable Id`, and two fields with the same name.

## 5. Definition of done

- `npm test`, `npm run typecheck` and `npm run lint` pass with no network. Pass `fetch` as a fake in every test, so a test that forgets fails instead of calling out.
- `npm run build` still passes, and the static export does not include `lib/sync`.
- No real hostnames, cloud ids, emails, account ids or tokens are in any file. `.env` stays ignored.
- `/delivery/phase-2/build-report-2.2.md` written, as in 2.1.
- Do not commit or push.
