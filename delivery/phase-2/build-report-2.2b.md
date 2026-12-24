# Build report 2.2b: Jira sign-in and environment

Builder: Opus (`claude-opus-5-5`). Worktree `_build/2.2a`, branch `build/09.4`. Not pushed. No call was made to Atlassian or Jira.

## What was built

Under `prototypes/delivery-intelligence/`:

- `lib/sync/jira/auth.ts`: `apiTokenAuth` and `clientCredentialsAuth`. Secrets, headers and tokens live only in closures.
- `lib/sync/jira/env.ts`: `readJiraEnv`.
- `lib/sync/jira/auth.test.ts` and `env.test.ts`: 141 tests.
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
- **Duplicate pattern.** The UUID pattern is written in both `env.ts` and `client.ts`, because the client does not export its own.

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
