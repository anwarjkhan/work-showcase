# Build report 2.2b: Jira sign-in and environment

Builder: Opus (`claude-opus-5-5`). Worktree `_build/2.2a`, branch `build/09.4`. Not pushed. No call was made to Atlassian or Jira.

## What was built

Under `prototypes/delivery-intelligence/`:

- `lib/sync/jira/auth.ts`: `apiTokenAuth` and `clientCredentialsAuth`. Secrets, headers and tokens live only in closures.
- `lib/sync/jira/env.ts`: `readJiraEnv`.
- `lib/sync/jira/auth.test.ts` and `env.test.ts`: 141 tests at the build. After the review they hold 161 (96 and 65).
- `.env.example`: the section 6 variables, empty, marked as sandbox only.

The tests were written first and run against stubs that returned fixed wrong values: 137 of 141 failed, on the stub's wrong value or on a missing failure. The other 4 could pass against a stub; the deliberate breaks below cover the leak checks.

`client.ts` and `errors.ts` were not changed.

## Choices the packet leaves open

1. **Extra option `timeoutSignal`** on `clientCredentialsAuth`, for tests, as on the client. The limit is the client's `DEFAULT_TIMEOUT_MS` (60 seconds) and covers the body.
2. **A missing `token_type` is refused**, like a wrong one. If the sandbox leaves it out, sign-in fails with a clear shape error. Check in packet 2.5.
3. **Only status 200 is a success.** Every status that is not 200, 429 or 5xx throws `JiraAuthError`, and so does a 200 in the wrong shape. The client retries neither.
4. **`Retry-After` is also carried on 5xx**, because the client uses it there.
5. **A token's life is counted from when it was asked for**, so a slow answer cannot stretch it.
6. **`invalidate()` during a fetch** disowns that fetch. Callers already waiting still get its token; it is not cached, and a later caller starts a new fetch. A caller left with a rejected token is covered by the client's one retry after a 401.
7. **Values from the environment are trimmed**, secrets included, because Windows line ends can leave a carriage return. Whitespace, control or invisible characters inside a credential are reported as invalid.
8. **Lists are strict.** An empty item, such as a trailing comma, is invalid. Project keys are 2 to 10 capitals and digits, starting with a capital. Lower case is refused, not corrected.
9. **Variables from both methods without `JIRA_AUTH` always fail**, even when one method is only half set. The message names the variables that are set.
10. **`readJiraEnv` throws a plain `JiraError`.** The auth functions throw `JiraAuthError` for a blank secret or an email with a colon.

## For later packets

- **2.3, JQL.** A valid project key can also be a JQL reserved word (`AND`, `IN`, `ORDER`). Put quotes round the keys in JQL.
- **`.env`.** `readJiraEnv` reads `process.env` only. The command line in packet 2.3 must load `.env` itself.
- **Duplicate pattern.** The UUID pattern is written in both `env.ts` and `transport.ts` (once `client.ts`), because the transport does not export its own.

## Deliberate breaks

31 breaks, one at a time, each restored from the original bytes and compared afterwards. All were caught.

| Break | Caught by |
|---|---|
| Failed fetch cached | 26 tests, e.g. `refuses null, and does not cache it` |
| Response body in an error | `400 is a JiraAuthError naming the status` and 5 more |
| Cause kept on a network error; secret in a hidden property | `... with no trace of the cause` and others, 7 each |
| `console.debug` of the token; API token written to stderr | `no secret in any error, object or output, whatever Jira does` |
| Bad JSON error quotes the text | `refuses text that is not JSON...` and the sign-in leak test |
| Secret on the auth object | 4 tests, both client-credentials leak tests included |
| Expiry margin skipped; half-life rule dropped; refresh 1 ms late | `refreshes a token that lasts...` (3 to 6 tests) |
| Life counted from arrival | `counts the life from when the token was asked for...` |
| Sharing dropped | `shares one fetch between callers...` and 4 more |
| `invalidate()` keeps the fetch, or keeps the token | The `invalidate()` tests (4 and 2) |
| Old fetch may write the cache; old failure clears the new fetch | `invalidate() during a fetch...` (3 and 1) |
| Redirects followed; body not a string | `posts a form to the fixed URL...` |
| No time limit; body read outside the guard | `treats a time limit that runs out...`, `a connection cut...` |
| Token with a space accepted | `refuses an access_token with a space...` |
| `Retry-After` dropped; 5xx as an auth error | The 429 and 5xx tests (7 and 4) |
| Value in the env message | `not in an error, for any variable` |
| Env stops at the first problem; guesses between methods | `lists everything missing...`, `does not guess between methods...` |
| Lower-case keys pass; duplicates kept; values not trimmed | `refuses project keys "demo"...`, `trims spaces and line ends...` |
| Secret in the env result | `not in the result, and nothing is logged` and 1 more |

## Commands and results

Run from `/C/dev/work-showcase/_build/2.2a/prototypes/delivery-intelligence`, without `DATABASE_URL`.

| Command | Result |
|---|---|
| `npx vitest run lib/sync lib/config` | 11 files, 505 tests passed |
| `npm test` | 53 files passed, 2 skipped; 1111 tests passed, 19 skipped |
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 |
| `npm run build` | Exit 0 |
| `out/` and `.next/static` | No match for 13 terms: both hosts, the function names, the variable names and error texts |

No test failed in these runs.

## After the review

Review `review-2.2b.md` (task 09.4) passed with no must-fix and three should-fix items. All three are fixed, with the estate test-harness fault the review found and four of its six nits. Branch `review/09.4`, worktree `_build/rev094`. No call went to Jira, Atlassian or any other host: every fetch in the new tests is a fake, and the markers are `SECRET-MARKER-1` to `-5`.

### Should fix

- **S1. Each sign-in failure now has its own fixed sentence.** F3 still holds: the transport never passes on what sign-in threw. `JiraAuthError` now carries a `reason` from a closed list (`SIGN_IN_REASONS` in `errors.ts`): `input`, `refused-400`, `refused-401`, `refused-403`, `refused` (any other status), `redirect`, `json`, `access-token`, `token-type`, `expiry`. `JiraUnavailableError` from sign-in carries `network`, `timeout` or `unavailable`. `auth.ts` sets the reason. `transport.ts` reads only the reason, plus the status, which it prints only when it is a whole number from 100 to 599, and maps each to its own sentence (`SIGN_IN_SENTENCES`). A missing reason, a reason that is not on the list, or a getter that throws gets the old general sentence. The new tests are in `signin-reasons.test.ts`, which checks all 12 cases three ways: in the dry-run result, in the `sync_run` row (database), and in the output of `sync:jira:dry` run as a process. Each case must show its own sentence and no other case's. Each case also puts the markers in the body, the response headers, the error's message, its cause and its properties, and no marker may show. More tests are in `auth.test.ts` (the reason auth sets) and `transport.test.ts` (each reason's text, and the general sentence).
- **S2. `scripts/jira-p2-check.mjs` now uses the app's own code.** It reads `JIRA_CLOUD_ID` and the sign-in with `envReader` and `readSignIn` from `env.ts`, so values are trimmed and checked, the strict `UUID` is used, `JIRA_AUTH` is respected, and messages name variables only. The header comes from `auth.ts`. The requests go through `createJiraTransport`, with only `POST /rest/api/3/search/jql` allowed, one try, a 30-second limit and no redirects followed. For client credentials it says it supports API token sign-in only, because that method would first need a request to the token endpoint. Every failure prints a plain sentence, never a stack or a value. It still sends only the three searches and prints only id and key. The P2 test in `budget.test.ts` was rewritten into three tests. They cover the requests, the time limit, `redirect: 'error'`, values with Windows line ends, the strict cloud id, an email with a colon, a token with a space, all three `JIRA_AUTH` cases, and a network error, bad JSON, a 500 and a timeout. They also check that the source has no `fetch(` and no hand-built `Basic` header.
- **S3.** `JIRA_BOARD_PROJECTS` was added to `ALL` in `env.test.ts`, so both the value-leak walk and `named()` cover it. Two board-pair cases that are well formed but name an unknown board or project were added. It is the only variable `readJiraEnv` reads that the list lacked. The other `JIRA_*` variables are read by other functions, not by `readJiraEnv`.

### Estate test harness

`lib/estate/sample/scan-harness.ts` now runs an `afterEach` that ends any backend holding the scan lock and waits until the lock is free (the old `killLock`). It also advances a counter, so a scan left running by a test that timed out gets no more answers from its fake Jira and ends instead of slowing the next test. The global test timeout is unchanged. The proof, with the first test in `scan.test.ts` made to hang for 30 seconds on its first request: with the cleanup, that test timed out and the other 20 passed. With the cleanup taken out, all 21 failed, 20 of them with `Another estate scan is running.` Afterwards the test file was restored.

### Nits

- **Taken:** N2 (`expires_in` over a day is refused as `expiry`), N3 (a redirect from the token URL is a `JiraAuthError` with reason `redirect`, found from fetch's fixed cause text, so it is no longer retried as a network error; a test checks 1 sign-in request and 0 Jira requests), N4 (`JiraAuth.authorization()` takes the client's `timeoutMs`; anything that is not a finite number above 0 gives the default), and N6 (this report's count and file names).
- **Not taken:** N1 (a token that is stale when it arrives; the client's one retry after a 401 already recovers) and N5 (`jira-sandbox-seed.mjs` and a 401; it is a manual command and fails with a fixed message).

### Breaks, each seen to fail and then restored

| Fix | Break | Result |
|---|---|---|
| S1 | The transport gives `SIGN_IN_FAILED` whatever the reason | 21 tests failed in `signin-reasons` and `transport` |
| S2 | The p2 check goes back to the loose `/^[0-9a-f-]{36}$/i` cloud id | `P2 … a strict cloud id` failed |
| S3 | `env.ts` adds `+ pair` to the `JIRA_BOARD_PROJECTS` message, the review's break 21 | `not in an error, for any variable` failed |
| Lock cleanup | `afterEach` without `killLock()`, with the hanging test | 21 of 21 failed, against 1 of 21 with it |

### Checks after the fix

Run from `C:/dev/work-showcase/_build/rev094/prototypes/delivery-intelligence` at `d9fd19b`, with `DATABASE_URL=postgres://di:di@localhost:54329/rev_094f`. Another agent's e2e run was using the machine at the same time.

| Command | Result |
|---|---|
| `npx tsc --noEmit -p .` and `npx eslint .`, in parallel | Both exit 0 |
| `NO_COLOR=1 npx vitest run --maxWorkers=3` | Exit 1, 88 minutes under heavy load: 3189 passed, 13 failed, 3 skipped. 11 failures were 20-second timeouts in `lib/estate/assess.test.ts` and `maps.test.ts`, each on its own. None was `Another estate scan is running.`, so the cleanup held. The other 2 were one test in `lib/sync/jira/run.test.ts` and one in `components/sections/merge-base.test.tsx`, each recorded at over 4,500 seconds (the machine stalled), plus a second test in `run.test.ts` that failed right after with `refused`, behind the stalled run |
| Those four files, each alone | All passed: `run.test.ts` 114, `merge-base.test.tsx` 2, `assess.test.ts` 33, `maps.test.ts` 26 |
| `npm run build`, alone | Exit 0 |
