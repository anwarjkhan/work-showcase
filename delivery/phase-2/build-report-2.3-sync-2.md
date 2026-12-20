# Second round of sync, writer and importer fixes

Branch `fix/sync-2`, from `488d0cc`. This answers the second review of the Jira sync, the database writer and the portfolio importer. The first review is in [review-2.3-sync.md](review-2.3-sync.md).

## 1. The retirement guard as a whole

The guard answers one question: which records that the app shows now would be gone after this run, although their issue is still in Jira? Everything else (a deleted issue, a project that shrank) belongs to the reconcile check.

**What counts as a record.** One Jira issue that the app shows through one table. Rows the normaliser makes up, such as a `not-requested` review or a `missing` work product, are not records. So a row count says nothing.

**Its identity.** Always the Jira issue id, plus the key when a person confirms.

- Nine tables carry the issue id in `jira_id`.
- A work product carries the issue's key. It is matched to the id through `raw.jira_issue`, read before the run writes any issue.
- A review carries no issue at all. Two sources give it back, also read before the run writes: the decision ids, which hold the id of the changelog entry that belongs to the issue, and the deliverable, stage and role that the stored issue names. The second covers a review that nobody has decided yet. Several issues can stand behind one review, and each counts.

**What is compared.** The issues behind the stored rows, with the issues behind the rows the normaliser just made. Only rows this run will replace count: the nine tables by the project of the issue, reviews and work products by the project of their deliverable. Two groups leave the comparison on both sides, so they are neither a loss nor part of the base:

- issues deleted in Jira, in this run or before;
- records that cannot exist without a deliverable or outcome that was deleted.

**The limit.** Per table: more than five records, and more than `maxDeletionShare` (10%) of the live records that are left after the deletions above. One table over the limit pauses the run.

**What is reported.**

| Case | Finding |
|---|---|
| One table is over the limit | The run pauses. One `retirements` finding for **every** table that loses something, with the table, the keys and the ids. A confirmation accepts exactly those |
| All tables are within the limit | The run goes on. One `records-retired` finding for each table that loses something, with the table and the keys. Deliverables keep their own finding, `deliverable-retired`, one each, because it also names the Deliverable ID |
| A confirmed run | The `retirements` findings again, as the record of what went |

### Every table written from Jira

| Table | Guarded | Why |
|---|---|---|
| `deliverable`, `pm_node`, `work_item`, `outcome`, `acceptance_criterion`, `evidence`, `milestone`, `raid_item`, `dependency` | Yes | One row for each issue, by `jira_id` |
| `pdlc_review`, `pdlc_review_decision` | Yes, together | One record for each PDLC Review issue. Decisions go with their review issue |
| `pdlc_work_product` | Yes | One record for each Work Product issue that fills a slot |
| `pdlc_run`, `pdlc_stage_state` | No | Made from the deliverable, one to one. They go only when it goes, and it is guarded |
| `pdlc_move` | No | Made from the deliverable's history. A run already fails when history that we hold is missing |
| `pdlc_stage_evidence`, `milestone_outcome`, `milestone_work_item` | No | Links between guarded records. They go when a record goes, or when someone edits a link or field |
| `deliverable_epic`, `deliverable_hub`, `deliverable_core_seat` | No | Values of fields on guarded issues, such as Deliverable ID, Pod and the Core Four. Clearing a field is an ordinary edit. A missing field stops the run before this point |
| `person`, `sprint` | No | Never removed. The link from a work item to its sprint can be lost, and N3 deals with that |
| `raw.*`, `sync.*` | No | `raw` holds what Jira sent. Its deletions are the reconcile check |

**What the guard cannot see.** A review that nobody has decided has no trace of its issue in the database. If raw already held a renamed type before the run (only possible after a run of the version before this one), a pending review is not counted. A decided one is. The normaliser gives no list of the issues it used. `pdlc-issues.ts` therefore works out the place of a review (deliverable, stage, role) itself.

## 2. Findings

| # | What changed | Where |
|---|---|---|
| N1 | Reviews and work products are in the guard and in the list to confirm, by issue id. A work product also follows its issue when the issue gets a new key | `lib/db/upsert.ts`, new `lib/sync/jira/pdlc-issues.ts`, `run.ts` |
| N2 | Below the limit, one `records-retired` finding for each table, with the keys. `deliverable-retired` now names its table too. `sync:jira` prints both | `run.ts` `checkRetirements`, `scripts/jira-sync.mjs` |
| N3 | When any board comes back empty, every stored sprint that no other board returned is kept. The finding names them. Raw does not say which board listed a sprint, so the origin board is not used | `run.ts` `readSprints`, `raw.ts` |
| N4 | After each run, people with source `jira` get `name` and `initials` from `raw.jira_user`. Not when that name is empty, "Former user" or an email address. People of another source are left alone | `directory.ts` `refreshPeople` |
| N5 | An extract is rejected when every row of a file fails, or more than five rows and over 10% of a file. Nothing loads and the id stays free. Counts are the loaded rows; `skipped.<file>` holds the others and is not in `recordCount` | `import.ts`, `lib/config/portfolio-feed.ts` |
| N6 | An error on the report file has its own message. The import stands, and the exit code is 1 | `scripts/portfolio-import.mjs` |
| Base | The 10% is measured against the records left after the deletions of the same run | `upsert.ts` |
| Counts | A paused or failed run reports only `jira.requests`. A failed run keeps no findings, because it changed nothing. A paused import reports no loaded rows | `run.ts`, `import.ts` |
| Lost connection | The pool and each connection have an error listener. The run still fails: its next query is refused | `lib/db/client.ts`, two lines |
| Child node | A node whose row was rejected leaves a parent that has gone. It moves to the Jira node with the same ref, or to the top | `import.ts` |
| Synthetic key | A work item, RAID item or outcome key of the synthetic book gives the "separate database" message and names the key | `run.ts` `refuseSyntheticBook` |

**The folder `lib/sync/jira/normalise/` has no changes.** N4 did not need any. There is no migration.

### Choices to know about

- **N5 rejects and does not pause.** There is no way to confirm bad rows: the extract must be corrected. The limit has the form of the Jira one, more than five and over 10%. Plain 10% would stop a file of nine rows for one bad row, against the earlier decision that a rejected row keeps its record (S4).
- **Two S4 tests changed** because every row of a tiny file failed in them. They now hold one good row as well. An extract without any requests but with links is now rejected, not paused.
- **Names.** The people of the sandbox directory are stored with source `jira`, so they also take the name that Jira shows.

## 3. Tests

37 new tests, under "Second review" and "lines that no test covered" in `run.test.ts` and `import.test.ts`. They were run against the old code with the new test files: 22 tests failed (21 new and one that was changed), and the lost connection ended that process with an uncaught error. The three added after the first round of breaks were checked by their break only. The others cover lines that worked but had no test.

All the missing tests from the review are there: first cursor, several boards, projects of the run, rename on Jira rows only, the paused list of this extract, an unreadable request, an unreadable nodes file, keys in a confirmation, counts of a failed run, and the limit after a pause without a retirement list.

## 4. Breaks

Each was made alone, the tests run, and the file put back. A `git diff` before and after the series was the same. All 44 are caught. Three were missed at first (marked *) and got a test.

- **Guard:** reviews left out; work products left out; reviews judged by place and not by type; pending reviews not known; decided reviews not known*; stored issues read after the fetch; runs outside the scope counted; work product key not renamed; children of a deleted deliverable counted; no finding below the limit; base with deleted rows; a list demanded from any confirmation; keys ignored; projects ignored.
- **Sprints:** matched on the origin board; dropped when another board answered; returned sprints reported as kept.
- **People:** no refresh; other sources overwritten; "Former user" taken; empty name taken; email address taken; initials not refreshed.
- **Importer:** no rejection; file with no good row passes*; exactly 10% counts; share changed in config; five rows too many; all rows counted as loaded; skipped rows in the record count; report error not caught apart; child keeps a deleted parent; paused list of any extract; unreadable request gives up its targets; Jira node supersedes in an unreadable file.
- **Runs:** paused run keeps counts; failed run keeps counts; failed run keeps findings; no listener on a connection in use; no listener on the pool*; synthetic work item key not checked; deleted synthetic keys not checked; first cursor not capped; rename on every source.

## 5. Checks

Local Postgres 16, Node 26, Jira faked.

- Full suite with the database: 1,663 of 1,665 passed. Two tests outside this work failed on time: the 50 ms limit in `lib/engine/compute-all.test.ts` (52.8 ms) and the 5 s limit in `lib/sections/build-checks.test.ts`, which needs a longer limit here. Run again on their own with a 60 s limit, both files pass (17 of 17). Both tests also failed on the unchanged code on this machine, which other work was loading.
- `npm run typecheck`, `npm run lint` and `npm run build` pass. `npm run db:generate` finds no changes.

## 6. Not checked, and open points

- No real Jira site was used. The lines that `sync:jira` prints after a run have no test.
- **After the merge with `fix/normaliser`:** that branch matches type names in any case and changes how reviews are read. `pdlc-issues.ts` already ignores case. Run "Second review" again after the merge. Both branches also edit `run.ts`, `raw.ts`, `directory.ts` and `run.test.ts`. That branch cleans odd characters from names for the normaliser, and `refreshPeople` reads what raw holds.
- A person whose Jira name is an email address still gets it as a name when first loaded. That is in the normaliser.
- The word "Former user" is known only in English.
- **For the owner:** is rejecting an extract right, or should a person be able to accept the bad rows? And are five rows and 10% the right figures for the real file sizes?
