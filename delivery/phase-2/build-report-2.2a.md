# Build report 2.2a: Jira client, config and field resolver

Builder: Sonnet (`claude-sonnet-5-5`). Not committed, not pushed. Worktree `_build/2.2a`, branch `build/2.2a`.

## What was built

Under `prototypes/delivery-intelligence/`:

- `lib/config/jira.ts`: `JIRA_CONFIG` (field names from `CUSTOM_FIELDS` and `SYSTEM_FIELDS`, required keys, PDLC status names from `PDLC_STAGES`, issue types, `boards: []`, `pollMinutes: 15`, `overlapMinutes: 5`, `defaultHubId`, `themeLevel: 'programme'`). Not added to the `lib/config` barrel.
- `lib/sync/jira/errors.ts`: `JiraError`, `JiraAuthError`, `JiraRateLimitError(message, { retryAfterMs?, tries? } | retryAfterMs)`, `JiraUnavailableError(message, { retryAfterMs?, tries? })`, `JiraNotFoundError(message, { boardId? })`.
- `lib/sync/jira/client.ts`: `createJiraClient`, the `JiraAuth` interface, and the client per section 3.
- `lib/sync/jira/fields.ts`: `resolveFieldMap`.
- `lib/sync/jira/client.test.ts` (103 tests after round 3, incl. the leak, one-at-a-time and allowlist tests) and `fields.test.ts` (20 tests).

## Deviations and why

1. **Type names.** The packet says `JiraField` and `JiraHistory`; `types.ts` has `JiraFieldDefinition` and `JiraChangelogHistory`. `client.ts` exports aliases `JiraField` and `JiraHistory`. `types.ts` is untouched.
2. **Extra optional options** on `createJiraClient`: `now` (for date Retry-After) and `warn` (cross-check warnings; defaults to `console.warn`).
3. **The 401 retry does not use up a try.** It is bounded to once, so it still works with `maxTries: 1`. `requestCount` does count it.
4. **Auth failures are re-made, not passed on.** A `JiraRateLimitError` or `JiraUnavailableError` from `authorization()` is retried (using its `retryAfterMs`), and on the last try the client throws a new error naming the method and path, with the try count and no `cause`. A non-Jira error from `authorization()` becomes a `JiraAuthError` with no message or cause from the original, since it could carry a secret.
5. **Network errors drop their cause** for the same reason.
6. **`changelogs` seeds an empty array** for every requested id (deduplicated), so a caller never sees `undefined`. An id Jira returns that was not asked for is still added.
7. **Ids are deduplicated** in `changelogs` and `users`. Empty input sends no request.
8. **All 404s throw `JiraNotFoundError`**; `boardId` is set only for the sprint path.
9. **Statuses other than 429, 503 and the 4xx above** (for example 500, 502) throw a plain `JiraError` and are not retried, as the packet lists only 429, 503 and network errors.
10. **Field resolution.** The map is keyed by logical key (`deliverableId`, `core.product-manager`, `points`, and built-in `startDate`, `dueDate`, `sprint`, `assignee`). `missing` holds Jira field names. `ambiguous` holds strings like `Risk Tier: customfield_a, customfield_b`. Ambiguity is reported for every looked-up name that the sync reads, built-in fields included. For story points, a duplicate is reported only for the name that is used: a duplicated `Story Points` is not reported when `Story point estimate` exists. and the field is left out of the map. Built-in fields are never required. The only non-required custom field today is `stageGate` (automation, "Not read").
11. **`defaultHubId`** is `'hub-london'`, matching `fixtures/directory.json`. It is a placeholder the sync run should replace.
12. **Packet file location.** The packet and reports live in `_build/2.2a/delivery/phase-2/` (repo root), not in the app folder; this report is there too.

## Open questions

- **Unbounded Retry-After.** The client waits whatever Jira asks. A huge value would stall the worker. Packet 2.3 may want a cap.
- **Should 502 and 504 retry?** Kept to the packet's list.
- **`maxResults: 100` for `idsInScope`** is slow for large estates; Jira allows more when only ids are asked for.
- **Part B signature.** Part B should throw `new JiraRateLimitError(msg, { retryAfterMs })` (a bare number also works).
- The orchestrator's `erasableSyntaxOnly` note: no parameter properties, enums or namespaces in my files. `npx tsc --noEmit --erasableSyntaxOnly` reports 4 errors, all in other files (`lib/data/synthetic/random.ts`, `lib/db/source.ts`, `lib/slides/compose/canvas.ts`), none in mine.

## Commands and results

Run from `prototypes/delivery-intelligence`.

| Command | Result |
|---|---|
| `npx vitest run lib/sync lib/config` | 8 files, 224 tests passed |
| `npx vitest run lib/sync/jira/client.test.ts lib/sync/jira/fields.test.ts` | 2 files, 72 tests passed |
| `npm test` | 50 files passed, 2 skipped; 829 tests passed, 20 skipped |
| `npm run typecheck` | passed |
| `npm run lint` | passed (exit 0) |
| `npm run build` | passed |
| `out/` check | grep for `api.atlassian.com`, `createJiraClient`, `resolveFieldMap`, `JiraRateLimitError` in `out/`: no matches |

Files touched outside the list: none. Only the six new source files and this report were added.

## Changes after the orchestrator's decisions

- **502 and 504 retry like 503.** 500 and other 4xx still do not.
- **Retry-After cap.** New option `maxRetryAfterMs` (default 5 minutes, `DEFAULT_MAX_RETRY_AFTER_MS`). A wait over the cap is not slept: the same error class is thrown at once with `retryAfterMs` and `tries`. This also applies to waits carried by errors from `auth.authorization()`, which now keep `retryAfterMs` on the final error. Tests: exactly at the cap (waits), one second over (throws, sleep never called), an HTTP date, 503, a custom cap, and auth-thrown long waits of both classes.
- **`idsInScope`** stays at 100 per page. Packet 2.5 should check this in the sandbox.
- Deviation 9 above is superseded: 502 and 504 now retry (deviation 1, the type aliases, still stands). `client.test.ts` now has 62 tests.

Results after these changes (from `/C/dev/...`): `npx vitest run lib/sync lib/config` 8 files, 229 tests passed. `npm test` 50 files passed, 2 skipped; 835 tests passed, 19 skipped. `npm run typecheck`, `npm run lint`, `npm run build` passed. `out/` has no `lib/sync` code. One `npm test` run, started alongside lint, had 1 failing test in another file; a rerun alone passed all, so I took it for a load-related flake and did not investigate.

## Round 3 (review 2.2a, findings F1 to F14)

Tests were written first and run against the old code: 45 failed, each for the reason the finding names (some by a missing export, which fails only the tests that use it). Then the code was fixed. Packet 2.2 sections 3 and 4 were taken as the authority where they differ from the review.

Files changed: `lib/sync/jira/client.ts`, `client.test.ts`, `errors.ts` (one comment), `fields.ts`, `fields.test.ts`, `lib/config/jira.ts`, and this report.

| Finding | What changed |
|---|---|
| F1 | Every 200 is shape-checked for every method, `fields()` and `statuses()` included: arrays; each issue an object with a non-empty string `id`; each changelog entry an `issueId` and a `changeHistories` array; each sprint a numeric `id`; each user a non-empty `accountId`; `nextPageToken` a string, null, empty or absent; `isLast` a boolean (required for sprints and users). Otherwise a `JiraError` naming method and path. Tests: the six bodies the review lists, plus others, for each method; page 2 malformed for each paged method. |
| F2 | `isLast: false` with no token throws `JiraError`. The three tests moved to the other mismatch (`isLast: true` with a token). |
| F3 | Every error from `authorization()` is made again with the client's wording, `JiraAuthError` included; only the class (rate limit or unavailable) and a clean wait survive. `invalidate()` throwing, or returning anything but `true`, counts as false. Tests carry a marker in message, `cause` and extra properties, for five error classes and a thrown string. |
| F4 | The body is read with `res.text()` inside the network-error guard; `JSON.parse` is separate and keeps the bad JSON error (not retried). Tests: a stream that errors part-way, retried and exhausted. |
| F5 | `maxRetryAfterMs` must be finite and 0 or more; `timeoutMs` finite and above 0 (0 would abort at once; this is my reading of "like maxTries"). |
| F6 | A header value that is not a non-empty string of printable ASCII (space allowed inside) throws `JiraAuthError` before anything is sent, without showing the value. |
| F7 | `changelogs` has an entry only for issues Jira returned; documented on the interface, as is `users()` returning fewer rows. |
| F8 | `sprints` and `users` throw on an empty page with `isLast: false`, and drop repeated ids (across batches for users). |
| F9 | `resolveFieldMap` also returns `absent` (names of built-in fields the site lacks). `dueDate` and `assignee` are found by id first (`systemFieldIds` in the config). |
| F10 | A token equal to the one just sent throws, for `searchAll` and `changelogs`. The 10,000-page test now uses a new token each page. |
| F11 | New tests: auth rate-limit and unavailable text, header data as an error property, `console.debug`, 401 then 503 then 200 with `maxTries: 2`, the default of 5 tries, `Content-Type` on a POST, `MAX_PAGES` against the literal 10000. The allowlist is checked inside `attempt` (`assertAllowedRequest`, list `JIRA_ALLOWED_REQUESTS`, both exported), with tests that every path used is on the list and that PUT, DELETE, PATCH, other paths and traversal are refused. |
| F12 | `timeoutMs` (default 60 s) via `AbortSignal.timeout`, treated as a network error and retried. An extra option `timeoutSignal` is injected in tests (a controllable `AbortController`), so no test waits in real time. |
| F13 | `parseRetryAfter` is exported and strict: whole seconds, or an HTTP date ending in GMT; anything else is absent. The wait is the longer of Retry-After and the jittered backoff. A wait from auth that is not finite and 0 or more is ignored. |
| F14 | Comments in `client.ts` and `errors.ts` fixed. `defaultHubId` is `'hub-ldn'` (the fixture `directory.json` still says `hub-london`; I did not touch it). A duplicate of a field the sync never reads (`Stage Gate Cleared`) no longer fails the run. The two report points are corrected above. |

Disagreements and open points:

- A body whose `issues` entries have an `id` that is not a string (some Jira versions return numbers elsewhere) is refused. Jira's search returns `id` as a string.
- An empty-string `nextPageToken` is read as no token.
- The response body of a non-OK status is cancelled unread.
- `timeoutMs` covers fetch plus the body read, because the same signal is used for both.

### The eight breaks that passed before

Each was applied alone to `client.ts`, `client.test.ts` run, and the code restored (byte-compared). All eight now fail a test:

| Break | Caught by |
|---|---|
| `console.debug` of the header | the leak test (console output) |
| Request headers attached to a 403 error as a property | the leak test (error properties) |
| Auth rate-limit text passed on | `makes every error from auth again with its own wording...` |
| Default tries 5 changed to 50 | `makes 5 tries by default` |
| 401 uses up a try | `does not use up a try on the 401 retry` |
| `MAX_PAGES` lowered to 100 | `stops with an error after 10,000 pages...` |
| `Content-Type` removed | `sends Content-Type: application/json on a POST...` |
| New POST path on a branch inside `sprints` | `calls only the allowlisted paths...` (the run-time check throws) |

### Results (from `/C/dev/...`)

| Command | Result |
|---|---|
| `npx vitest run lib/sync lib/config` | 9 files, 364 tests passed |
| `client.test.ts` and `fields.test.ts` | 103 and 20 tests |
| `npm test` | 51 files passed, 2 skipped; 970 tests passed, 19 skipped |
| `npm run typecheck` | passed |
| `npm run lint` | passed (exit 0) |
| `npm run build` | passed |
| `out/` | no `lib/sync` code (grep for the client, resolver, parser and allowlist names, and the host) |
| `tsc --noEmit --erasableSyntaxOnly` | 0 errors in my files |

No test failed in the final runs, so there is no failure name to record.
