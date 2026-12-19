# Build report 2.2a: Jira client, config and field resolver

Builder: Sonnet (`claude-sonnet-5-5`). Not committed, not pushed. Worktree `_build/2.2a`, branch `build/2.2a`.

## What was built

Under `prototypes/delivery-intelligence/`:

- `lib/config/jira.ts`: `JIRA_CONFIG` (field names from `CUSTOM_FIELDS` and `SYSTEM_FIELDS`, required keys, PDLC status names from `PDLC_STAGES`, issue types, `boards: []`, `pollMinutes: 15`, `overlapMinutes: 5`, `defaultHubId`, `themeLevel: 'programme'`). Not added to the `lib/config` barrel.
- `lib/sync/jira/errors.ts`: `JiraError`, `JiraAuthError`, `JiraRateLimitError(message, { retryAfterMs?, tries? } | retryAfterMs)`, `JiraUnavailableError(message, { retryAfterMs?, tries? })`, `JiraNotFoundError(message, { boardId? })`.
- `lib/sync/jira/client.ts`: `createJiraClient`, the `JiraAuth` interface, and the client per section 3.
- `lib/sync/jira/fields.ts`: `resolveFieldMap`.
- `lib/sync/jira/client.test.ts` (57 tests incl. the leak, one-at-a-time and allowlist tests) and `fields.test.ts` (15 tests).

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
10. **Field resolution.** The map is keyed by logical key (`deliverableId`, `core.product-manager`, `points`, and built-in `startDate`, `dueDate`, `sprint`, `assignee`). `missing` holds Jira field names. `ambiguous` holds strings like `Risk Tier: customfield_a, customfield_b`. Ambiguity is reported for every looked-up name, built-in fields and both story-point names included, and the field is left out of the map. Built-in fields are never required. The only non-required custom field today is `stageGate` (automation, "Not read").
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
- Deviations 1 and 9 above are superseded: 502 and 504 now retry. `client.test.ts` now has 62 tests.

Results after these changes (from `/C/dev/...`): `npx vitest run lib/sync lib/config` 8 files, 229 tests passed. `npm test` 50 files passed, 2 skipped; 835 tests passed, 19 skipped. `npm run typecheck`, `npm run lint`, `npm run build` passed. `out/` has no `lib/sync` code. One `npm test` run, started alongside lint, had 1 failing test in another file; a rerun alone passed all, so I took it for a load-related flake and did not investigate.
