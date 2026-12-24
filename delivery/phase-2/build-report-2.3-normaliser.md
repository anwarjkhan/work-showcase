# 09.8 — Jira normaliser

Built locally on 19 December 2026 by Codex. Independent review is pending. The implementation uses the 09.6 schema and the separate 09.7 case suite. The source worktrees are unchanged.

## Changes

- `lib/sync/jira/normalise.ts` runs the pure conversion and sorts the results. The helpers in `normalise/` resolve site status IDs, field values, people, issue relationships, stage histories, reviews, evidence and other records.
- The normaliser leaves portfolio-owned links and RAG values to the feed. It reports key changes and passes reconcile IDs to the future writer. It skips Work Product issues until 11.5.
- Two test guards in N80 and N81 required more than 40 work items, contradicting the exact 40 keys in C1 and the repeated DEMO-36 in the input. They now require exactly 40. The repeat and shuffle comparisons are unchanged.
- Added tests for invalid timestamps and ignored Work Products. The portfolio integration suite inserts the entire normalised sample into Postgres, then loads the first extract and verifies its status and owner.

## Checks

The original 109 tests failed by assertion against the stubs. All 109 passed with the implementation, including N82 at 10,000 stories. Both additional cases passed in the [combined run](build-report-2.4.md#combined-checks). Every named case and convention in [the case file](normaliser-cases.md) is represented.

Task 09.9 still owns Jira backfill, incremental and reconcile writes, locking and recovery. The sample directory supplies hubs, pods and people for the integration test. Check the runtime directory and default hub when connecting the writer.
