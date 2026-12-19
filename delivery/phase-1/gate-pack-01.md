# Phase 1 gate pack: schema and DbSource

| | |
|---|---|
| Gate | Synthetic data loads into Postgres and reads back identical, in CI |
| Packet | `packet-01-schema-and-dbsource.md` |
| Built by | Sonnet; build report `build-report-01.md` |
| Reviewed by | A fresh Opus instance; verdict in `review-01.md`: **PASS WITH NOTES** |
| Decision | **Approved** by the product owner, 19 December 2026 |

## What the gate asked, and the evidence

| Claim | Evidence | Who checked |
|---|---|---|
| Synthetic data loads and reads back identical | `contract.test.ts`: `toStrictEqual` for the default book and the book with Treasury. The reviewer confirmed nothing is normalised on the expected side and that `DbSource` reads only the database. The reviewer also round-tripped a modified book that hits paths the synthetic data misses (agent and system actors, returned decisions, work-product references), and it came back equal | Builder, orchestrator, reviewer |
| From a fresh database | `docker compose down -v`, `db:up`, `db:seed` (857 work items and 26 deliverables in about 1 second), then `test:db`: 55 passed | Orchestrator |
| The app is unchanged without a database | With no database: `npm test` gives 733 passed and 16 skipped (with one visible skip message); `typecheck`, `lint` and `build` pass. No app code imports `lib/db` | Orchestrator |
| The migration matches the schema | `drizzle-kit generate` reports no changes | Orchestrator, reviewer |
| In CI | `/.github/workflows/delivery-intelligence.yml` ran on the push of 4 Dec 2026 (run 47429836378): typecheck, lint, migrate, then the whole unit suite against a `postgres:16` service: 772 tests passed in 50 files, every database test included. One skipped: phase 3's check of the built bundle, which needs a build CI does not run | Orchestrator |

## Fixed after review, by the orchestrator

- **M1:** the skip message did not show in a normal test run. A vitest global setup now prints it once (`scripts/vitest-db-note.mjs`).
- **Low:** `test:db` and `drizzle.config.ts` now build their default address from `DI_DB_PORT`, and `.env.example` explains it. Windows reserves port 55432 on this machine; compose runs on `DI_DB_PORT=54329` here.

## Carried into later packets

- **M2 and M3 go into packet 2.3, which now covers them:**
  - Drop the unique `position` on entity tables.
  - Let `DbSource` work without a synthetic snapshot row.
  - Refuse nulls clearly.
  - Drop references to soft-deleted rows where the column has a foreign key.
- **Lows left as they are:**
  - The writer is unsafe if two loads run at once (only the seed script uses it).
  - The lock id is copied into three test files.
  - CI runs twice on a pull request from a branch in this repository (push and pull request).

## Deviations accepted

- `Evidence.source` is stored as `evidence.source_system`, because the name collides with the row-provenance `source` column.
- All enums live in the `core` Postgres schema.
- The builder added extra foreign keys and unique constraints the packet did not list; the data satisfies them.
- The database tests run one at a time under an advisory lock.
- The lockfile churn is npm re-sorting: no existing version changed, and 101 entries were added for drizzle-kit.

## Open questions answered

1. **`work_item.owner_id`:** no foreign key. It is the Jira-held owner that rule R8 compares.
2. **References to soft-deleted rows:** dropped where the column has a foreign key, in packet 2.3.
3. **Port:** keep 55432 as the default, with `DI_DB_PORT` to override it.

## Not committed

Everything is in the working tree. Committing is your call. The untracked spec document stays uncommitted.
