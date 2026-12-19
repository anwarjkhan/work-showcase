# Review: work packet 1.1, Postgres schema, migrations and DbSource

Reviewer: a fresh Opus instance that did not build the packet. I reviewed the work against `packet-01-schema-and-dbsource.md`. I changed no file except this one.

## Verdict: PASS WITH NOTES

The gate holds. The synthetic book, both the default book and the one with Treasury loaded, loads into Postgres and reads back through `DbSource` with `toStrictEqual`. Nothing in the test or the reader fakes that equality. The schema matches sections 5 and 6, except for the small additions listed below. All seven CHECK constraints exist and are tested in both directions. Enums are checked both ways at compile time and against `pg_enum`. The CI workflow is correct for `ubuntu-latest`.

No finding breaks the gate or the definition of done. Two findings miss a "must" in the packet's body, and three are risks for phase 2. All of them are listed below.

## Findings, by severity

### Medium

**M1. The skip message is not visible in a normal run.** `lib/db/contract.test.ts:15` calls `console.warn` at module level. That message appears only when the contract file runs on its own. With no `DATABASE_URL`, `npm test` shows only `46 passed | 2 skipped (48)`, `733 passed | 16 skipped`, with no message. `vitest run lib/db` is the same. Section 9 asks for "one visible skip message". The build report says the message prints, but it does not in a multi-file run.
*Failure scenario:* a developer without Docker sees 16 skipped tests and no reason. They cannot tell whether the database tests ran.
*Fix:* print the message once from a vitest `globalSetup`. Section 9 allows a change to `vitest.config.ts` if needed. Another option is to put the reason in the skipped `describe` title.

**M2. Phase 2 will trip on the schema in three places.** None of these breaks this packet. The orchestrator should settle them before packet 2.3 is built.
- *A unique position per table.* Every entity table has a non-deferrable `UNIQUE (position)`, for example `lib/db/schema/core.ts:442` `work_item_position_uq`, and the same on lines 96, 115, 132, 189, 207, 232, 258, 297, 378, 399, 476, 503, 535, 555 and 601. Packet 2.3 upserts by `jira_id` next to synthetic rows that must never be touched. An incremental run that inserts a new issue, or reorders issues, needs a position that collides with no synthetic row and no other Jira row.
  *Failure scenario:* an upsert gives a new Jira work item `position = 0`, and the whole sync transaction fails with `work_item_position_uq`.
  Phase 2 needs a position scheme, such as `max + 1` or ordering Jira rows by key. Another option is to drop or defer the uniqueness in migration `0001`.
- *The snapshot row and `sync_run`.* `sync.sync_run.snapshot_id` is `NOT NULL` with a foreign key to `snapshot` (`lib/db/schema/sync.ts:33-35`). `DbSource` also throws when `sync.snapshot` is empty (`lib/db/source.ts:84`). A Jira sync must therefore create or keep a `snapshot` row, or every Jira `sync_run` insert fails. Packet 2.3 does not mention this.
- *A `DbSource` test in packet 2.3.* Packet 2.3 says "DbSource does not change" but asks for a test that `DbSource.load()` fails clearly on a disallowed null. Today `DbSource` passes nulls straight through: `reportedRag: null` comes back silently, and nothing validates it. That test cannot pass unless `lib/db/source.ts` changes. The packet needs to allow the change.

**M3. Soft delete leaves dangling references that have foreign keys (open question 2).** `DbSource` returns a run's `evidenceIds` (`lib/db/source.ts:432`), a pod's `memberIds` and a milestone's `outcomeIds` even when their targets are soft-deleted. Outcomes, evidence and the run of a soft-deleted deliverable are also still returned. This matches the packet's soft-delete test literally ("every other record is unchanged"). But these columns carry foreign keys because the model guarantees the reference, and screens and engines were written against data where those references always resolve.
*Failure scenario:* in phase 2, reconcile soft-deletes an evidence issue. The stage view looks up `evidenceIds[i]`, gets `undefined`, and fails.
See the answer to open question 2 below.

### Low

**L1. `test:db` and `drizzle.config.ts` ignore `DI_DB_PORT`.** `scripts/db.mjs:23` and `drizzle.config.ts:10` hard-code port 55432. On a machine that needs `DI_DB_PORT`, `npm run db:up && npm run test:db` fails to connect unless `DATABASE_URL` is also set by hand. Build the default URL from `process.env.DI_DB_PORT ?? 55432`. Docker Compose already reads `.env`, so a `DI_DB_PORT=` line in `.env.example` would then drive both.

**L2. An undocumented extra column.** `investment_request.jira_id` (`lib/db/schema/core.ts:228`) is not in the list in 5.2, and the build report does not mention it. It is harmless and probably right, but it should be recorded as a deviation.

**L3. The contract test does not exercise several reader paths.** The synthetic book has:
- only `human` move actors (no agent or system actor);
- no work product with a `ref`;
- no `returned` review decision;
- no `agentRunIds`;
- no deliverable without `governance`, and no `governance.setById: null`;
- no fractional points.

I round-tripped a clone of the default book changed to hit every one of these paths, using a scratch script through `scripts/ts-loader.mjs`. The result was strictly equal, so the code is right today. Add a variant like this to `contract.test.ts` so it stays right.

**L4. `Evidence.conditions` is typed `string | null` and optional.** The writer writes `conditions: null` as SQL `NULL`, and the reader omits the property (`lib/db/write.ts:228`, `lib/db/source.ts:360`). A producer that emits an explicit `conditions: null`, such as a future normaliser, will not round-trip exactly. The synthetic book never does this. Phase 2 should be told: omit the property, never set it to `null`.

**L5. `writePortfolio` is not safe for two concurrent callers.** It runs `DELETE` on every table, then `INSERT`, at READ COMMITTED (`lib/db/write.ts:91-92`). Two callers running at once (for example `db:seed` during a sync) both delete, both insert, and the second fails on a primary key. The tests avoid this with their advisory lock. Consider `pg_advisory_xact_lock` inside the writer.

**L6. The advisory lock is fragile.** The lock id `727201` is copied into three test files. Any phase 2 test file that touches the database (`lib/sync/**`) must take the same lock, or it will race the contract test. Each `beforeAll` also waits for the lock inside a 60-second timeout, which grows as more database test files are added. Phase 2 should add one shared helper, `lib/db/test-db.ts`, and add it to its file list.

**L7. `deliverable_epic.epic_key` is unique across the whole table** (`lib/db/schema/core.ts:321`). The packet asks for this. But in real Jira data, one Epic can be linked to two deliverables, and the whole upsert then fails instead of a rule reporting the problem. Phase 2's normaliser must find and drop the duplicate first.

**L8. Small CI points.** `.github/workflows/delivery-intelligence.yml:3-11` runs on `push` to every branch and on `pull_request`, so each pull request runs the job twice. There is no `permissions: contents: read` block. Neither is required by the packet.

**L9. Phase 3 note.** `DataSource` requires `readonly kind`, and `DbSource` has none (`lib/db/source.ts:62-64`). The kind is only known after `load()`, from `snapshot.sourceKind`. Packet 3.1 says the only change to `lib/db/source.ts` is `implements DataSource`. That packet needs to say what `kind` is: a fixed `'jira'`, or `'synthetic'` read lazily.

## Checklist results

1. **Tables and columns.** Every table, column, key and foreign-key decision in 6.1 to 6.5 matches, except the additions in deviation 5 and L2.
   - All seven CHECK constraints from 5.8 are present, plus the actor check and the work-product reference check.
   - `person_role[]` is an enum array.
   - All 19 partial indexes, the `deliverable_epic` index and the `sync_run` partial index are present.
   - `jira_id bigint UNIQUE` is on every table listed in 5.2, and `person.account_id` is unique.
   - `person.pod_id` has no foreign key.
   - `work_item` has foreign keys only on `pod_id`, `hub_id` and `sprint_id`.
2. **The contract test.**
   - It uses `toStrictEqual` against the generator's output, with no sorting, no JSON round trip and no clone on the expected side, for both books (`lib/db/contract.test.ts:40-48`).
   - `DbSource` reads only the database inside a repeatable-read transaction. It has no cache and does not regenerate data.
   - The only normalisation is timestamp text to ISO, which section 5.6 asks for. It handles `+00`, `+01` and `+05:30` offsets.
3. **Enums.**
   - The compile-time check fails in both directions. I proved this with a scratch file: a missing value and an extra value each give TS2344.
   - The `pg_enum` test compares names and labels, in order, for all 38 enums.
   - A test confirms that `ALL_ENUMS` covers every exported `pgEnum`.
4. **Constraints, soft delete and idempotence.**
   - Each check refuses a violating row, by constraint name, inside a transaction that is rolled back, and accepts a valid row.
   - The soft-delete test does what 9.3 says.
   - The idempotent-writer test compares row counts for every `core` and `sync` table after writing twice.
5. **Dates and numbers.** `date` columns use string mode. `timestamptz` values come back as `.sssZ` ISO strings. `governance` and `conditions` are omitted when null, and nullable fields come back as `null`.
6. **The writer.** It runs in one transaction. Inserts are batched at 500 rows, capped at 60,000 parameters. It does not mutate its input, which the test checks with `structuredClone`.
7. **Skipping and cross-platform.** The tests skip cleanly without `DATABASE_URL`, but see M1 for the message. `test:db` spawns `process.execPath` with `vitest.mjs`, so it has no shell syntax and works on Windows, macOS and Linux.
8. **CI.**
   - Triggers, `working-directory`, Node 22 and `npm ci` are correct, and the steps run in the order the packet asks.
   - The `postgres:16` service container maps `5432:5432` and has a `pg_isready` health check. Postgres is installed but stopped on `ubuntu-latest`, so the port is free.
   - `DI_DB_PORT` plays no part in CI.
   - The lockfile has `@esbuild/linux-x64` entries.
9. **Public-repo hygiene.**
   - No personal names, real hostnames or personal paths appear in any changed file.
   - The only credentials are the local or CI `di`/`di`, and comments label them as throwaway.
   - In the lockfile diff, all 375 `resolved` URLs point to `registry.npmjs.org`.

## The build report's deviations

1. **Overridable compose port: accept.** The default is still 55432. See L1 for the remaining gap.
2. **`evidence.source_system`: accept.** It is needed because `source` is the row-provenance column. Phase 2's normaliser must write `sourceSystem`, not `source`.
3. **Enums in `core`: accept.** `sync` depending on `core` types is fine, and the `pg_enum` test reads `core`.
4. **No foreign key on `work_item.owner_id`: accept.** See question 1.
5. **Extra foreign keys and constraints: accept.** The composite foreign keys to `pdlc_stage_state` and the per-parent position uniques all hold on the data and only add safety. Record `investment_request.jira_id` too (L2).
6. **Advisory lock: accept for phase 1.** It keeps `vitest.config.ts` unchanged. Move it into a shared helper in phase 2 (L6).
7. **Skip message: accept the mechanism, fix the visibility** (M1).
8. **Lockfile churn: accept.** I compared it with `HEAD`: no package removed, no version changed, and 101 entries added, all dev-only transitive dependencies of `drizzle-kit`. The large diff is only npm re-sorting.

## Answers to the open questions

1. **Should `work_item.owner_id` have no foreign key? Yes.** It is the Epic owner as typed into a Jira user field, and rule R8 exists to compare it with the book of record. Section 5.7 says such references have no foreign key, and the test in `constraints.test.ts` pins that.
2. **Should a stage's `evidenceIds` drop soft-deleted evidence? Not in phase 1; decide in packet 2.3, and I recommend filtering.** The rule I suggest: where the schema has a foreign key, the model guarantees the reference, so `DbSource` should drop child references to soft-deleted targets. That means inner-joining live evidence, people and outcomes for `evidenceIds`, `memberIds`, `outcomeIds` and the like. Where there is no foreign key (the R9 and R14 references), keep the dangling value. Changing this means changing the soft-delete test's expectation, so it belongs in the packet that introduces reconcile.
3. **Should the default port stay 55432? Yes.** Windows' excluded port ranges are assigned dynamically and differ between machines, so no fixed high port is safe everywhere. Keep 55432 as the packet says, and make the override drive everything (L1): add `DI_DB_PORT=55432` to `.env.example`, and build the default URL in `scripts/db.mjs` and `drizzle.config.ts` from `DI_DB_PORT`.

## What I ran

Everything ran from `prototypes/delivery-intelligence`, against the running container on port 54329.

| Command | Result |
|---|---|
| `DATABASE_URL=… npm run test:db` | 3 files, 55 tests passed (12.8 s) |
| `vitest run lib/db` with no `DATABASE_URL` | 1 passed, 2 skipped; 39 passed, 16 skipped; **no skip message shown** |
| `vitest run lib/db/contract.test.ts` with no `DATABASE_URL` | message shown; 6 skipped |
| `npm test` with no `DATABASE_URL` | 46 files passed, 2 skipped; 733 passed, 16 skipped (now includes `lib/sync`); **no skip message** |
| `npx drizzle-kit generate` | `No schema changes, nothing to migrate` |
| `tsc` on a scratch file using the `Same`/`check` helper | missing value and extra value each give TS2344 |
| SQL over the seeded book | coverage gaps listed in L3; session TimeZone is `Etc/UTC`; Postgres 16.13 |
| Scratch round trip of a changed book (agent and system actors, work-product `ref`, `returned` decision, `agentRunIds`, no governance, governance with nulls, fractional points, empty labels) | strictly equal; I re-seeded the default book afterwards |
| Lockfile compared with `HEAD` | 0 removed, 0 version changes, 101 added; all from `registry.npmjs.org` |
| Grep for `lib/db` imports outside `lib/db` | only `drizzle.config.ts` and `scripts/db.mjs` |
| Grep for names, paths and secrets in the changed files | none |
