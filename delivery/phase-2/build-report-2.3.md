# Jira sync and commands, 19 December 2026

Tasks 09.9 and 09.10 are implemented locally on `phase-2-read-sync`. The working tree includes the two sign-in methods, token refresh, environment checks and tests from `build/09.4`. Codex performed the integration and offline checks. Credential review, independent packet review and the product owner's sandbox gate remain open.

## Behaviour

- Backfill and incremental runs read explicit fields and save raw issues page by page. The writer compares hashes of canonical JSON and ignores older duplicates. Each incremental search uses the earliest project cursor minus five minutes, rounded down to the minute in `JIRA_TIME_ZONE` (UTC by default). Use the Jira querying account's timezone. A missing cursor causes a full search.
- Reconcile compares Jira IDs with live raw issues by project. It fetches added or returning issues separately. An empty result fails. Losing more than five issues and over 10% of a project pauses the run. Confirmation checks project, ID and key again. Additional losses cause another pause. Packet 2.3 section 5 places the threshold in `lib/config/jira.ts`, so that file now contains `maxDeletionShare`.
- The writer rebuilds all live raw issues in the requested projects on each run. It temporarily retires scoped rows before restoring current ones to release unique references, replaces children in foreign key order and reapplies PTS assignments. Omitted rows remain soft-deleted. Reference data is inserted as needed. The sandbox directory uses `hub-london`, while the default uses `hub-ldn`. Pod leads in the fixture directory are the first listed member of each pod.
- One transaction holds the Jira lock. A savepoint rolls back failed fetches, writes and cursor changes while preserving a failed audit record. The portfolio lock covers reference data and the PTS merge. The next run marks stale running records as interrupted. An abrupt disconnect can roll back the entire uncommitted run record.
- Numeric Jira IDs and cursors share a single site per database. A site mismatch or conflicting synthetic deliverable reference stops the import. Use a separate migrated database for sample imports. The existing database contract tests restore a synthetic book.

## Verification

The full suite passed all 1,310 tests with Postgres. Without a database, 1,246 passed and 64 were skipped. Type checking, lint and the 73-page static build passed. Schema generation found no migration changes.

On temporary Postgres 16 with mocked HTTP, the first load of 65 unique issues yielded 40 work items, three deliverables and the [expected errors and findings](../../prototypes/delivery-intelligence/lib/sync/jira/sandbox-book.expected.json). The duplicate issue produced one row. A repeated load changed zero raw issues. The incremental key-change case updated one raw issue and its references. Tests cover ref reuse and swapping, reparenting, dropped milestones, restoration, email collisions, PTS ownership, paused deletions, missing history, retries, broken pages and overlap.

The plain Node commands ran with a fake transport and JSON reports. The first portfolio extract loaded ten requests, three links and three status rows. The 13 unmatched email warnings reflect different invented addresses in the PTS and Jira books. The synthetic conflict test confirmed that the old data survived.

See the [normaliser report](build-report-2.3-normaliser.md) for the case suite and [README](../../prototypes/delivery-intelligence/README.md#jira-sync-and-sandbox-checks) for commands. No live site was accessed.
