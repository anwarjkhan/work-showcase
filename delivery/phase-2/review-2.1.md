# Review 2.1: sample Jira payloads and CSV row checkers

Reviewer: Opus, independent (did not build it). Reviewed against `packet-2.1-fixtures-and-row-checkers.md`, `normaliser-cases.md` (with the orchestrator's corrections to N50 and N53) and `build-report-2.1.md`. No file changed except this one.

## Verdict: PASS WITH NOTES

The work is sound. The Jira payloads match the real REST v3 and Agile v1 shapes, every field, status, link type and issue type name matches `lib/jira/template.ts`, every manifest hash and row count is correct, the checkers follow the packet, and the repo-hygiene checks are clean. Two things must be fixed before packet 2.3 starts: the **N53 fixture does not fit the corrected case**, and the **README rows for N50 and N53 are out of date** (F1 and F2). Both are small edits to the fixtures. The other findings are notes for packets 2.3 and 2.4, or cheap improvements.

## Findings, ranked

### Must fix before packet 2.3

**F1 (major). The N53 fixture still goes Ideation to Build, but the corrected case says Ideation to Risk & control.** `lib/sync/jira/fixtures/changelogs.json`, history 70101 on DEMO-4 (issue 20004): `10000 "Ideation & Requirements" -> 10003 "Build, Test & Validate"`. Corrected N53 expects one forward move, `DQ2` naming *ideation-requirements and risk-control-compliance*, and Design `not-started`. What goes wrong: a 2.3 test that asserts the stages named in the DQ2 finding will fail against this fixture. The builder will then either bend the test to fit the fixture (and quietly change the case), or bend the fixture. Fix: point 70101 at `10002 "Risk, Control & Compliance Reviews"`, then add a history Risk to Build before 70102 so the later moves stay between neighbours (70102 Build to Launch, then 70103 Launch to Closed for N56). The issue's current status (Closed) can stay as it is.

**F2 (major, documentation). The README rows for N50 and N53 describe the old cases.** In `lib/sync/jira/fixtures/README.md`, line 75 (N50) still says "to a later stage … See the build report: Design and Build are not neighbours", and line 78 (N53) says "Ideation straight to Build". Packet 2.3 maps its tests from this table, so these rows must match the corrected cases.

### Should fix (medium)

**F3. N50 has no issue of its own, and the corrected N50 holds only on a slice of the history.** DEMO-3 has 12 status histories, ending in Build (it also carries N51, N52, N54, N55 and N58). Corrected N50 expects `current_stage` Risk & control, exactly two forward moves, Risk & control `in-progress` and Build `not-started`. That only holds on the slice [70001, 70010]. If the normaliser takes `current_stage` from the issue's `fields.status`, the test must also patch that status (DEMO-3 is in Build). The same applies to the stage-state expectations in N51 and N52. Two ways to fix it: add a clean Tech Deliverable for the happy path (own Deliverable ID, histories Ideation to Design to Risk only, status Risk), or have the README name the exact history ids and status override for each of N50, N51 and N52. The first is better, because N50 is the baseline case.

**F4. DEMO-29 (N09) carries other faults besides N09's.** It has Assignee Type `agent`, Agent ID `Code-Bot`, an `atlassian` assignee (…e05) and **no Human Reviewer**. Once the invalid id counts as absent, the normaliser will most likely also raise `DQ6 agent-without-reviewer`, and probably `unknown-agent`, because the fallback account is not an agent. N09 allows exactly one error (`invalid-pattern`) and no findings, so the test either fails or has to filter. Fix: give DEMO-29 a Human Reviewer (…e02), and decide what assignee the case should have; …ea1, the registered app, resolves cleanly.

**F5. The directory has no source in the phase-1 database.** `directory.json` gives `agentIdentities[].account_id` (needed for N31: an `app` assignee matched to an identity) and `pods[].option` (the Jira option value for a pod, needed for N06). `core.agent_identity` (`lib/db/schema/core.ts:135-150`) has no account-id column, and `core.pod` has no Jira-option column. Packet 2.3 can build against the fixture, but the real sync will have nowhere to read these from. The orchestrator should decide now: either a column on `agent_identity` and `pod`, or a config map in `lib/config/jira.ts`.

### Low

- **F6. Bad extracts and the 10% pause.** `pts-bad-rows` shares no `ir_ref` with `pts-20261126-1730`. Loaded after that baseline, all 10 refs disappear (100%), so the load pauses at step 6 and the test of rows being set aside never sees a finished load. `pts-bad-manifest`, `pts-bad-structure` and `pts-older` fail earlier (steps 2 to 4), so they are not affected. Packet 2.4 should load `pts-bad-rows` into an empty store, and say so in its tests.
- **F7. The next-day extract sits exactly on the pause threshold.** `pts-20261127-0900` removes 1 of 10 requests, exactly 10%. The spec says "more than 10%", so the importer must use `>` and not `>=`. That makes it a useful boundary test, but packet 2.4 must be told. The arithmetic: `pts-mass-delete` drops IR-1106, IR-1107 and IR-1108, 3 of 10 (30%) from the 1730 baseline, or 2 of 9 (22%) if 0900 was loaded first. It pauses either way, and the links file (3 to 3) does not trip the pause.
- **F8. Strict timestamps reject fractional seconds** (`checks.ts:72`). `2026-11-24T09:12:00.000Z` fails as `bad-type`. ISO 8601 allows fractions, and many exporters write milliseconds; if PTS does, every row fails. Add this to the PTS-owner questions, or accept `(\.\d{1,3})?` before the `Z`.
- **F9. `too-long` counts UTF-16 code units, not characters** (`checks.ts:106`). A 255-emoji title is rejected (checked). Use `[...value].length`.
- **F10. The test that claims to keep the value lists "in step with lib/types.ts" does not** (`checks.test.ts:150`). It hard-codes the lists. `as const satisfies readonly X[]` (`checks.ts:42-56`) only proves the constants are a subset of the type, so a value added to the union in `lib/types.ts` fails nothing. A type-level exhaustiveness check would close that gap: assert that `Exclude<InvestmentRequest['status'], typeof STATUS_VALUES[number]>` is `never`.
- **F11. Odd inputs to the checkers.** A cell that is not a string (a parser that breaks the `RawRow` contract) collapses the row into a single `(row):rule` error, hiding the other columns. Years 0000 to 0099 are rejected as "not a real calendar date", because `Date.UTC` maps two-digit years to 19xx. Both are harmless.
- **F12. `checks.test.ts:532`** compares the changed status row with `a[1]` whichever row changed. Correct for the current data, but brittle.
- **F13. Shape of the `Story point estimate` field.** On real sites it has `schema.custom` `com.pyxis.greenhopper.jira:jsw-story-points`, not `float` (`fields.json`, customfield_10201). Name matching is unaffected, but a site check that compares `schema.custom` with `FIELD_KIND_SCHEMA` would differ between fixture and reality.
- **F14. `fields-site-b.json` reuses every field id from site A,** so it does not prove the field map is per site. Give site B different ids, at least for `Story Points`.
- **F15. The fixtures are cast, not checked.** `index.ts` casts every file with `as unknown as`, so a typo in a fixture only surfaces in 2.3. A small shape test would help.
- **F16. The `JiraIssueLink` comment in `types.ts` is hard to read.** The data itself is right: DEMO-3's entry has `outwardIssue: DEMO-100` (reads "DEMO-3 provides DEMO-100"), DEMO-100's has `inwardIssue: DEMO-3`, and each link id appears on both ends. Better wording: "an entry with `outwardIssue: X` means *this issue* `type.outward` X".
- **Notes on the case text** (for the orchestrator, not fixture defects):
  - N09 says "see N23"; it should say N34.
  - N12's 300-character summary cannot come from a real site, because Jira Cloud caps summaries at 255. DEMO-55 is 300 UTF-16 units, or 299 code points, with a trailing space.
  - N20 run over the whole book also sees DEMO-5's DQ1 (the Epics are shared), so the test must drop DEMO-5. N21's "Epic E3" is covered by DEMO-10 and DEMO-11.
  - N40 lists `epic_key` and `deliverable_epic.epic_key`, which a re-keyed *story* cannot exercise. Re-key an Epic too, or trim the list.
  - N26's two-issue cycle also has no Epic: should it raise DQ5 as well as DQ4? Say which.

## Check 1: are the Jira shapes faithful?

| Endpoint | Verdict |
|---|---|
| `POST /search/jql` | `{issues, nextPageToken, isLast}`; issues `{expand,id,self,key,fields}`. Faithful. `isLast` is part of the documented enhanced-search response. |
| `POST /changelog/bulkfetch` | `{issueChangeLogs:[{issueId, changeHistories}], nextPageToken}`; issue 20003 is split across both pages, and the last page has no token. Items carry `field/fieldtype/fieldId/from/fromString/to/toString` (`jira` for status, `custom` for custom fields). Faithful. |
| `GET /field` | `id/key/name/custom/orderable/navigable/searchable/clauseNames/schema` with the right `schema.custom` keys (textfield, textarea, select, userpicker, datepicker, datetime, float, multicheckboxes, gh-sprint). The exception is F13. |
| `GET /status` | Status category ids and keys are right (2 new/blue-gray, 4 indeterminate/yellow, 3 done/green). Status names are unique site-wide, as in Jira. |
| `GET /user/bulk` | PageBean `{maxResults,startAt,total,isLast,values}`. App accounts have no email; the deleted account is absent. |
| Agile `board/{id}/sprint` | `{maxResults,startAt,isLast,values}`; sprint states and dates right. The Sprint field on issues is an array of `{id,name,state,boardId,goal,startDate,endDate}`. |
| Field values | Select fields are `{self,value,id}` or null; user objects carry `accountType`; checkboxes are arrays of options; paragraph fields are ADF; dates are `YYYY-MM-DD`; date-times use Jira's `+0000` format (Node parses it: `+0100` becomes `09:00Z`, checked). |

Two things packet 2.3 could misread on a real site:

- A paragraph field (Return Reason, Rejection Reason) is **ADF on the issue but a plain string in the changelog's `toString`**. The fixtures do this correctly, so the normaliser needs both readers.
- Pagination should end when `nextPageToken` is absent, not on `isLast` (see Q-isLast below).

## Check 2: does each case have its fixture?

I opened the JSON for N01–N14 (all), N20–N28, N30–N39, N40, N42, N50–N60, N61–N66 and N67–N73, and checked each against the issue the README names. Every case is covered as written except:

- **N53**: wrong target stage (F1).
- **N50**: covered only on a slice of DEMO-3's histories (F3).
- **N09**: covered, but with extra faults on the same issue (F4).

N41, N57 and N82 have no payload, correctly ("generated" or run mode). N80 and N81 use the whole set.

Checks that came out right:

- N21: DEMO-3 (jira id 20003) wins over DEMO-5 (20005), but only after trimming `" TD-1001 "`.
- N42: the two copies of DEMO-36 differ in `summary` as well as `updated`, so the test can tell which copy won.
- N55: Parked (10035) is in `statuses.json` and in no workflow.
- N58: 70014 is listed before 70013, at the same timestamp.
- N59: the current value is `light`, set by Eli.
- N60: the current Tech Lead is Fay (…e06).
- N61–N63 and N37: their histories and Accepted By values fit.
- N64: Pending, Returned (with reason), Pending, Approved.
- N65: DEMO-64 (PM, Design, 10 Feb) is decided before DEMO-60 (Tech Lead, Design, 15 Feb). The Ideation reviews (61, 62, 63) run in `REVIEW_ORDER`, so they raise no extra DQ7.
- N66–N73: all check out.

## Check 3: do the names match `lib/jira/template.ts`?

A script imports `template.ts` and checks both field files, the statuses and every issue and history:

- Every `CUSTOM_FIELDS` and `SYSTEM_FIELDS` name is present in `fields.json`. Site B lacks only `Story point estimate`, as intended.
- Every `WORKFLOWS` status is in `statuses.json`, with a category that matches the template. The only extra is `Parked`.
- Every issue's type is in `ISSUE_TYPES`, with matching `hierarchyLevel` and `subtask`.
- Every issue's status belongs to its type's workflow, and every status id/name pair matches `statuses.json`.
- Every link type's name, inward and outward text matches `LINK_TYPES`.
- Every `customfield_*` on an issue, and every changelog `fieldId`, resolves to the same name in `fields.json`.

**No mismatches.**

## Check 4: the row checkers

Every rule in packet section 5 is enforced:

- required columns, enums (exact case), lengths (255), email (one `@`, dot in the domain, lower-cased and trimmed);
- real calendar dates (2026-02-30 fails, 2028-02-29 passes);
- `Z`-only timestamps;
- `target_ref` by type (initiative is a Jira key, deliverable is `TD-\d+`, investment_request and node take any text);
- `approved_on` required or empty according to `APPROVED_STATUSES`, with no double report when the date itself is bad;
- the route rule (standalone if and only if activity risk is low);
- commentary for red and amber (whitespace-only counts as empty);
- `planned_end` on or after `planned_start`;
- sha256 as 64 lower-case hex; `row_count` as a non-negative integer.

Every failing column is reported. `guarded()` catches a throw: I checked a null row and a Proxy whose getter throws, and neither throws. All value lists are exported constants.

The tests break one rule at a time, and each checker has a three-error test. 117 tests pass. The weak spots are F8 to F12.

## Check 5: the sample extracts

I recomputed every sha256 and data-row count with node `crypto` over the bytes on disk:

- All 22 manifest rows match, except the deliberate mismatch in `pts-bad-manifest/investment_request_links.csv` (first hex digit changed; the true hash is `f36f…`).
- Every `extract_id` equals its folder name, and no data file is missing from its manifest.
- All files are LF only, with no BOM and a final newline.

Each bad extract fails for its stated reason only:

- **`pts-bad-manifest`**: one hash wrong; everything else valid.
- **`pts-bad-structure`**: `owner_email` header missing, plus a stray quote in `reported_status.csv`; its manifest is otherwise correct.
- **`pts-bad-rows`**: exactly five failing rows, each of a different kind: bad email, route rule, `approved_on` rule, commentary rule, bad date. TD-2001 is claimed by IR-2001 and IR-2007, and IR-9999 is unknown. The links file passes the row checks.
- **`pts-older`**: valid, with `as_of` 2026-11-25 (before 2026-11-26).

For the 10% arithmetic, see F7.

**The `.gitattributes` fix works.** `git check-attr` reports `text: unset` for the fixture CSVs, with `core.autocrlf=true` in this checkout, so Git will not convert line endings and the hashes hold on Windows and on Linux. The JSON fixtures are not hashed, so they need no rule.

## Check 6: public-repo hygiene

Clean:

- Every email is `@example.com` and every host is `sandbox.example.com`.
- Account ids are visibly made up (`5b10ac8d82e05b22cc7d4e0N`, `…ea1–3`, `…ef1`).
- The names are invented (Ada Example, Ben Sample, …).
- The CSV names (j.smith, a.patel, r.jones, m.khan) follow the spec's own examples.
- The only product names are public Atlassian ones ("Automation for Jira").
- No internal tool names.
- Nothing in `app/`, `components/`, `lib/store`, `lib/engine` or `lib/agents` imports `lib/sync`.

## Deviations

| # | Judgement |
|---|---|
| 1 Five Tech Deliverables | Accept. Needed to keep N02 and N03 on separate issues. |
| 2 N50 contradiction | Accept. The builder was right, and the orchestrator has since corrected the case. The fixture still needs F1, F2 and F3. |
| 3 PDLC cases share DEMO-3 | Accept only with F3: name the exact slices, or add a clean Tech Deliverable for N50. |
| 4 `isLast` on search pages | Accept. It is a real field; see Q-isLast. |
| 5 Wrapped files (`pages`, `request`/`response`) | Accept. Each wrapper holds real responses, and the wrapping is documented. |
| 6 `directory.json` keys | Accept the shape, but rename the keys; see Q-directory. |
| 7 `rule` for every cross-column error | Accept. One code per kind is simpler for the importer. |
| 8 Strict timestamps | Accept for now, but put fractional seconds on the PTS-owner list (F8). |
| 9 Whitespace handling | Accept. |
| 10 Ten requests in the 1730 extract | Accept. The arithmetic is right; see F7 on the boundary. |
| 11 `theme` column and `portfolio_nodes.csv` in 0900 | Accept. Both optional paths get exercised. |
| 12 Tests read the fixtures | Accept. A good addition: it is what proves the hashes and the bad-row counts. |
| 13 `guarded()` | Accept. |

## Answers to the open questions

1. **Line endings.** Resolved by the root `.gitattributes` (`prototypes/delivery-intelligence/lib/sync/portfolio/fixtures/** -text`), confirmed with `git check-attr`. `-text` turns off line-ending conversion only; diffs still work.
2. **`theme`.** Keep it as an optional column and add it to the spec's "To confirm with the PTS owner" list.
3. **Route and status placeholders.** Keep them. Add the type-level exhaustiveness check from F10, so that a change to `lib/types.ts` cannot leave the constants silently out of step.
4. **N50 text.** Done by the orchestrator. The fixture still needs F1 (N53), F2 (README) and F3 (a clean N50).
5. **Mass-delete baseline.** Yes: the 2.4 test loads `pts-20261126-1730` first. It pauses with or without 0900 in between. Packet 2.4 should also load `pts-bad-rows` into an empty store (F6) and use a strict `>` for the threshold (F7).
6. **Blocked and Delivered dependencies.** Changing the status in memory is fine. DEMO-100 already covers the date-based path: with a run date after 2026-12-01 it is `late`, before that `at-risk` (Committed 12-15 is after Need By 12-01). The test should pin the run date.

**Q-isLast** (deviation 4). `isLast` is part of the documented response of `/rest/api/3/search/jql`, and the fixtures are consistent (page 1: `false` plus a token; page 2: `true`, no token). Packet 2.2 should **keep paging while `nextPageToken` is present** and treat its absence as the end, because the docs define the token as null on the last page. It should use `isLast` only as a cross-check: log a warning if the two disagree, and never stop early on `isLast` while a token is present.

**Q-directory** (deviation 6). Packet 2.3 should take the shape, with these key changes:

- Use **camelCase throughout**: `people[].accountId` and `agentIdentities[].accountId`, instead of `account_id`. The file currently mixes snake case (`account_id`) with camel case (`hubId`, `podId`, `defaultHubId`, `accountableOwnerId`). Camel case matches `lib/types.ts` and the Drizzle row objects (`person.accountId`), so the real directory can be built straight from a `select()`.
- Rename `pods[].option` to `pods[].jiraOption`, so it is clear that it holds the Jira option value.
- Keep `defaultHubId`, `hubs`, and `agentIdentities[].handle` (matched against Agent ID).
- Before 2.3 ends, settle where `agentIdentities[].accountId` and `pods[].jiraOption` come from in the real database (F5).

## What I ran

- Read the packet, the cases, the build report, the PTS section of the spec, `lib/jira/template.ts`, `lib/config/pdlc.ts` (stages and review order), `lib/types.ts`, `lib/db/schema/core.ts` (person, pod and agent identity), and every file under `lib/sync/**`.
- A `tsx` script (in the session scratchpad, not in the repo) that imports `template.ts` and checks fields, statuses, categories, issue types, hierarchy levels, workflow membership, link types, custom field ids and changelog field ids across all fixtures. No mismatches beyond the intended ones.
- Node one-liners that dump every issue with resolved field names, every changelog history, the two copies of DEMO-36, the link ids on both ends, and the length of DEMO-55.
- Node `crypto` over every extract: sha256, data-row count, CR count, last byte, and whether every data file is in its manifest.
- A `tsx` probe of the checkers' edge cases: null row, throwing getter, non-string cell, year 0001, leap day, fractional seconds, lower-case `z`, 255 emoji, bad `approved_on` with each status, whitespace commentary, emails, `row_count` `007`.
- `npx vitest run lib/sync`: 1 file, 117 tests passed.
- `git check-attr -a` on a fixture CSV: `text: unset`. `git config core.autocrlf`: `true`.
- A grep for imports of `lib/sync` from the forbidden folders: none found.
- Greps for emails, hosts, display names, account ids and tool names: all clean.
