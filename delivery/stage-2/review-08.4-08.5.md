# Review: fixes to 08.2 and 08.3, the estate scanner (08.4), resolver and fingerprint (08.5)

Reviewed by a separate Opus instance on 20 and 21 December 2026, on `build/08.5` at `4a003e1`. I built none of this work. I ran the tests, wrote my own probe scripts against the sample estate through the real client, transport and database (`rev_085`), changed replies on the way back from the fake, and made deliberate breaks. Every file was restored. No real Jira site was called.

Paths are under `C:/dev/work-showcase/_build/08.5/prototypes/delivery-intelligence/`. Line numbers are at `4a003e1`.

## Verdicts

| Part | Verdict |
|---|---|
| 1. Fixes in `a0a6117` | **Ready.** Every finding I checked holds, and four of my valid re-breaks were caught |
| 2. 08.4 scanner | **Not ready.** Four must-fix findings: one odd workflow anywhere on the site stops every full scan for good; a resumed full scan marks live projects gone; a scan that lost its lock overwrites the run that took over; a dropped database connection crashes the command and prints the database address |
| 3. 08.5 resolver and fingerprint | **Ready once three should-fix items are fixed.** No must-fix items of its own. Ids and list order do not leak, and names are compared exactly. Three should-fix items: one configuration can get two fingerprints in two ways, and a similar field of another kind splits groups. It inherits the scanner's habit of reading an empty answer as "absent" (S2) |

## What I ran

- Estate, database, sync and Jira tests with the database: 24 files, 689 tests, all passed (96 s, `--maxWorkers=4`).
- The project-search parameters, the workflow shapes and `restrictedToWorkTypes`, checked against Atlassian's public API file (`swagger-v3.v3.json`, kept from the first review).
- About 30 probe scenarios (scripts in my scratchpad, outside the repository): replies cut short or empty, odd shapes, a lost lock with a second scan taking over, every backend killed, budgets of 1 and 3, delta against full, projects gone and coming back, two scans at once, a 401 when carrying on, scheme lists refused, the command line with credential-looking arguments, a bad database address.
- Break-and-test: 6 breaks. 4 were valid and all 4 were caught. 2 were mistakes of mine and are not counted: one hit a type declaration, and one changed only the TypeScript schema, which the tests do not load.
- Not run: lint, build, the full suite, browser tests.

Note on `rev_085`: one of my probes renamed `estate.scheme` for a moment. I renamed it back, checked that all 13 tables exist, and emptied the estate tables. `git diff` in the worktree was empty before this file was written.

## Part 1: the fixes in `a0a6117`

| # | Earlier finding | Now |
|---|---|---|
| 1 | N could not be told from A | Fixed. N has its own context. `load.test.ts` finds 16 configurations, as `expected.ts` does. A break that lets the global context beat a project's own was caught by the sample and load tests |
| 2 | Ids by list position | Fixed. Ids are hashed from what the record is. In my probes, removing UMBEL, LOVAGE, VERBENA or MAPLE left every other id the same |
| 3 | `expand=statuses` | Fixed. The fake refuses it. Allowing it again broke 46 tests |
| 4 | No link-type or issue-type maps | Fixed (`MAP_ITEMS`, tests in `estate.test.ts`) |
| 5 | Backlog could not name its target | Fixed (`gap_target`) |
| 6 | Current scan by start time | Fixed. Ordering by start time again was caught |
| 7 | Old scan could not be deleted | Fixed (`on delete set null`, tested) |
| 8 | Maps keyed by workflow | Fixed: keyed by issue type |
| 9 | Fake refused the gateway host | Fixed. Refusing the gateway again was caught. `assertNoneRefused()` now runs after every scan test |
| 10 to 14 | Reply shapes, E15 dates, E25 order, D's two faults, sample checks | Fixed or stated in the packet, as `review-08-estate.md` lists. I did not repeat each sample-figure break |
| 15 to 20 | Notes | Dealt with as listed. The packet now records P1 to P5 |

## Part 2: 08.4 scanner

### Must fix

**M1. One odd workflow, or one odd issue type, anywhere on the site stops every full scan for good.**
`lib/estate/client.ts:172`, `:181`, `:185` and `:153`, via the `check` at `:116-117`. A single item that fails the shape check throws away the whole list. For `list` units, `refusal()` (`scan.ts`) then stops the scan as `partial`.
- Input: add to `/workflows/search` one workflow that no scheme uses, with an extra transition `{type:'GLOBAL', links:[]}` and no `toStatusReference`. Atlassian's file makes `toStatusReference` optional, and Jira has "global looped" transitions (`loopedTransitionContainerLayout`, "SELF-LOOPED, GLOBAL LOOPED").
- Result: `partial left=1`, "GET /rest/api/3/workflows/search: the response was not in the expected shape". Every rerun stops at the same unit, and after 7 days a new scan starts and stops there again. No full scan can ever complete.
- The same happens when a team-managed project's workflow has this shape: the scope filter in `scan.ts` runs only after parsing. It also happens for one team-managed issue type with no `hierarchyLevel`: `GET /issuetype` is refused as a whole.
- Fix: check items one by one. Drop items with `scope.type === 'PROJECT'` before checking them. A workflow that cannot be parsed should become a `name:<its name>` row with `raw` null, which the resolver already reads as not read. Treat a transition with no `toStatusReference` as a loop (to its own status, or "any to itself"), not as a broken reply.

**M2. A full scan that carries on after a delta marks live projects gone.**
`lib/estate/scan.ts:717-718`. `markGone` compares this run's project list, read when the run started, with whichever scan is current when it completes.
- Input: a full scan stops on its budget while MAPLE does not exist yet. MAPLE is then created, and a delta lists it and becomes current. The full scan carries on and completes.
- Result: MAPLE gets `gone_at = 2026-12-22 09:00:08`, and the full scan becomes the current view. A live project is shown as gone until the next delta.
- Fix: in `markGone`, leave out every project that a scan which started after this run started has listed. Simpler: only mark gone against a base that started before this run did. Or read the project list again before completing.

**M3. A scan that lost its lock overwrites the run of the scan that took over.**
`lib/estate/scan.ts:120`, `:204-209` and `:292`. Losing the lock is noticed only through the connection's `error` event, and `close()` writes to the run row whoever now owns it.
- Input: process A's lock connection is killed. B starts, finds A's run `running`, and carries it on under the same id. A then hits `settle` and closes.
  - (K1) B stops on its budget. The run is left `failed`, carrying A's "lock was lost" error, and the next scan starts from zero (`resumed false`). B's progress is lost.
  - (K2) B completes. The run reads `complete` with `errors: [lock lost]`, and its `request_count` mixes both processes.
- A half-open TCP connection sends no `error` event at all, so A can carry on writing beside B.
- Fix: keep a token for each session on the run (a `session` uuid, or the backend pid), and write with `where session = mine`. Check the lock with a query on the lock connection (`select 1 from pg_locks where pid = pg_backend_pid() and objid = 727203`) before each unit's transaction, not by event alone. After losing the lock, write nothing to the run.

**M4. A dropped database connection crashes `estate:scan` and prints the database address.**
`lib/db/client.ts:18`: the `Pool` has no `error` listener.
- Input: while a scan waits on Jira, the database ends the idle pooled connections (a restart or a failover; I used `pg_terminate_backend` on `rev_085`).
- Result: `Unhandled 'error' event` on `BoundPool`. Node exits with code 1 and prints the error with its `client` object: `user: 'di', database: 'rev_085', port: 54329, host: 'localhost'`. The command's own careful message is skipped. The run is left `running`. The next run does carry it on, which is good.
- Fix: `pool.on('error', () => { /* dropped idle client: logged without detail */ })` in `createDb`. Any message should say "the database connection was lost" and print no fields of the error.

### Should fix

**S1. A short project list reads as complete, and a full scan then marks the rest gone.**
`lib/estate/client.ts:131`.
- Input: the project search returns 10 values with `isLast: true` and `total: 60`.
- Result: `complete`, and 50 projects get `gone_at`.
- Fix: for `/project/search`, require the number read to equal the last page's `total`, or stop as `partial`. More generally, refuse a `total` below what was read. Also consider refusing a full scan that would mark more than a set share of projects gone at once (for example the `status` filter being ignored, or Browse permission being lost), and warn instead.

**S2. Empty answers read as "absent", and give confident wrong results.**
`lib/estate/scan.ts:519`, `:523`, and the screen and context readers. Each probe returned an empty but well-formed reply:

| Empty reply | Scan | What follows |
|---|---|---|
| `issuetypescheme/mapping` | complete | 7 configurations with no issue types. ALDER `epicLevelCount 0`, so it would be Incompatible (`no-epic-level-issues`) |
| `fieldschemes/{id}/fields` | complete | Every field missing (8 configurations, 0 fields) |
| `field/search` | complete | Every field missing |
| `screens/{id}/tabs` | complete | Every field off the screens |
| `issueLinkType` | complete | Every link type missing |
| context lists | complete | Fields with no contexts |

Jira does not have an issue type scheme with no types, or a screen with no tabs. Fix: treat an empty issue type scheme, and a screen with no tabs, as not read (with a reason). Treat an empty site field list or link type list, when the template needs them, as not read, or at least add a scan warning. Document each choice in the packet.

**S3. A delta changes the configuration of a project it says it keeps "as it was".**
`lib/estate/scan.ts:548` and `:558`. The delta reads each field's project mapping again. A project Jira no longer lists drops out of every context that named it.
- Input: full scan, then UMBEL removed from the estate, then a delta.
- Result: UMBEL leaves configuration `cfg-6f43` (with VERBENA) for a new `cfg-2be0` of its own. Every field whose context listed it now has `contexts: []`, for example Deliverable ID and Pod. The unit still says "It is shown as it was until a full scan."
- Fix: for an unlisted project, copy its context membership from the base. Keep its project id in each `projectIds` it had, or resolve it from the base run.

**S4. A complete scan in which nothing could be read becomes the current view.**
- Input: a good full scan, then a full scan in which the four assignment lists, `/workflows/search` and `/field/search` all answer 403 (for example a token that lost its admin rights).
- Result: `complete`. It replaces the good scan as current, with 0 configurations and all 58 projects Not assessed.
- This fits the letter of section 8 (403 means not read, go on). But the result is a scan that reads as complete and has emptied the estate view. Fix: when every assignment list or every scheme of a kind was refused, close as `partial` or `failed` and keep the last good view. Or the packet could say a scan must have read at least one configuration to become current.

**S5. A passing database fault throws away days of progress.**
`lib/estate/scan.ts:184`. Any error that is not Jira's closes the run `failed`, and a failed run is never carried on. In my probe one failed insert closed the scan `failed` at 88 requests. A lost lock (M3) also ends `failed` with "Run the scan again".
- Fix: close as `partial` on database errors (`pg` errors with a SQLSTATE class 08, 40 or 57) and on a lost lock, so the next run carries on. Keep `failed` for real faults in the code.

### Minor

- A budget smaller than the largest unit makes no progress, and no message says why. With budget 3 the scan stopped at the same `left=85` for 31 runs. `unit()` (`scan.ts:305-309`) redoes a unit from its start. This is harmless at 5,000, but `requestBudget` should have a sensible minimum, or the message should say the budget is below what one unit needs.
- `restrictedToWorkTypes` in an unexpected shape (a string) is read as "every type" (`scan.ts:523`). Refuse it as an odd answer instead.
- When `/workflows/search` is refused (403), no `name:` rows are written. The resolver then says "The workflow X was not read" without the 403 reason.
- `--dry-run` silently ignores `--json`.
- A 401 when carrying on (an expired token on day 3) fails the scan, and its progress is lost. That follows the packet, but `partial` would let a fixed token carry on.

### Things that held

- Only the 21 GET paths and the one count POST in the packet were sent, and only to `api.atlassian.com`. The transport refuses anything else.
- `--token=…`, a bare argument, an unknown flag and an empty `--project` are refused without echoing the value.
- `manage:`, `write:` and `delete:` scopes, and a missing scope list, are refused. The scan's settings never fall back to the sync's `JIRA_*` settings.
- A bad database address gives one plain line.
- Two scans at once: exactly one runs. The lock is free again after a scan that throws.
- Budget and carry-on: the same run id, a request count across runs, and the last complete scan stays shown while a scan is partial.
- A partial delta is dropped once another scan is current. A delta keeps a project it does not see. A full scan marks a project gone and brings it back. A reused key is handled.
- Personal markers from the sample appear in no table. Raw replies are reduced to the fields used.

## Part 3: 08.5 resolver and fingerprint

### Must fix

None of its own. S2 above flows straight into it: an empty answer becomes a confident configuration.

### Should fix

**R1. One configuration gets two fingerprints when the field scheme lists every type.**
`lib/estate/resolve.ts:282`.
- Input: a project with Epic and Story, where the field scheme limits Risk Tier to `['1','2']` (both of its compared types).
- Result: `schemeTypes ["Epic","Story"]` and fingerprint `17add54c…`, against `null` and `4a70adcd…` for the same field with no limit. The two mean the same thing. Contexts for "any issue type" are already spread over the types; this list is not.
- Fix: always store the list of names. Write `null` as all compared types, or turn a list equal to all compared types into `null`.

**R2. Two transitions with the same ends count twice.**
`lib/estate/resolve.ts:221`.
- Input: "Finish" and "Reject", both from To do to Done.
- Result: two identical pairs (`tr=2`) and fingerprint `3e10e67b…`, against `4a70adcd…` with only one. Section 3 compares transitions by from, to and global, not by name, so these are one configuration.
- Fix: remove duplicate pairs before sorting.

**R3. A similar name of another kind is in the fingerprint.**
`lib/estate/resolve.ts:106`.
- Input: a text field "Risk Tiers", where Risk Tier is a select.
- Result: it is kept (`d0a048c1…`), though section 5 says a similar name counts only with the same kind. It cannot stand for the template field, so it splits groups like an unrelated field would (E27).
- Fix: for `similar` matches, require the template kind in `couldBeTemplateField`. Same words and alias must stay whatever the kind, because a wrong kind is a gap.

### Minor

- Two site issue types with one name (allowed in different cases, such as `Story` and `story`) are each given by name only. Workflows and contexts cannot then be told apart. This is rare. Consider adding the level, or a warning.
- `dimensions` on a not-read part lists the direct dimensions only (decision 10). 08.6 must add the dimensions that depend on them, or a screen that was not read will read as a screens gap.

### Ids, order and names

- Probes on the sample (E25 order and ids, E26 three changes, E27, E41) and the unit tests agree with the fingerprint rules. Nothing in `resolved` holds an id.
- `sortConfig` sorts by code unit.
- `matchName`: `risk-tier` and `Risk  Tier ` are same words, and `In preview` and `Deliverable IDs` are only similar. Exact names stay exact in the fingerprint.

### The ten decisions, against packet 08

| # | Decision | Judgement |
|---|---|---|
| 1 | Types outside the template are in the fingerprint, as name and level | Agree. Section 3 lists `issueTypes` with no filter, and E12 and `expected.ts` keep O apart |
| 2 | Options kept for each issue type | Agree. Sections 2 and 3 allow several contexts in one project, and a list for each field would lose that |
| 3 | "Could stand for" includes similar names | Agree for types and statuses. For fields, see R3: section 5 requires the same kind |
| 4 | Initial transition left out | Agree. Section 4 ignores it |
| 5 | A field the scheme lacks is missing, even if its row was not read | Agree. Section 2: "a field not associated with the project is missing, whatever its context" |
| 6 | A DIRECTED transition with no `from`, or an unknown type, makes the workflow not read | Agree, with M1: handle looped transitions first, or a real site will hit this path |
| 7 | A scheme naming an issue type the site lacks makes the project not read | Agree. Section 3: half a configuration would look like a different one |
| 8 | Screen-scheme `default` entry, default screen, workflow lookup by name | Agree. These are section 2's rules for screens and workflows |
| 9 | Groups equal `expected.ts`: 16 configurations | Confirmed by `load.test.ts` and by finding 1 above |
| 10 | Not-read parts carry only their direct dimensions | Acceptable for now. 08.6 must word the class reasons from it (see Minor) |

## Sources consulted

- Atlassian, Jira Cloud platform REST API v3 description (`swagger-v3.v3.json`), and the Workflows API group page: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflows/
- Atlassian issue tracker, "Global looping transitions in new workflow editor": https://jira.atlassian.com/browse/JRACLOUD-36498
