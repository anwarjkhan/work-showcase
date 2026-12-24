# Review 2.2b: Jira sign-in and environment (task 09.4)

Reviewer: Opus, independent (did not build it). Reviewed at `aa9e1f3` (tip of `codex/stage-1-and-wp11`), worktree `_build/rev094`, branch `review/09.4`. I read `packet-2.2-jira-client.md` sections 3, 5 and 6, `build-report-2.2b.md`, `review-2.2a.md`, threat T1 and T2 in `stage-2/threat-model.md`, and the plan row for 09.4 and its merge note. I then read the code as it stands after 08.4, 12.1, 12.2, 13.1 and 15.1: `auth.ts`, `env.ts`, `transport.ts`, `client.ts`, `errors.ts`, and every caller (`scripts/jira-sync.mjs`, `scripts/sync-schedule.mjs`, `lib/sync/watch.ts`, `lib/sync/jira/run.ts`, `lib/estate/env.ts`, `lib/estate/client.ts`, `scripts/estate-scan.mjs`, `scripts/accept-check.mjs`, `scripts/jira-sandbox-seed.mjs`, `scripts/jira-p2-check.mjs`). No code was changed. The only file this review adds is this one.

No call went to Jira, Atlassian or any other outside host. Every probe used a fake `fetch`, except the redirect check, which used Node's own `fetch` against two servers on 127.0.0.1. Marker secrets were `SECRET-MARKER-1` to `-5`.

All paths below are under `prototypes/delivery-intelligence/`.

## Verdict: PASS, with three should-fix items

Both sign-in methods do what packet 2.2 section 5 asks. In about 140 probe cases covering every failure kind, I could not get a secret, a header value or an access token into an error, a cause, a property, a log line, a run result or the console. The gap from review 2.2a F3 is closed: `transport.ts:180-181` now rebuilds a `JiraAuthError` from auth with the client's own wording, and a test fails when that is undone. Token refresh fails closed. The environment checks name variables and never values. Of 21 one-line breaks I made, 20 failed at least one test. The one that passed is S3.

## Must fix

None.

## Should fix

**S1. Through the client, every sign-in failure gives the same message, and that message points to the wrong things.** `lib/sync/jira/transport.ts:180-181`.

- **What happens.** `auth.ts` gives each sign-in failure its own fixed text, with nothing secret in it: `sign-in was refused (401). Check the client id and secret.` (`auth.ts:124`), `the response was not in the expected shape` (`auth.ts:79`), `not valid JSON` (`auth.ts:67`). The transport throws all of these away, rightly given F3, and puts one sentence in their place: `sign-in failed. Check the credentials, the scopes given to them, and the account's project permissions.` The `status` is also dropped. My run probe (`dryRunJira` with `clientCredentialsAuth`) recorded that same sentence for a 400, a 401, a 403, bad JSON and a 200 with no `token_type`. That is the text that reaches the `sync_run` row and the command's output.
- **Why it matters.** Build report choice 2 counts on "a clear shape error" if the sandbox leaves out `token_type`, and asks packet 2.5 to check for it. The operator will never see that error. They will see advice about scopes and project permissions, which have nothing to do with a token request that was refused or arrived in the wrong shape.
- **Fix.** Keep F3: never pass on what auth threw. But choose the wording from fixed sign-in reasons, for example a `reason` code on `JiraAuthError` that `auth.ts` sets from a closed list (`refused`, `shape`, `json`, `input`) and that the transport maps to its own fixed sentences, plus the status when it is 400, 401 or 403. Add a test that a marker in the message or `cause` still does not get through, and that each reason gives its own text.

**S2. `scripts/jira-p2-check.mjs` handles the API token outside `auth.ts` and `env.ts`** (`scripts/jira-p2-check.mjs:23-37`), added in 12.2 S5.

- **What is missing.** It builds its own `Basic` header from `process.env`. It does not trim values, does not check the email for a colon, does not check the header, sets no time limit (`signal`), and has no `try` around `fetch` or `res.json()`. A network failure or bad JSON ends in an unhandled rejection, and Node prints the stack. Its cloud id check, `/^[0-9a-f-]{36}$/i` (line 25), is looser than `UUID`. It ignores `JIRA_AUTH`, so with `client-credentials` set it says the variables are missing instead of saying it supports API tokens only.
- **Risk.** Low. The URL is fixed, `redirect: 'error'` is set (line 36), and Node's `fetch` errors do not quote request headers. But it is a second credential path that none of the 09.4 tests cover. Threat T2's planned test ("no other file … calls `fetch`") would not catch it either, because it sits in `scripts/`.
- **Fix.** Use `readJiraEnv()` and `env.auth.authorization()` (or the transport with a one-request allowlist). Wrap the run in `try` and print a fixed message. Add a time limit.

**S3. Nothing tests that `JIRA_BOARD_PROJECTS` keeps its value out of the message.** In `lib/sync/jira/env.test.ts:12`, `ALL`, the list of variables the value-leak test (`env.test.ts:180`) goes through, was written for 09.4 and does not include `JIRA_BOARD_PROJECTS`, which 12.x added (`env.ts:78-95`). I added `+ pair` to the message at `env.ts:84`, and all 284 tests in the six related files still passed (break 21 below). The messages are fixed today; my probe confirmed that. Fix: add `JIRA_BOARD_PROJECTS` to `ALL` (and `named()`), and give it a marker case. While there, add `JIRA_SITE_KIND` and `JIRA_SANDBOX_ACCOUNTS` if `readJiraEnv` callers read them in the same run.

## Nits

- **N1. A token can be stale when it arrives.** Callers waiting on a fetch get its token without a check against `refreshAt` (`auth.ts:129-136`, `150`). A 2-second token that took 10 seconds to arrive went to the caller (probe). Jira then answers 401, and the client's one retry recovers. Harmless with `expires_in: 3600`. A check that `now() < refreshAt`, or refusing a token whose life is shorter than the time the request took, would close it.
- **N2. `expires_in` has no upper limit** (`auth.ts:73-75`). A value of `1e9` caches a token for about 30 years. The token would still be refused when Atlassian expires it, and `invalidate()` recovers. A cap (for example a day) costs nothing.
- **N3. A redirect from the token URL is reported as `network error`** (`auth.ts:116-118`), so the client retries it as unavailable up to `maxTries` times, each time to the same fixed URL. Nothing goes to the other host: I checked this with real `fetch` against loopback servers, and the second server got 0 requests. The diagnosis is wrong, though. With `redirect: 'error'`, a `TypeError` cannot be told apart from a network fault without reading its cause, so this is a comment at most.
- **N4. The sign-in time limit is always `DEFAULT_TIMEOUT_MS`** (`auth.ts:109`), whatever `timeoutMs` the client was given. Fine today, because no caller sets one.
- **N5. `jira-sandbox-seed.mjs` asks for the header once per request and does not act on a 401** (`scripts/jira-sandbox-seed.mjs:55`). For client credentials this means a token that expires during a 429 wait is sent again. The seed is a manual sandbox command, and it fails loudly with a fixed message (line 194).
- **N6. The build report is out of date in places.** It counts 141 tests, but `auth.test.ts` and `env.test.ts` have grown since. "The UUID pattern is written in both `env.ts` and `client.ts`" now means `env.ts:21` and `transport.ts:62`. Neither matters for the merge.

## Verified

**1. Both sign-in paths build the request correctly, send it only to the expected host, and never follow a redirect.**

| Check | Where | How I proved it |
|---|---|---|
| API token: `Basic` base64(`email:token`), UTF-8; `invalidate()` gives false | `auth.ts:40-52` | Test `gives Basic…` uses a hand-written base64 value; my probe matched |
| A colon in the email is refused, and blank values are refused | `auth.ts:36-44` | Break 11 caught |
| Client credentials: `POST`, form-encoded body with `grant_type`, `client_id` and `client_secret`, to the constant `https://auth.atlassian.com/oauth/token` | `auth.ts:30`, `103-110` | Test `posts a form to the fixed URL…`. No option or variable can change the URL (`TOKEN_URL` is a `const`, and nothing in `env.ts` touches it) |
| `redirect: 'error'` on sign-in and on every Jira request | `auth.ts:108`, `transport.ts:199` | Breaks 1 and 18 caught. Real `fetch` against a loopback 307 sent the second server 0 requests on both paths |
| Jira base URL comes only from a UUID cloud id; a path is matched against the allowlist before it is sent | `transport.ts:128`, `145`, `158` | Read. Tests in `client.test.ts:169`, `191` |
| A header value that is not printable ASCII, or is empty, is refused before anything is sent | `transport.ts:186` | Probe: CRLF injection, `''`, `undefined` and a non-ASCII value each gave `JiraAuthError` with 0 requests sent. Break 19 caught |
| An access token must be printable ASCII with no spaces, and `token_type` must be Bearer in any case | `auth.ts:34`, `70-78` | Breaks 9 and 10 caught |
| The estate scan uses its own `JIRA_DISCOVERY_*` sign-in and never borrows the sync's | `lib/estate/env.ts:25` | Probe: sync variables alone give "the sign-in variables are missing (JIRA_DISCOVERY_EMAIL…)" |

**2. Token refresh and expiry.**

| Check | Where | How I proved it |
|---|---|---|
| A token is cached until 5 minutes before it ends, or half its life when it lasts under 10 minutes; its life counts from when it was asked for | `auth.ts:81-84`, `98`, `120` | Breaks 4, 5 and 12 caught |
| An expired token is never reused, even when the refresh fails | `auth.ts:149` | Probe: refresh due and the token endpoint answers 401 twice. Both calls gave `JiraAuthError`, there was no fall-back to the old token, 3 fetches were made, and the next good answer was used |
| Callers that arrive together share one fetch, and a failed fetch is not cached | `auth.ts:128-144` | Probe: 5 callers at expiry made 1 fetch and got 1 header. Break 7 failed 26 tests |
| `invalidate()` drops the token and disowns a fetch in progress; the client then retries a 401 once | `auth.ts:152-156`, `transport.ts:222-235` | Break 8 caught. The tests for `invalidate()` during a fetch cover all three orders |
| `invalidate()` throwing counts as false, and what it threw does not get out | `transport.ts:224-228` | Probe with a `JiraAuthError` holding a marker. Break 20 caught |
| Nothing is written to disk or the database: the token lives in closures only, and the auth object is frozen | `auth.ts:94-95`, `146` | Read. `JSON.stringify(auth)` is `{"kind":…}` (test) |

**3. No secret in an error, cause, property, log line, run result or JSON output.** Two probes, both with 0 leaks:

- **First probe.** Its leak check looked at the error, its message, stack and cause, every own property (hidden ones too), `inspect` with and without custom inspect, the auth object, the client, and all console methods and both streams.
  - Jira failing in each of 11 ways (network error with a quoting cause, 400/401/403/404/429/500/503 with bodies and headers that echo the secrets, a timeout, bad JSON, a 302), with each sign-in method: clean.
  - Sign-in failing in each of 14 ways (the same 11, plus a bad token, a bad type and a missing expiry), read directly and through the client: clean.
  - **The 2.2a F3 gap.** An auth that throws a `JiraAuthError`, `JiraRateLimitError`, `JiraUnavailableError`, `JiraError` or a string, each with the marker in its message, `cause` and a `body` property: every one was rebuilt (`transport.ts:172-182`). Break 17, which reverts this, was caught by `makes every error from auth again…`.
  - `readJiraEnv` with a marker in each variable, and in the wrong variable: clean, and nothing was logged.
- **Second probe.** `dryRunJira` (the result the commands print, save with `--json`, and that the `sync_run` row is written from, `run.ts:136-143`) with each failure kind on the Jira side and on the sign-in side: every recorded error is fixed text, and the console got 0 calls.
- **Callers.** `jira-sync.mjs:117`, `sync-schedule.mjs:76` and `accept-check.mjs:84` print only a `JiraError`'s message or a fixed sentence. `watch.ts:72-73` logs no message. `estate-scan.mjs:128` prints only a `JiraError`'s message. `run.ts:142` stores only a `JiraError`'s message, and every one built on the credential path is fixed text.
- **Repository.** No real host, email or token. The `ATATT…` strings are fake values in tests. `.env` is ignored by Git (`.gitignore:25`) and not present.

**4. Environment checks** (`env.ts`). The probe and the tests show each of these:

- Missing settings are listed together in one message.
- Each malformed value is named by its variable: cloud id, project keys (they go into JQL), board ids, `JIRA_AUTH`, email, a token with a space or a line break.
- Both methods set without `JIRA_AUTH`, in full or in part, is refused with a message that names the variables and says to set `JIRA_AUTH` (`env.ts:124-127`).
- `JIRA_AUTH` naming one method when only the other's variables are set names the missing ones.
- No value appears in any message.
- Breaks 13 to 16 were caught. The one gap is S3.

**5. Tests catch broken guards.** I made 21 breaks, one at a time, each a one- or two-line `sed` change. After each I ran `auth`, `env`, `client`, `transport`, `estate/env` and `sync/schedule` tests (285 tests), then restored the file with `git checkout`. `git status` was clean afterwards.

| # | Break | Caught by |
|---|---|---|
| 1 | Sign-in follows redirects | `posts a form to the fixed URL…` |
| 2 | Bad-JSON sign-in error quotes the text | `refuses text that is not JSON…`; the client-credentials leak test |
| 3 | A refused sign-in reads and quotes the body | `400/401/403/404 is a JiraAuthError naming the status` (6 tests) |
| 4 | No refresh margin | `refreshes a token that lasts…` (6) |
| 5 | Refresh 1 ms late | `refreshes a token that lasts…` (6) |
| 6 | Network error message keeps the cause's text | `… with no trace of the cause` (7) |
| 7 | Failed fetch kept as the shared fetch | 26 tests |
| 8 | `invalidate()` keeps the token | `invalidate() drops the token…`, `signs in again after a 401…` |
| 9 | `token_type` not checked | 3 tests |
| 10 | Access token with a space accepted | `refuses an access_token with a space…` |
| 11 | Colon in the email allowed | `refuses an email with a colon…` |
| 12 | Life counted from arrival | `counts the life from when the token was asked for…` |
| 13 | Env message quotes the value | `not in an error, for any variable`; estate env test |
| 14 | Env guesses between methods | `does not guess between methods` (3) and 1 more |
| 15 | Env values not trimmed | 5 tests |
| 16 | Env credentials not checked for spaces or control characters | 4 tests |
| 17 | Transport rethrows a `JiraAuthError` from auth as it is (2.2a F3) | `makes every error from auth again…` |
| 18 | Transport follows redirects | `builds every URL … and refuses redirects` |
| 19 | Header check partly off (`false && typeof …`, so only the type test is skipped) | `throws JiraAuthError without sending anything…` |
| 20 | `invalidate()` throw escapes | `counts invalidate() throwing as false…` |
| 21 | `JIRA_BOARD_PROJECTS` message quotes the pair | **Not caught** (S3) |

## Check results

Run from `/C/dev/work-showcase/_build/rev094/prototypes/delivery-intelligence`, with `DATABASE_URL=postgres://di:di@localhost:54329/rev_094r` (a fresh database made for this review). No build and no e2e. Another check run was using the machine at the same time.

| Command | Result |
|---|---|
| `npx tsc --noEmit` and `npx eslint .`, in parallel | Both exit 0 |
| `npx vitest run lib/sync/jira --maxWorkers=3` | Exit 0. 28 files; 839 passed, 1 skipped (L17, which needs `DI_LONG_TESTS`) |
| `npx vitest run --maxWorkers=3` (full suite, once) | Exit 1. 3142 passed, 11 failed, 3 skipped. All 11 are in `lib/estate/assess.test.ts`, `maps.test.ts` and `scan.test.ts`: a 20 s timeout, then `Another estate scan is running.` in the tests after it, because the timed-out scan still holds the lock |
| Those three files alone, `--maxWorkers=1` | `scan.test.ts` passed (21). `assess` and `maps` failed again the same way, with the first test timing out at about 22 s under load |
| `assess` and `maps` alone with `--testTimeout=90000` | Both passed: 33 tests (112 s) and 26 tests (289 s) |

The estate failures are timing under load, not a fault in this task: neither file touches the sign-in code, and both pass when given time. The estate tests should still free the scan lock after a timed-out test, because one slow test currently fails every test after it.

Probe scripts and outputs (outside the repository): `C:/Users/anwar/AppData/Local/Temp/claude/s/794106029177/scratchpad/orch/rev094-probe.mjs`, `rev094-probe-run.mjs`, `rev094-breaks.sh`, `rev094-breaks.txt`.
