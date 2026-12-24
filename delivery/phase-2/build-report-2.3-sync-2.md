# Second round of sync, writer and importer fixes

Branch `fix/sync-2`, from `488d0cc`. This answers the second review of the Jira sync, the database writer and the portfolio importer. The first review is in [review-2.3-sync.md](review-2.3-sync.md).

## 1. The retirement guard as a whole

The guard answers one question: which records that the app shows now would be gone after this run, although their issue is still in Jira? Everything else (a deleted issue, a project that shrank) belongs to the reconcile check.

**What counts as a record.** One Jira issue that the app shows through one table. Rows the normaliser makes up, such as a `not-requested` review or a `missing` work product, are not records. So a row count says nothing.

**Its identity.** Always the Jira issue id, plus the key when a person confirms.

- Nine tables carry the issue id in `jira_id`.
- A work product carries the issue's key. It is matched to the id through `raw.jira_issue`, read before the run writes any issue.
- A review carries no issue at all. Two sources give it back, also read before the run writes: the decision ids, which hold the id of the changelog entry that belongs to the issue, and the deliverable, stage and role that the stored issue names. The second covers a review that nobody has decided yet. Several issues can stand behind one review, and each counts.

**What is compared.** The issues behind the stored rows, with the issues behind the rows the normaliser just made. Only rows this run will replace count: the nine tables by the project of the issue, reviews and work products by the project of their deliverable. Issues deleted in Jira, in this run or before, are not records here: the reconcile check deals with them.

**Records that go with another record** (rule of the third round). A record that leaves only because its deliverable, or its outcome, leaves is a *dependent*: outcomes, criteria, evidence, milestones, RAID items and dependencies of a deliverable, its reviews and work products, and the criteria of an outcome. Dependents do not count towards the limit, on either side: they are neither losses nor part of the base. The deliverable or outcome itself still counts. Each dependent is named in full, under the highest record it goes with, in the finding that names that record, whether the run goes on or pauses:

- a deliverable that leaves: its `deliverable-retired` finding, and in a pause the `retirements` finding of `deliverable`;
- an outcome that leaves on its own: the `records-retired` or `retirements` finding of `outcome`;
- an issue deleted in Jira by this reconcile: the `deletions` finding of its project;
- an issue replaced by another with its key: the `key-reused` finding;
- an issue deleted before this run, whose records are still shown: a `records-orphaned` finding of its own.

A finding carries them in `dependents`: one entry for each record and table, with `ofId`, `ofKey`, `table`, `issueIds` and `issueKeys`. Its message gives their number. A record that needs two deliverables (a dependency) is named under each that leaves. A record that the normaliser keeps under another deliverable is not a dependent, and stays in the base.

**The limit.** Per table: more than five records that leave on their own, and more than `maxDeletionShare` (10%) of the live records that are left after the deletions and the dependents. One table over the limit pauses the run. One deliverable that loses its Deliverable ID therefore does not pause a small book because of its reviews and work products.

**The empty-table rule (decision 20, 23 December 2026).** The limit is not the only reason to pause. If a core table had live records before the run and would have none after it, the run pauses, however few records that is. Records that go only because their deliverable goes count, since the table still ends empty: retyping every deliverable of a small pilot pauses, although no table passes the limit. A table that was already empty is no reason. The pause lists everything, as for the limit, and `--confirm-deletions <run id>` with exactly that list lets the run through. Records whose issue this reconcile deletes count as records the table had (`deletedNow`); records deleted by an earlier run do not. Code: `emptied` in `lib/sync/jira/retirements.ts`, used where `checkRetirements` decides to pause.

What "no live records" means in the code: none of the stored Jira records of this run's projects stay. It does not count records the run adds (a deliverable that another takes over still counts as emptied if all stored ones retire), nor records of other projects or synthetic rows. Each of these errs towards a pause, never towards a silent emptying. The tables `pdlcReviewDecision`, `pdlcRun`, `pdlcStageState` and the link tables are not checked on their own; they empty only with the reviews or deliverables they belong to, which are.

**When the run decides.** After normalising, also for deletions: only then is it known which records go with a deleted issue (another issue can take over its Deliverable ID and keep them). A reconcile marks the deletions, reads the added issues and normalises; the savepoint rolls everything back when it pauses. So a paused reconcile makes the requests of a full run.

**What is reported.**

| Case | Finding |
|---|---|
| Too many deletions, or one table over the limit | The run pauses. It lists **all** that would go: the `deletions` of each project and one `retirements` finding for every table that loses something, each with keys, ids and dependents, and also `key-reused` and `records-orphaned` |
| Nothing over the limit | The run goes on. One `records-retired` finding for each table that loses something, except `deliverable`, which has `deliverable-retired`, one for each deliverable, because it also names the Deliverable ID. `deletions`, `key-reused` and `records-orphaned` name their dependents |
| A confirmed run | A confirmation accepts exactly what was listed: the same deletions, records and dependents, no more and no less, whatever their order. Anything else pauses again, with a `confirmation-differs` finding and the new list. A confirmed run keeps the `retirements` findings as the record of what went, and gives no `records-retired` |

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

**What the guard cannot see.** A review that nobody has decided has no trace of its issue in the database. Its issue is found again from the stored issue, read with the field map of the last successful run (`sync.field_map`), so a field that Jira made again under a new id does not hide it. If raw already held a renamed type before the run (only possible after a run of the version before this one), a pending review is not counted. A decided one is. The normaliser gives no list of the issues it used. `pdlc-issues.ts` therefore works out the place of a review (deliverable, stage, role) itself.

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

## Third round

This answers [review-2.3-sync-2.md](review-2.3-sync-2.md). The rules of section 1 above are the new ones.

### What changed

| Finding | Change | Where |
|---|---|---|
| MUST 1 | The stored reviews are read with the field map of the last successful run, `sync.field_map`, read before the run replaces it. The current map fills only what that one lacks. A review issue still live in Jira that loses its shown review counts and is named, decided or not | `pdlc-issues.ts` `storedPdlcIssues` |
| SHOULD 1 and 2 | Records that leave only with their deliverable or outcome are dependents: not counted, named under it (section 1). Also under a deletion, a replaced key and an issue deleted earlier. The deletion pause is decided after normalising, with the exact list. A pause lists all that would go, and a confirmation must match it exactly, no more and no less | new `lib/sync/jira/retirements.ts` (`classify`, `sameListing`), `upsert.ts` `plannedRetirements`, `run.ts` `reconcile` and `checkRetirements`, `scripts/jira-sync.mjs` |
| SHOULD 3 | A link to a request whose row was rejected fails with `request-rejected`, a node below a rejected node with `parent-rejected`. Both say "Left out because row N of <file> was rejected", naming the nearest rejected row. They are left out, but they are not bad rows. A link to a request that is not in the file (`unknown-request`), a node in a cycle or with a parent not in the file (`invalid-parent`) still count. The thresholds are unchanged | `validate.ts`, `import.ts` `rejectedFiles` |
| SHOULD 4 | A test for each of the 12 gaps the review listed: see below | `run.test.ts`, `import.test.ts`, `retirements.test.ts` |
| Note: weak names | `refreshPeople` also refuses a name without a letter, with control or format characters (zero-width space, right-to-left override), "Deleted user", and the account id | `directory.ts` |
| Note: initials | Initials come from the first letter or digit of a word: "Ada E. (Contractor)" gives "AC", not "A(" | `directory.ts` |

### Decisions

- **Exact confirmation everywhere.** It now applies to deletions too: confirming with fewer deletions than listed pauses again. Because every pause lists retirements as well, a confirmed deletion list also fixes the retirements: a few new ones since the pause pause again, with `confirmation-differs`. The old test "applies the limit as usual when the paused run never listed retirements" became "refuses retirements that a confirmed list of deletions did not name, and accepts them once listed". The base test now shows six of 55 pausing in an unconfirmed reconcile, as it no longer could through a confirmation.
- **Precise dependents.** In the sample book DEMO-5 also claims TD-1001. When DEMO-3 goes, its evidence follows TD-1001 to DEMO-5 and stays. So the list is made after normalising, and a paused reconcile now fetches the added issues and their histories before it pauses. Nothing it fetched is kept.
- **Not fixed, notes:** the curated sandbox name being replaced by the Jira name is disclosed and stays. Unmapped decision authors already give `reviewer` errors that name the issues.
- **Not added:** accepting a refused extract. It is still open with the product owner.

### Tests for the gaps of the second review

| Gap | Test |
|---|---|
| Review in another project than the run | "judges a review in another project than the run by its own project" |
| Decision run of a moved review | "keeps the run of a decided review where its decision is, whatever raw says of its parent" |
| Deleted lifecycle runs in scope | No visible effect: a retired deliverable leaves no review, decision or work product under its run, so a deleted run names no stored record. Proved by "leaves no review, decision or work product under the run of a retired deliverable" |
| Base when a kept row's parent is gone | `classify` unit test "counts a kept record whose stored parent is gone in the base" |
| Work products of a synthetic run | "leaves the work products of a synthetic run alone, in the stored list and in a rename". The rename filter is caught. The stored-list filter has no visible effect: only Jira runs are in scope |
| `records-retired` repeating a deliverable | "lets one deliverable that loses its Deliverable ID through" |
| `records-retired` and `retirements` on a confirmed run | "names them in the paused list too, outside the limit, and accepts exactly that list" |
| Deleted synthetic Deliverable ID used again | "lets Jira use a Deliverable ID again that a deleted synthetic record had" |
| `refreshPeople` when only the initials change | "refreshes initials when only they differ from the name" |
| `skipped.portfolio_nodes` for superseded nodes | "lets a Jira node win over a PTS node with the same ref" now checks the counts |
| Child-node move limited to CSV children | "moves only nodes of the extract away from a parent that left" |
| Child-node move to a deleted Jira node | "does not move a child to a Jira node with the ref that is deleted" |

The three the reviewer found invisible (the stored-review state filter, the deleted work-product and review candidates) were broken again and are still invisible: `showsReview` drops `not-requested` rows itself, and a deleted issue is never a record in `plannedRetirements`.

New tests that failed on the code before the fixes: both new-field-id tests, one deliverable losing its ID (paused before), the paused list with dependents, both deletion tests with dependents, the outcome with its criteria, the replaced key, the issue deleted earlier, the weak names, the initials, the validate tests for nodes and links, the two importer counting tests, and `retirements.test.ts` (no module). The tests for the gaps passed on that code, as they guard lines that worked.

### Breaks

83 one-line breaks in the lines changed and in the lines the review listed, each alone, the file put back after each (script outside the repository). All 83 ran: **74 caught, 9 missed.** The 9:

- `sync.field_map` read without the site filter: a database with another site is refused at the start of every run, so only one site's map exists.
- Stored-review state filter, deleted review candidates, deleted work-product candidates, synthetic runs in the stored work products: as above.
- Deleted lifecycle runs in scope: as above.
- Rows of another source in the stored records: they have no Jira issue id (neither the synthetic book nor the importer sets one), so the join on `jira_id` drops them already.
- An empty list of deleted issues passed to `classify`: a gone parent with a record of its own is found through that record. The list matters only for a parent with no record, such as a deliverable outside the run's projects. The branch is covered by the unit test "names a record under a gone issue that has no record of its own".
- The project left out of a compared listing: a key holds its project, so the same ids and keys under another project cannot occur.

Two more misses were fixed on the way: a dependents sort (unit test added), and the nearest-row message, whose test never put a child before its parent (reordered). Two redundant conditions in `validate.ts` were removed rather than tested: a ref is only looked up when it has no good row, so all its rows failed.

**The last 8 breaks** ran once the database was back (the coordinator ran them): 6 caught, 2 missed. Both got a test and are now caught:

- `key-reused` left out of the compared list: "lists the records of a replaced key in a pause, and a confirmation accepts exactly them". With the break, no confirmation that holds a replaced key could ever succeed.
- Retired roots not taken out of the orphans: "lets one deliverable that loses its Deliverable ID through" now checks that there is no `records-orphaned` finding. With the break, a retired deliverable's records were named twice.

### Checks

Local Postgres 16 until it stopped, Node 26, Jira faked.

- With the database, before it stopped, on the final code of each part: `run.test.ts` and `retirements.test.ts` 120 of 120, `lib/sync/portfolio` 257 of 257. Earlier in the round `lib/sync`, `lib/db` and `scripts` together: 854 of 854.
- Whole suite without the database (database tests skip): 1,535 passed, 188 skipped, 0 failed, 85 files passed and 5 skipped.
- `npm run typecheck`, `npm run lint`, `npm run build` pass, run one after the other. `npm run db:generate`: no schema changes. There is no migration.

### Not checked

- The whole suite with the database on `3e4cab6` passed (coordinator's run). One file had 3 failures under load and passed 103 of 103 alone. After the two tests above, `run.test.ts` and `retirements.test.ts` pass 121 of 121 with the database.
- A real Jira site. The lines `sync:jira` prints, now with the dependents, have no test.
- Large books: `classify` looks up dependents with a linear search for each record and root.
- The overlap with `fix/normaliser`, as before.
