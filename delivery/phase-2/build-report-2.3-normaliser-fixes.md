# Normaliser fixes after the review

Built on 20 December 2026 by an Opus agent on branch `fix/normaliser`. It covers [the review](review-2.3-normaliser.md): M1 to M9, the S rows, the Tests section and the Screens section. Independent review is pending. No real Jira data was used.

The new must-fix tests ran against the old code first: 39 of 48 failed, with at least one failure for each of M1 to M9.

Test files are in `lib/sync/jira/` unless shown: **must** is `normalise.must-fix.test.ts`, **should** is `normalise.should-fix.test.ts`, **lines** is `normalise.lines.test.ts`. A test name starts with the number of its finding.

## Must fix

| # | What changed | Test |
|---|---|---|
| M1 | An unusable weight is null and reported. Weighted acceptance says "n outcomes have no weight", also in every roll-up. A typed 0 stays 0 | must M1; `lib/engine/empty-values.test.ts` |
| M2 | An outcome with no status, or an unknown one, is kept with its criteria, status null, and reported. It is never accepted | must M2; `empty-values.test.ts` |
| M3 | A review is approved or returned only when the change to its present status was made by a named person. Otherwise it is pending and reported | must M3; C17 |
| M4 | A delivery date only on a delivered dependency. A resolution date on any other is reported | must M4 |
| M5 | No default hub. Deliverables get no hub row; dependency hubs and a person's hub are null. The Global screen lists such deliverables, dependencies and people, and counts them under no hub | must M5; C4; `components/sparse-routes.test.tsx` |
| M6 | A deliverable claims its id before its stage is worked out, also when it could not be read. Every duplicate is reported | must M6 |
| M7 | The parent decides where evidence belongs. A link into another deliverable is dropped and reported. A parent that was not written means no evidence row (C7) | must M7 |
| M8 | Each issue is guarded: its rows are taken back and it is reported as `unreadable`. Text is cut by whole characters. Characters Postgres refuses become U+FFFD. An unknown status category is to-do and reported | must M8; `run.test.ts` |
| M9 | Type names match in any case, and "Subtask" is accepted. An unknown type is finding DQ8, once for each type and project, with the number of issues, and it is counted | must M9 |

## Should fix

| # | What changed | Test |
|---|---|---|
| S10 | Rich text keeps rows, cells, list items and inner blocks apart, and prints mentions, dates, links, emoji and status labels | should S10 |
| S11 | Undated evidence and milestones, and RAID items with no kind, are kept and reported. Undated evidence is never current or passing; a failing one still fails. A missed milestone still counts as missed | should S11; `empty-values.test.ts` |
| S12 | Old outcome keys come from the Jira history in every run. A dead reference is reported | N40; `run.test.ts` (three runs in the database) |
| S13 | A new review issue, or a return to Pending, clears the earlier decision | should S13 |
| S14 | One DQ4 for a loop through an Epic, naming every issue in it | should S14 |
| S15 | Finding DQ9 when the history ends at another stage than the issue. A stage entered from an unmapped status starts on that change; with no such change its start is null | should S15 |
| S16 | Unused, outside and self links are reported. A dependency on itself is dropped. A milestone whose links are all outside says so | should S16; lines |
| S17 | `recordCount` counts the Jira issues that gave at least one row | G10; `run.test.ts` |
| S20 | Error values hold an account id, never a name or email | should S20 |
| S22 | A review with no role or stage is `missing-required` | should S22 |
| S25 | Reported too: a bot in a seat or as Human Reviewer, a sprint on no board read (DQ10), a deliverable under a Theme or outside the scope, an Agent ID with no Assignee Type, an empty summary | should S25 |

Findings 19 and 21 are left as they are, as the review decided.

## Tests and screens

- N33, N40, N65, N70, C14, C16 and C20 are stronger, as are N73, C4, C6, C18, G7 and G9. Each line in the review's Tests section has a test, in **lines** or in the N, C, M and S files.
- Migration `0003_jira_missing_values.sql` drops NOT NULL on seven columns: outcome weight and status, both dependency hubs, a person's hub, evidence time and milestone date. It changes nothing else.
- Every screen, slide, agent text and export that uses these values shows the gap in words. Sparse-book tests open each route, deliverable tab, slide kind and agent.
- Corrected: cases N14, N21, N70, N73, C1, C4, C6, C9, C14, C17 and C20, the people and error conventions and DQ4. Added: C23 to C32 and DQ8 to DQ10. The packet's default-hub sentence and [missing values](../wp11/missing-values.md) are updated.

## Checks

| Check | Result |
|---|---|
| Full tests with the database (`rev_wp11`, 3 workers) | 93 files, 1801 tests, all passed. Before the work: 89 files, 1626 tests |
| `npm run typecheck`, `npm run lint`, `npm run build` | Passed |
| `npm run db:generate` | No schema changes |
| Sample book before and after | Data, engine output, agent output, slides and rendered screens are byte for byte the same. No snapshot, count or sample expectation changed |
| Deliberate breaks | 179, one at a time: 127 in the normaliser, 52 in the engine, agents, slides and screens. All are caught now |

- **Load:** two earlier full runs on the busy computer failed only on time limits. With the default workers 8 tests failed; with 6 workers, 3. Seven and two of them hit the 5 second limit, and in both runs one was the 50 ms engine speed test. That test took 62.6 and 65.4 ms. An old-against-new comparison of the engine on the sample book showed no slowdown (median 9 to 11 ms for both).
- **What the breaks found:** the first pass missed 17. Fifteen were test gaps, now closed. Two were redundant checks in the code, now removed. One pattern and one break were faulty in my list, and were corrected and run again.
- **Two faults found on the way:** the portfolio readiness checklist did not count undated evidence as an exception, and the deliverable's header did not mention it. Both are fixed and tested.

## Decisions and limits

- The sandbox book's expected file has one change, from M5: `deliverableHub` is 3 rows, now 2. The third was the invented London row.
- A bot's decision on a review counts for nothing, and it also replaces the person's decision before it.
- M6 holds when the first deliverable could not be read because of a bad date.
- Added beyond the review: an unreadable value in a list or date field, a year outside 1 to 9999, two issues with one key, and a repeated history entry are all handled and reported.
- `defaultDirectory` still writes one hub, so the hub register is not empty. Nobody is put in it. A person row stored by an earlier sync keeps the hub it had; no real data has been read, so there are none.
- Evidence whose kind, result, source or reference is missing or unknown is still left out and reported (C6). So evidence with a renamed "Fail" option is an error, not a failing record. The review did not ask for a change. It deserves a decision before real data is read.
- A run still stops when Jira sends an issue with no project, updated time or type (`newest` in `raw.ts`). That is the earlier safety choice, before the normaliser.
- The migration number 0003 is also used on another branch. The orchestrator renumbers it at the merge.

## Second round: the findings of the second review

Built on the branch after it was merged with `fix/sync-2`. The rule throughout: where automation and a person disagree, a person's refusal stands until a person changes it.

| Finding | What changed |
|---|---|
| A past stage looked approved although a review was open or returned | `StageView.passed` in `lib/agents/workflow.ts`. The stage rail and the lifecycle slide show the tick, the count and the approver only when every review is approved now. Otherwise they say "Moved on without approval" or "Moved on although returned" |
| A bot could clear a refusal | `reviewHistory` keeps the review `returned` and reports it (C27) |
| Two Review issues for one stage and role | A later return by a person on the older issue wins, with `DQ11` (C20) |
| A new round with no role or stage left the old approvals standing | The approvals it may replace are `pending`, with `DQ11` (C20). With no stage, the deliverable's present stage is used |
| One odd record stopped the run | Odd history entries are left out and reported. Odd accounts, sprints and links are stored with what is usable |
| An outcome stayed accepted after a later failing business acceptance | `acceptance.ts` adds the reason `business-acceptance-failed`. A failure with no date also counts |
| An undated pass was green in the reference panel and on the evidence slide | Both show it as unknown |
| Four breaks no test noticed | Tests added |

**Known limits.** An odd history entry cannot be stored, so only a run that reads the issue again reports it. An account with no id still stops the run: the client refuses that answer on purpose. An account with no type counts as an app until Jira says otherwise, so its decisions do not count and are reported.

## Third round: the should-fix items of the second review

The review is [review-2.3-normaliser-2.md](review-2.3-normaliser-2.md). It found no must fix.

| Finding | What changed |
|---|---|
| Three Review issues for one slot | The review is `returned` only when the last thing a person did, on any of the slot's issues, was to return one. A later approval on the middle issue wins. At the same moment, the newer issue wins |
| A whole Review issue that cannot be read | A Review issue dropped for a bad date is a possible new round too. The approvals it may replace are `pending`, with `DQ11`. With no date it cannot be ordered, so it is applied after every readable issue |
| R11 text | When a later or undated failing business acceptance is the only blocker, R11 says "with a failing acceptance record: its latest business acceptance record is a failure." |
| Outcome criteria slide | Business acceptance is red, with "A failing record stands against it" |
| A sprint with no state | It is left out before it is stored or read, so its issues are reported as in a sprint not read (`DQ10`) instead of the run failing |

The two breaks the review saw go unnoticed: `>` for `>=` is now caught by a test for a return made at the moment the newer issue opened. The approver filter in `deliverable-more.ts` was redundant, because a stage whose reviews are not all approved names no approver, so it is removed. One condition of the new code (`last !== newest`) was also redundant and is removed.

Breaks: 8, one at a time. 7 caught. The one left alive was the redundant condition, now removed.
