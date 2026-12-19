# Review 2.2a: Jira client, config and field resolver

Reviewer: Opus, independent (did not build it). Reviewed at `eedd14f` against `packet-2.2-jira-client.md` (sections 1 to 4, 7 and 8), `build-report-2.2a.md`, and packet 2.3 for how the client will be used. No file changed except this one.

## Verdict: PASS WITH FIXES

The structure is right: one queue, one place that touches the header, two `POST` paths, and no guessing in the resolver. I could not make the client itself leak the header. Four things must be fixed before merging. Two of them (F1, F2) let the client return a short or empty list as if it were complete, and the reconcile run would then soft-delete real issues. F2 also needs a change to the packet, because the builder followed it as written.

All file references are under `prototypes/delivery-intelligence/`.

## Must fix before merging

**F1 (critical). A 200 response without the expected array is read as "no results".** `lib/sync/jira/client.ts:244`, `269`, `289`, `309`; also `251-252` and `320`. The code uses `res.issues ?? []`, and the same for the other lists.

- **Failure case.** `idsInScope` gets a 200 with `{}`, `{"issues":null}`, `{"errorMessages":["x"]}` or `[]`. Each returns `[]`, with no error and no warning. Reconcile then sets `deleted_at` on every issue in the run's projects. If page 2 is `{}`, the result is page 1 only, also with no warning, and everything after it is deleted.
- **Same fault elsewhere.**
  - `changelogs`, `sprints` and `users` return empty results for `{}`.
  - `{"issues":[{}]}` gives `[undefined]` as the id list.
  - `fields()` and `statuses()` hand back whatever object arrived.
- **Wrong error class.** A body of `null`, or a changelog entry without `changeHistories`, throws a plain `TypeError`. Packet 2.3 turns only a `JiraError` into a failed run, so the `sync_run` row could stay `running`.
- **Fix.** Check the shape of every 200 before using it: the list is an array, each issue has a non-empty string `id`, each changelog entry has an `issueId` and a `changeHistories` array, and `nextPageToken` is a string, null or absent. Otherwise throw a `JiraError` naming the method and path. Add one test per method, and one where only page 2 is malformed.

**F2 (critical, needs a packet change). `isLast: false` with no token ends the scan with only a warning.** `client.ts:241-245`.

- **Failure case.** Jira says there are more pages but sends no token. `idsInScope` returns page 1 as the full list, and reconcile deletes the rest. In an incremental run the cursor moves past issues that were never read. Reconcile only deletes, so those issues stay missing until someone edits them.
- **Why the packet is wrong here.** Section 3 says to "log a warning and trust the token" in both directions. That is safe when `isLast` is true and a token is present, because the client reads on. It is not safe the other way round: Jira has said the list is incomplete.
- **Fix.** Change the packet so that `isLast === false` with no token throws a `JiraError`. Three tests use this case to trigger the warning and need the other mismatch instead: `client.test.ts:196`, `218` and `686`.

**F3 (major, credential path). Two errors from the auth object reach the caller unchanged.**

- **`auth.invalidate()` is called outside any `try`** (`client.ts:181`). If it throws, the raw error escapes: not a `JiraError`, and with its message, stack and cause intact. With a marker in the message, the marker reached the caller.
- **A `JiraAuthError` from `authorization()` is rethrown as it is** (`client.ts:145-146`). A marker in its message or its `cause` reached the caller. The other four kinds of failure I tried were all re-made without the original text, so this is the one gap. Part B is due to throw this class after a refused sign-in, where the request body holds the client secret.
- **Fix.** Re-make the `JiraAuthError` the way the other classes are, with the method, the path and fixed wording. Wrap `invalidate()` and treat a throw as `false`. Test both with a marker in `message` and in `cause`.

**F4 (major). A connection cut in the middle of a 200 body is not retried, and is reported as bad JSON.** `client.ts:174-178`.

- **Failure case.** I ran Node's own `fetch` against a local server that drops the socket part-way through the body. The result was one request, no retry, and `the response was not valid JSON (status 200)`. The packet says to retry network errors. Large search pages make this the likeliest network fault in a backfill, and one drop fails the whole run. It is loud, so no data is lost.
- **Fix.** Read the body with `res.text()` inside the block that treats failures as network errors, then run `JSON.parse` separately and keep today's error for real bad JSON. Every call is a read, so a retry is safe.

## Can wait, in order of importance

- **F5. `maxRetryAfterMs` is not checked** (`client.ts:113`, `211`). `NaN` turns the cap off with no sign: a `Retry-After` of 86400 slept for 24 hours. `Number(undefined)` is an easy way to get there. `-1` refuses even `Retry-After: 0`. `maxTries` is checked, so check this the same way (finite, 0 or more). Best done with F1.
- **F6. The header value is not checked before it is sent** (`client.ts:153-155`). If `authorization()` returns `undefined`, the client sends the literal text `undefined`; an empty string is sent as an empty header. A value with a line break or a non-Latin character is refused by `fetch`, and the client reports `network error` after every try. None of these leak. Throw `JiraAuthError` at once unless the value is a non-empty string of printable ASCII.
- **F7. `changelogs` hides ids that Jira did not return** (`client.ts:261`). Every requested id starts as `[]`, so "no history" and "Jira left this issue out" look the same, and the normaliser would build a deliverable with no PDLC moves. Passing a key instead of an id gives `[]` for the key and puts the real history under the id. Either leave unreturned ids out of the map, or document it and have 2.3 raise a finding for a Tech Deliverable with no history. `users` also returns fewer rows without saying so; a comment on the interface is enough there.
- **F8. `sprints` and `users` stop quietly on an empty page marked `isLast: false`** (`client.ts:291`, `311`). The test at `client.test.ts:282` fixes this behaviour in place. It is F2 again with a smaller effect, because 2.3 never deletes sprints or users. Throw here too. Also, `startAt` advances by rows received: if Jira pages by position and leaves out deleted accounts, rows repeat (simulated: 50 rows, 48 unique). A repeated key makes a multi-row Postgres upsert fail, so remove duplicates by id.
- **F9. A built-in field the site lacks disappears without a trace** (`lib/sync/jira/fields.ts:64-67`). With `Start date`, `Due date`, `Sprint` and `Assignee` all absent, or with `Due Date` capitalised, `missing` is still `[]`. Every planned start or end would then be null and nobody would be told. This follows the packet, which requires only custom fields. Suggested: also return the names of absent optional fields, so 2.3 can record a finding, and look up `assignee` and `duedate` by id.
- **F10. A repeated page token costs 10,000 requests before it stops** (`client.ts:233-246`, `264-276`). It ends in an error, so nothing is lost, but it spends the site's rate limit, and `searchAll` hands the same issues to the database each time. Throw when a token equals the one just sent.
- **F11. Test gaps.** Eight of the 46 deliberate breaks passed every test (table below). The ones worth closing:
  - The text of a `JiraRateLimitError` or `JiraUnavailableError` from auth reaching the caller.
  - Header data attached to an error as a property: `everything()` in the leak test never inspects the error object itself.
  - `console.debug`.
  - `does not use up a try on the 401 retry` passes whether or not the 401 uses up a try. Use 401, then 503, then 200 with `maxTries: 2`.
  - The default of 5 tries.
  - `Content-Type` on a `POST`.
  - The path allowlist covers only the paths the test happens to call. Checking the list inside `attempt` would cover all of them.
- **F12. No time limit on a request.** A stalled connection holds the single queue until Node's own limits apply. Add `signal: AbortSignal.timeout(...)`, with a timeout treated as a network error.
- **F13. Loose `Retry-After` parsing** (`client.ts:96-104`). `1.5`, `-5` and `2, 3` are read by `Date.parse` as dates in the past, so the client waits 0 ms instead of backing off. A real `0` makes all five tries with no pause. A `NaN` or negative wait from auth is passed straight to `sleep`. Accept only whole seconds or a date ending in `GMT`, and never wait less than the jittered backoff. Export the parser so part B does not write a second one.
- **F14. Small points.**
  - Comments at `client.ts:4` and `lib/sync/jira/errors.ts:35` still list only 503 and network errors.
  - `defaultHubId: 'hub-london'` matches the fixture, but the app's own London hub is `hub-ldn`, so the placeholder matches no real hub.
  - Two fields named `Stage Gate Cleared` fail the run, although the sync never reads that field.

## Notes for later packets

- **2.3, reconcile.** Even with F1 and F2 fixed, refuse to soft-delete when the id list is empty, or when it would remove more than a set share of the issues. The portfolio import already pauses above 10%. A permission removed from the sync account looks exactly like deletion, and the client cannot tell them apart.
- **2.3, waits.** One request can sleep for up to 20 minutes (four waits of 5), longer than the 15-minute poll. Runs must not overlap.
- **2.3, duplicates.** An issue edited during a scan can appear on two pages, so `idsInScope` and `searchAll` can repeat an id.
- **2.2 part B.** Until F3 is fixed, anything placed in a `JiraAuthError` message or cause reaches the caller and the `sync_run` row.
- **2.5.** Check in the sandbox that an empty search returns `issues: []` rather than leaving the key out, and whether `isLast: false` without a token ever occurs. I made no call to Jira, so both are unverified.

## What I checked

**1. The header value.** I read every line that handles it, then ran the client with a marker value.

| Attempt | Result |
|---|---|
| Error message, stack and cause; inspecting the error and all its properties | No leak, except F3 |
| `JSON.stringify` and `util.inspect` (hidden properties, getters, any depth) of the client | No leak. JSON gives `{"requestCount":1}` |
| Redirect to a second local server, with Node's own `fetch` | Second server received nothing |
| Header with a line break or a non-Latin character. Node's own error can quote the value | Dropped, no leak (see F6) |
| Auth throwing a string, a plain `JiraError`, a rate-limit error or an unavailable error holding the marker | Re-made, no leak |
| Cloud id with a trailing newline, `/../`, a leading space, no dashes, an array, an object with `toString` | All refused, and the message does not echo the value |
| Anything on stdout or stderr | Nothing |

Page tokens and JQL travel only in the JSON body, account ids are URL-encoded, and a board id must be a positive whole number, so none of them can change the host or path. `lib/jira/template.ts` supplies no part of a URL, and neither do project keys.

**2. Packet sections 3 and 4.** These work as specified:

- Paging, joining histories across pages, and batches of 1000 and 50.
- The queue, including while a request waits to retry and after a failure. Four queued calls with two failing settled correctly.
- Try counts, the backoff formula, both forms of `Retry-After`, and the wait cap at its exact boundary.
- The 401 rule, 403, and 404 with the board id.
- Story points: preferred name, fallback name, neither, both, and a duplicate.

**3. Realistic failures.**

- **Could lose data silently:** F1 and F2 (issues), F7 (changelogs), F8 (sprints and users), F9 (dates and assignees).
- **Fine:** an abandoned iterator leaves nothing in flight and the next call works. A page that fails part-way throws after the earlier pages were handed over, so 2.3 must move its cursor only at the end, as planned. 200,000 ids took 0.2 seconds and 200 requests.

**4. Deliberate breaks.** 46 breaks, one at a time, each restored from the original bytes. 38 were caught:

| Break | Caught by |
|---|---|
| Queue dropped; queue released during a retry wait | `never has two requests in flight…`, `holds the queue while a request waits to retry` |
| Header in `console.log`, in an error message, or in a `cause` | `is absent from every error message, stack and cause, and from console output` |
| `auth` exposed on the client; a new method with a new path | `is absent from JSON.stringify and inspect of the client` |
| Unknown auth error passed through | `turns an unknown error from auth into a JiraAuthError…` |
| Redirects followed; cloud id pattern not anchored | `builds every URL…`, `refuses a cloud id that is not a UUID` |
| Wait cap ignored; cap off by one | `throws at once, without sleeping…` and 2 more; `waits for a Retry-After exactly at the cap` |
| One try too many; 500 retried; 502 not retried; no jitter; `Retry-After` ignored (both forms) | The matching retry tests, 1 to 5 each |
| 401 not retried; retried twice | 3 tests; `throws JiraAuthError on a second 401` |
| Search stops on `isLast`, or after page 1; warnings removed; page size changed | `warns and trusts the token…`, `pages with nextPageToken…` and others |
| Changelogs, sprints or users stop after page 1; second changelog page replaces the first; only the first user batch | The matching paging tests, 1 each |
| `idsInScope` asks for `*all` | `asks for fields=id only…` |
| First of two ambiguous fields picked; picked but still reported | 3 tests; 2 tests |
| Case-insensitive match; `Story Points` preferred; missing fields or story points not reported | 1 to 3 tests each |
| Every automation field optional; overlap set to 0 | `requires every custom field except…`, `holds the sync settings` |

Eight passed every test: `console.debug` of the header, request headers attached to an error as a property, the auth rate-limit text passed on, the default of 5 tries changed to 50, the 401 using up a try, `MAX_PAGES` lowered to 100 (the test compares with the constant), `Content-Type` removed, and a new `POST` path on a branch inside `sprints`.

**5. Config and export.**

- `lib/config/jira.ts` builds all 39 custom field names, the built-in names, the issue types and the PDLC statuses from the template and `PDLC_STAGES`. No logical keys collide. The two story-point names are written by hand; the template holds `Story Points` only inside a note, so that is reasonable.
- It holds nothing site-specific. The diff contains no real hostname, id, email or token, and `.env` is ignored.
- A fresh `out/` and `.next/static` contain none of 12 search terms (client, resolver and error names, config names, the host and the paths). Nothing in `app/`, `components/` or `lib/` outside `lib/sync` imports the sync code or `lib/config/jira.ts`.
- The diff touches the seven permitted files only.

**The build report** is accurate, with two small corrections. Deviation 10 says both story-point names are checked for duplicates, but a duplicated `Story Points` is not reported when `Story point estimate` exists (this is the better behaviour). It also says deviations 1 and 9 are superseded; deviation 1 is about type names and still stands.

## Command results

Run from `/C/dev/work-showcase/_build/2.2a/prototypes/delivery-intelligence`, without `DATABASE_URL`.

| Command | Result |
|---|---|
| `npm test` (with lint and typecheck running) | Exit 0. 50 files passed, 2 skipped; 835 tests passed, 19 skipped |
| `npm run typecheck` | Exit 0 |
| `npm run lint` | Exit 0 |
| `npm run build` (on its own) | Exit 0 |
| `npm test` eight more times, each with lint running | 7 passed, 1 failed (below) |
| `npm test` alone, after the last break was restored | Exit 0. 835 tests passed, 19 skipped |

**The unidentified failure is very likely this one, and it is not from this packet.** It came up in 1 of the 8 runs:

```
FAIL lib/engine/compute-all.test.ts > performance > computes ~900 work items well under 50 ms
AssertionError: expected 65.40611999999996 to be less than 50   (compute-all.test.ts:149)
```

It measures elapsed time, so it fails when the machine is busy; other work was running on this machine at the time. The branch does not touch that file. The builder did not record a name, so I cannot prove it is the same failure. It is worth loosening the limit or moving the test out of `npm test`, because it will also fail at random in CI.
