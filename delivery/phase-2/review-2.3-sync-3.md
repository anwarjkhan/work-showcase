# Third review of the sync fixes (`fix/sync-2` at `4a12c92`)

Reviewed by the reviewer of the first two rounds. I used a fake Jira and Postgres 16 (database `rev_sync`). The rule decided by the coordinator applies: records that leave only with their deliverable or outcome are named under it and do not count towards the limit. A confirmation must match the list exactly. I fixed nothing, and every break was put back.

**Verdict: ready.** There are no must or should findings. Every finding of the second review is fixed. I could not make any of them fail again. 12 of my 13 deliberate breaks were caught, and the miss has no effect. Three minor points follow, one of them for the owner.

## Second-review findings, rerun (all confirmed by running)

| # | State | Scenario and result |
|---|---|---|
| MUST 1 | Fixed | Review Role field, then PDLC Stage field, given a new id. The run pauses and lists all 8 reviews, decided or not. The confirmed run removes them, and the next run is clean |
| SHOULD 1 | Fixed | One of 8 deliverables loses its Deliverable ID. `succeeded`, with one `deliverable-retired` finding that names its 8 reviews and 4 work products. No pause |
| SHOULD 2 | Fixed | A reconcile deletes one deliverable. The `deletions` finding names outcomes, criteria, milestones, RAID items, the dependency, reviews and work products under it, whether the run pauses or not. A confirmation accepts exactly that list |
| SHOULD 3 | Fixed | One bad root node with 6 children (listed before it, out of 36): loads, and the children say "Left out because row 8…". One bad request with 6 links: loads. A duplicate request row names both rows. A two-node cycle still counts as bad itself; its children do not |
| SHOULD 4 | Fixed | Tests exist for each gap I listed. See the breaks below |
| Weak names, initials | Fixed | Initials of "Ada E. (Contractor)" come out as "AC". The weak names are covered by tests |

## Attacks on the new design

- **`retirements.ts`, `classify`.** Dependents are excluded from the base, and the deliverable still counts. Precision holds: when DEMO-3 goes, DEMO-5 takes over TD-1001, and the records that follow it are not named. Speed is fine: 33,000 records, all leaving, take 0.3 s.
- **Exact confirmation.** One unrelated story retyped between the pause and the confirmation: the run pauses again, with `confirmation-differs` and the new list. Confirming the newest run succeeds.
- **Pause decided after normalising.** A paused reconcile made 5 requests, kept only `jira.requests` in its counts, and changed nothing.
- **Previous run's field map.** Merged over the current one and read before it is replaced. Paused and failed runs roll it back, so it always comes from the last successful run.
- **Importer counting.** `request-rejected` and `parent-rejected` do not count as bad rows. `unknown-request` and `invalid-parent` still do.

## Minor

1. **For the owner: every deliverable can still go in a `succeeded` run.** Sandbox book; retype the issues of the three valid deliverables (DEMO-3, 4 and 8).
   - Result: `succeeded`. Live deliverables 3 → 1 (DEMO-5 takes over TD-1001). Outcomes, criteria, RAID items, milestones, shown reviews, decisions and documents all go to 0.
   - Every record is named. This is the decided rule (no more than five deliverables), but in a pilot of five or fewer deliverables the screens empty without a pause.
   - Suggestion: pause when a table would lose all its live records, as S11 does for a project in reconcile.
2. **A paused reconcile can turn into a failed one.** It now fetches added issues before pausing. When that fetch fails (a 429 here), the run is `failed`, and a failed run keeps no findings, so the deletion list is not recorded. Nothing is lost: the next reconcile lists it again. Confirmed by running.
3. **Small files.** A file whose only rows are all bad still rejects the extract, for example a status file with one row. This is the open question for the owner, unchanged.

## Breaks (13, each alone, file restored)

**Caught (12):**
- A gone issue is not a root.
- The dependents' keys are unsorted in the comparison.
- Dependents count in the base.
- `records-orphaned` is left out of the comparison.
- A confirmed run keeps no list.
- Large deletions do not pause.
- The previous field map loses to the current one.
- `parent-rejected` counts as a bad row.
- Dependent failures count as bad rows.
- The account id is accepted as a name.
- Initials take any character.
- Format characters are accepted in a name.

**Missed (1):** the project left out of the comparison. It has no effect, because a key already holds its project. The build report says the same.

## Not checked

A real Jira site, the full suite, typecheck, lint and build (the coordinator ran them), and the overlap with `fix/normaliser`.
