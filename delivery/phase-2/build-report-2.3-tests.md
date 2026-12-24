# Build report 2.3 tests (task 09.7): the normaliser case tests

Written against `normaliser-cases.md` as amended on 19 December 2026 after the database review (N37 corrected, C6 changed, C15 to C22 added). No normaliser code, stub, contract, case file or fixture was changed.

## Files

| File | Holds |
|---|---|
| `lib/sync/jira/normalise.test.ts` | N01 to N42 (sections A to D) |
| `lib/sync/jira/normalise.pdlc.test.ts` | N50 to N60 (section E) |
| `lib/sync/jira/normalise.records.test.ts` | N61 to N73 (section F; N70 has six tests: the base row and five statuses) |
| `lib/sync/jira/normalise.volume.test.ts` | N80 to N82, and general tests G1 to G9 over the whole book |
| `lib/sync/jira/normalise.conventions.test.ts` | C1 to C22 (C16 has three tests, C20 two) |
| `lib/sync/jira/normalise/status-map.test.ts` | 5 tests of `buildStatusMap` |
| `lib/sync/jira/normalise/test-input.ts` | Builders: the book as a `NormaliserInput`, `inputFor` (cut-down), `edit` (changed copy), history and ADF builders |
| `lib/sync/jira/normalise/test-assert.ts` | `expectRow`, `rowWhere`, `errorTriples`, `findingPairs`, `expectSentence` and so on |

The case tests are split by section of the case file, as allowed, because one file would pass 1,000 lines.

## Counts and stub run

- 107 tests in the six new files: 36 + 11 + 18 + 12 + 25 + 5.
- 85 distinct ids (63 cases N01 to N82 with the gaps, 22 conventions C1 to C22): each has at least one test whose name starts with its id. The other tests: G1 to G9 (9), the extra N70 and C16/C20 tests, and 5 status-map tests.
- Against the stub: **107 of 107 fail**, every one with an assertion error (checked by reading the first line of each failure message; none is a TypeError or setup error). The failures that need an empty-output guard (N26, N41, N80 to N82, "no error" cases) assert the expected rows first.
- Full `npm test` (no `DATABASE_URL`): 6 files failed (the six new ones), 107 tests failed, 835 passed, 33 skipped. No other test failed.

## Table of what is asserted where it is not obvious

| Id | Asserted |
|---|---|
| N02, N03 | One error each. N02 also `value 'td-1004'` and `counts['skipped.deliverable'] = 1`. The `work_item.deliverable_id` of N02 is not asserted (doubt 5) |
| N07 | Two runs, field map A (3) and field map B (5) on DEMO-20, which carries both values |
| N09 | `assignee_id = agent-code-assist-01` (inferred, doubt 4), reviewer `person-ben`, exactly one error |
| N12 | Summary is the fixture minus its one trailing space (299 units), plus a copy with leading and trailing whitespace |
| N14 | Regex: two paragraphs separated by a blank line, then `- ` lines; no markup characters |
| N21 | One deliverable, `duplicate-ref` on DEMO-5, one `DQ1` whose keys include DEMO-3 and DEMO-5 and no other finding |
| N23 | Evidence copy with no parent linked only to the sub-task: its deliverable must come through story, Epic |
| N26 | 1 second test timeout (doubt 2) |
| N33, N34 | `field` accepted as `assigneeType` or `assignee` (N33); `agentId` or `assignee` (N34), because the case names none |
| N37 | Criterion `open`, `accepted_by_id` and `accepted_at` null, one `agent-cannot-accept` error on `acceptedBy` |
| N40 | Re-keys an Epic (20010 to XYZ-1) and a story (20020 to XYZ-3); children, milestone and evidence keep the stale key inside the reference |
| N50 | DEMO-8: run, two moves, five stage states with their entered and exited times |
| N53 | DEMO-4 cut to history 70101 only, status patched to Risk; DQ2 message names both stages by id or name |
| N55 | DEMO-8 copy with Ideation to Design, then Design to Parked; issue status Parked |
| N56 | DEMO-8 copy with histories through Launch then Closed; no move for Closed; `updated_at` the close time; Launch stays in-progress |
| N57 | 1,200 generated histories alternating forward and back |
| N58 | Both input orders of 70013 and 70014 |
| N63 | DEMO-45 gets the author and no error; DEMO-46 is open with the one error |
| N70 | Six tests: base row (`at-risk`), `Blocked`, `Delivered`, late (run date past Need By, with and without a late Committed), `on-track` |
| N82 | Fastest of three runs under 2,000 ms, with row counts checked on every run |
| G7, G8 | The output against the NOT NULL columns, checks, unique keys and foreign keys of `core.ts` |

`inputFor` clears Governance Mode Advice on every issue unless told not to, because of C16 (below): without that, every test that includes DEMO-3 would carry the C16 error. C16's own tests keep the advice.

## Hand-checked cases (fixture value to expected value)

1. **N01.** DEMO-3 Deliverable ID `" TD-1001 "`, jira id 20003, summary "Ledger export service" gives deliverable `{id 'jira-20003', jiraId 20003, ref 'TD-1001', title 'Ledger export service'}`.
2. **N08.** DEMO-23 Story point estimate 0, DEMO-22 2.5, DEMO-24 -1 (field `customfield_10201` through the field map `points`) give `0`, `2.5`, `null`, plus one `out-of-range|DEMO-24|points` with value `'-1'`.
3. **N11.** DEMO-82 Observed At `2026-11-03T10:00:00.000+0100` gives `2026-11-03T09:00:00.000Z`.
4. **N23.** DEMO-21 parent DEMO-20 (id 20020), whose parent is DEMO-10 (an Epic carrying TD-1001): DEMO-21 `{parentKey DEMO-20, epicKey DEMO-10}`, DEMO-20 `{parentKey DEMO-10, epicKey DEMO-10}`. The evidence copy linked to DEMO-21 gets `deliverableId jira-20003` through DEMO-10's Deliverable ID TD-1001.
5. **N26.** DEMO-53 parent 20054 and DEMO-54 parent 20053 give both `epicKey null`, one `DQ4` with keys `[DEMO-53, DEMO-54]`, no DQ5.
6. **N36 and N38.** DEMO-36 has no assignee: human, null. DEMO-38 assignee `...ef1` is in `users.request` and not in `users.response`: person `{id 'acct-5b10ac8d82e05b22cc7d4ef1', name 'Former user', hubId 'hub-london'}`.
7. **N50.** DEMO-8 created 2026-02-04T09:00Z, histories 70201 (02-11) and 70202 (02-25) by Ada (`...e01` is `person-ada`): Ideation entered 02-04 exited 02-11, Design 02-11 to 02-25, Risk in-progress from 02-25 with `exited_at` null; moves `jira-move-70201`, `jira-move-70202`, positions 0 and 1.
8. **N58.** 70013 (Build to Launch) and 70014 (Launch to Build, reason "Launch checklist incomplete; back to build.") at one timestamp, file order 70014 first: ordered by id the run starts in Build, moves forward then back, ends in Build, Launch `returned`.
9. **N59 and N60.** Governance 70008 (Ada, 3 Mar) then 70009 (Eli `...e05`, 5 Mar) gives `light`, `person-eli`, `2026-03-05`. Tech Lead 70004 (Ben, 1 Feb) then 70006 (Fay `...e06`, 9 Feb) gives `person-fay`, `2026-02-09`. The other seats take DEMO-3 created, `2026-01-05`.
10. **N64.** DEMO-60 histories 71001 (Fay, returned, reason "Solution design does not cover failure handling."), 71002 (automation, back to Pending, no decision), 71003 (Fay, approved): decisions `jira-decision-71001` (position 0) and `jira-decision-71003` (position 1); review `approved`, reviewer `person-fay` (the Tech Lead seat).
11. **N70.** DEMO-3 provides, DEMO-4 needs DEMO-100; epics DEMO-10 (Pod Alpha, hub-london) and DEMO-12 (Pod Beta, hub-pune): from `jira-20003`, to `jira-20004`, hubs london and pune. Need By 12-01, Committed 12-15, run date 2026-11-20: Committed after Need By gives `at-risk`; run date 2026-12-05 gives `late`.
12. **N73.** DEMO-42 has no Weight, assignee Ada: `{weight 0, acceptanceOwnerId 'person-ada', reportedStatus 'on-track'}` and `missing-required|DEMO-42|weight`.
13. **C4.** Epics DEMO-9 Alpha, DEMO-10 Beta, DEMO-11 Beta on TD-1001: by number DEMO-9 is first, so pod `pod-alpha`, hubs london then pune; as text DEMO-10 would be first and give `pod-beta`.

## Conflicts, gaps and doubts (with a recommendation for each)

1. **Resolved by the amended case file: N37 against database check 1.** The earlier wording (accepted with `accepted_by_id` null) could not satisfy the check. The test follows the amended N37 (open). No action.
2. **N26 and C-level timeout cannot catch an infinite loop.** A vitest timeout fires only after the synchronous call returns, so a looping normaliser hangs the run instead of failing in 1 second. Recommendation: accept it (the test still proves termination by completing), or run the normaliser in a worker with a deadline if the orchestrator wants a real guard.
3. **C16 applies to DEMO-3 and to the whole book.** DEMO-3 has Governance Mode Advice `standard` and no history naming who gave it, so the whole-book run (N80, N81, G tests, C13) always contains `missing-required|DEMO-3|governanceModeAdvice`. Tests that include DEMO-3 elsewhere clear the advice (see above). Recommendation: keep as is; if a clean DEMO-3 is wanted, add an advice history to the fixture.
4. **N09 assignee.** "Treated as absent" implies the registered app account then decides, as in N31. The test asserts `assigneeType agent`, `assigneeId agent-code-assist-01`. Recommendation: say so in the case.
5. **N02: `work_item.deliverable_id` for an invalid ID.** C2 says "as typed", N09 says an invalid value is "treated as absent". Not asserted. Recommendation: state `'td-1004'` (as typed) in N02.
6. **Error `field` for several codes is not named:** `assignee-type-conflict` (N33), `unknown-agent` (N34), `unresolved-deliverable` (N68, C7). Tests accept `assigneeType` or `assignee`, `agentId` or `assignee`, and any non-empty field. Recommendation: name them in the case file (`assigneeType`, `agentId`, `deliverableId`).
7. **N55 and DEMO-3 history 70012 (Parked to Build).** The case drops a move *to* a status in no workflow; it does not say what a move *from* one is. The fixture's pair 70011/70012 would give Risk to Build (neighbours) or nothing. The N55 test uses its own history (Design to Parked, nothing after). Recommendation: add "a move from an unmapped status is taken from the last mapped stage" or "dropped", and a test.
8. **Person row details.** The convention lists no `initials` (NOT NULL), `account_id` (needed to match next run) or `email`. N38 asserts `accountId` is set and `initials` is a non-empty string; email is not asserted. Recommendation: add `initials` rule (for example the first letters of the name, `FU` for Former user), `account_id = accountId`, `email = null`.
9. **Convention text "An agent account is the exception (N24)".** N24 is the out-of-scope Epic; probably N34 or N09 was meant. Whether an unregistered `app` assignee (DEMO-33, DEMO-34) gets a person row is not stated, so not asserted. Recommendation: fix the reference and say whether unregistered app accounts get a person row.
10. **N09 text says "see N23" (should be N34); N12 summary cannot come from a real Jira (255 limit); N20/N21 need DEMO-5 dropped; N40 `epic_key` needs a re-keyed Epic.** From review-2.1. The tests already work around them (N40 re-keys an Epic as well as a story).
11. **N60 and DEMO-3 histories: `pdlc` stage when the status is Closed with no history (C22) and when the issue status disagrees with the changelog (review F3).** Tests set the issue status to where the history ends, so the source of `current_stage` is not pinned except N55 (changelog wins when the issue sits on an unmapped status) and C22. Recommendation: say in the case that the changelog decides when it has mapped moves.
12. **N14 list spacing.** A blank line between the second paragraph and the list is allowed but not required (`\n+`). Recommendation: pin one.
13. **N63: no error for DEMO-45** (author is a person). The case pairs the error with the "otherwise" branch only; the test asserts none. Recommendation: confirm.
14. **DQ1 keys (N21).** The test requires the two Tech Deliverable keys and allows others (the Epics). Recommendation: state whether Epic keys are included.
15. **Sorting.** Errors sort "by issue key" (G5 uses natural order, as C13) and sprints "by id" (a text sort would put `jira-sprint-10` before `jira-sprint-2`; tests use ids up to 7). Recommendation: say natural order and numeric id.
16. **Dependency status when a RAID or dependency status has no mapping.** `raid_item.status` and `dependency.status` are NOT NULL; C14 only covers other workflows, and C6 may apply. Only the DQ3 finding is asserted (C14). Recommendation: say whether the row is written.
17. **C4 and C6 `dueDate` field name.** Milestone with no date asserts `field 'dueDate'` (the logical key from `lib/config/jira.ts`), N10 likewise. Recommendation: confirm.
18. **N70 `delivered_on`** is not asserted (not in the case). **Status map `Closed`:** the PDLC and risk entries both map to `closed`, so "different meaning" is shown by two separate entries (keyed by workflow), not by different strings. Recommendation: accept, or give them different `mapsTo` values.
19. **Nullable columns not yet in the schema (coordinator note).** C15 asserts `severity null` and `need_by null` through `expectRow` (untyped), so typecheck accepts it. G7's required-column list leaves `severity` and `needBy` out.
20. **Fixture notes.** `fields-site-b.json` reuses site A's ids except Story Points (F14), so N07 proves the choice of field, not per-site ids. DEMO-4's own history (N53's fixture) goes Ideation to Risk to Build to Launch to Closed; the test uses history 70101 alone.

## Check results

- `npm run typecheck`: passed (typegen, then `tsc --noEmit`, no output).
- `npm run lint`: passed (`eslint .`, no output).
- `npm test` without `DATABASE_URL`: 107 failed (all in the six new files, all assertion errors), 835 passed, 33 skipped (database tests), 6 test files failed, 50 passed, 3 skipped. No unrelated failure.
- The new tests were not run against a real normaliser; soundness rests on the hand-checked cases above.
