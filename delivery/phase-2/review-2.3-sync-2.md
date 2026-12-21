# Second review of the sync fixes (`fix/sync-2`)

Reviewed at `8cab5d3` (`git diff 0793962...fix/sync-2`) by the reviewer of the first round. I used a fake Jira and Postgres 16 (database `rev_sync`). The suite's own databases were created and dropped by the suite. I fixed and committed nothing. Every break was restored. The only change in the worktree is this file.

**Verdict: not ready.** One must fix: pending reviews can still vanish in a `succeeded` run without being named. Three should fix: one deliverable can pause a small portfolio, the importer can reject a whole extract over one bad cell, and 14 of my breaks went uncaught.

## Old findings, rerun

| # | State | Scenario and result (all confirmed by running) |
|---|---|---|
| N1 | **Partly** | Renaming the review and work product types now pauses and lists all 12 issues. The hole in MUST 1 remains |
| N2 | Fixed | Retyped 5 stories per run, four times: each run gives `records-retired` with the 5 keys |
| N3 | Fixed | Board 43 empty, its sprints from board 9: 21 sprint links kept, and the finding names the sprints |
| N4 | Fixed, weak filter | After an empty first user list, the next run gives the real names. See SHOULD 4 for weak names |
| N5 | Fixed, too strict | Every request row bad: `rejected`, `recordCount` 0, the id stays free. See SHOULD 3 |
| N6 | Fixed | `--json` to a missing folder: "Could not save the JSON report.", exit 1, the import stands |
| Base | Fixed | 40 of 60 deletions confirmed, then 6 of the remaining 20 hidden: the run pauses with "6 of 20" |
| Counts and findings of a stopped run | Fixed | Paused and failed runs keep only `jira.requests`. A failed run keeps no findings |
| Lost connection | Fixed | Backend killed during the fetch: the run fails with a plain error, the process lives, the lock is freed, the next run succeeds |
| Child node | Fixed | A rejected child moves to the Jira node with its parent's ref |
| Synthetic key | Fixed | A synthetic work item key gives the "separate migrated database" message |

## MUST FIX

**1. Pending reviews vanish unnamed when the Review Role or PDLC Stage field gets a new id.** `lib/sync/jira/pdlc-issues.ts`, `storedPdlcIssues`. Confirmed by running.
- **Why:** the stored reviews are found through `payload->'fields'->>roleField` and `reviewSlot`, both read with this run's field map. When the field is deleted and recreated in Jira, the new field map no longer matches the stored payloads, so only reviews that have a decision are found.
- **Scenario:** the book with 8 shown reviews (6 decisions), then an incremental run where the field has a new id.
- **Result:** shown reviews 8 → 0, decisions 6 → 0, `succeeded`. Only `records-retired` for 5 issues. Without the 3 pending reviews counted, 8 of 8 stays under the limit instead of pausing. The same happens for `PDLC Stage`. With fewer decisions in the book, 6 shown went to 0 and only 3 were named.
- **Required:** find the stored reviews without the current field map. Either use the `sync.field_map` of the last run, or compare the shown slots (`state <> 'not-requested'`) before and after. Then count every lost review, whether decided or not, and test it.

## SHOULD FIX

**1. One deliverable stops the sync of a small portfolio.** Retirement guard in `run.ts`. Confirmed by running.
- **Scenario:** 8 deliverables. One loses its Deliverable ID, which is an ordinary edit.
- **Result:** `paused`, listing 1 deliverable, 8 reviews and 4 work products. Every following incremental run pauses again until someone confirms. Before this branch the same run succeeded.
- **Required:** reviews and work products that go with a deliverable already named should not count toward the limit. List them under it instead.

**2. Records that go with a deleted deliverable are never named.** Confirmed by running.
- **Scenario:** a reconcile where one deliverable is deleted in Jira.
- **Result:** `succeeded`, with only "DEMO would lose 1 issue". 3 outcomes, 6 criteria, 3 RAID items, 2 milestones, 8 reviews (6 decisions) and 4 documents leave the app. Their issues are still live in raw. The same happens on a confirmed deletion: the person saw 11 keys and accepted about 30 records.
- **Required:** not counting them is the earlier decision, but they should be named. Add a finding, and put them in the paused list when there is a pause.

**3. One bad cell can reject the whole extract.** `import.ts`, `rejectedFiles`. Confirmed by running.
- **Why:** rows that fail only because another row failed are counted as bad.
- **Results:**
  - One bad root node with 5 children, among 36 nodes: rejected as "6 of 36".
  - One bad request with 6 links, among 46 links: rejected.
  - A status file with a single bad row: rejected.
- **Required:** count only rows that fail their own checks, not `unknown-request` or `invalid-parent`. For files of five rows or fewer, decide with the owner. This is close to the question the build report already asks.

**4. Missing tests.** I made 28 one-line breaks. 11 were caught and 17 missed. Three of the misses have no visible effect: the stored-review state filter, and the deleted work-product and review candidates. That leaves 14 real gaps, against the build report's "all 44 caught". Untested:
- A review whose issue is in another project than the run.
- A review moved to another deliverable: its decision keeps the old run (`decision run taken from issue parent`).
- Deleted lifecycle runs in scope.
- The base when a kept row's parent is gone.
- Work products of a synthetic run, in the stored list and in the rename.
- `records-retired` repeating a deliverable.
- `records-retired` and the `retirements` list on a confirmed run. The second is claimed in the build report's table.
- A deleted synthetic Deliverable ID that Jira uses again.
- `refreshPeople` when only the initials change.
- `skipped.portfolio_nodes` for nodes Jira supersedes.
- The child-node move limited to CSV children.
- The child-node move to a deleted Jira node.

## NOTE

- **Weak names pass `refreshPeople`.** A known name was replaced by `-`, a zero-width space, "Deleted user", the account id, and a name with a right-to-left override. An address written as "Ada Example <...>" was refused. Confirmed by running.
- **Directory names are replaced.** In the sandbox the curated name "Ada Example" becomes "Ada E. (Contractor)", with initials "A(". The build report discloses this.
- **Unmapped decision authors.** When decision authors become app accounts, 6 decisions go to 0 in a `succeeded` run. 5 `reviewer` errors name the issues, so this is not silent.

## Not checked

A real Jira site, typecheck, lint, build and the full suite (the coordinator ran them), large volumes, and the overlap with `fix/normaliser`. A review whose type name differs only in case pauses here; that belongs to `fix/normaliser`.
