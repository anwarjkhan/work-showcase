# Review: work packet 3.1, the app reads the database

Reviewer: a fresh Opus instance that did not build it. Reviewed commit `eacba28` against `packet-3.1-app-reads-database.md` and `build-report-3.1.md`. No file changed except this one. Paths are relative to `prototypes/delivery-intelligence` unless they start with `/`.

## Verdict: PASS WITH NOTES

The gate holds: the orchestrator ran both browser suites at 210/210, and the unit suite, typecheck and lint pass again here. The two layers are clean. Synthetic behaviour is unchanged. `splitFunctions` is general, deterministic and order-preserving, and its proof test is sound for what it covers. No finding breaks the gate or the definition of done. The notes below should be fixed before phase 3 is closed or before a real-data build, and the first one is the most important.

## Findings, by severity

### Medium

**M1. Unit tests are not isolated from `DATA_SOURCE` / `APP_CLOCK` in the shell.** `vitest.config.ts:13-17` pins the bundle alias to synthetic, but `clockMode()` (`lib/config/clock.ts`) and `portfolioBundleFile`'s default parameter (`scripts/data-source-alias.mjs:58`) still read `process.env`. Scenario: someone runs `export DATA_SOURCE=db` to try the README's `DATA_SOURCE=db npm run build`, then runs `npm test` in the same shell, or CI sets `DATA_SOURCE=db` at job level. `createDemoStore()` then defaults to a real clock, so store time stamps are wall-clock. I reproduced it: `DATA_SOURCE=db npx vitest run` gives **8 failed / 746 passed** in `store.test.ts` (reset restores timestamps), `governance-mode.test.ts`, `workflow.test.ts`, `components/agents/model.test.ts`, `clock.test.ts` (3) and `bundle.test.ts`. The `bundle.test.ts` alias test fails for its own reason: it passes `undefined` explicitly, and that triggers the default `process.env.DATA_SOURCE`. The packet says unit tests "always resolve to synthetic", and that holds only for the bundle, not the clock. Fix: set `test.env: { DATA_SOURCE: '', APP_CLOCK: '' }` in `vitest.config.ts`.

**M2. `splitFunctions` cannot check that the held-back data is consistent, and nothing guards the inputs** (`lib/data/merge.ts`, `scripts/snapshot.mjs:34`):
- (a) **Hero or workflow deliverable held back.** Nothing stops `--on-request` naming the function that holds `meta.heroDeliverableId` or `workflowDeliverableId`. The base meta still points at them. My probe moved the hero into Treasury, and `base.deliverables` no longer held it. The hero and workflow screens and the guided demo would then point at a missing deliverable.
- (b) **Unknown or empty function ids are accepted silently.** `--on-request treasury,nowhere` wrote `loadable: ["treasury","nowhere"]` with an empty `nowhere` slice. For a configured function with no data, such as `services`, the switcher would offer it, `store.loadFunction` merges nothing and returns true, and the action reports success and switches scope to an empty function.
- Fix: the writer should refuse an id that owns no portfolio, and refuse to hold back the hero or workflow deliverable.

### Low

**L1. The reference-record path is never exercised by the proof test.** The Treasury slice holds 0 hubs, pods, people, agent identities and sprints (probe), so the candidate and fixed-point logic (`merge.ts:108-128`) is untested. Probes with fabricated data behave correctly:
- A person used only by Treasury moves to the slice.
- A person also named by a base pod's `leadId` stays in the base.
- No base record refers to a slice id.

Two cases stay open:
- **Dependency between two held-back functions.** `merge.ts:102` gives it to the first function listed. That function's slice then refers to a deliverable in another unloaded slice, which is a dangling reference until both are loaded.
- **Candidate reference that names another function's candidate.** For example, a person held with f1 whose pod is held with f2.

Both need two or more held-back functions, and only Treasury exists today. Neither shows with the defaults. References from code or config, such as `PRESENTER_PERSON_ID` in `lib/config/story.ts`, are not in the pool either. The presenter is in the base today (probe), but nothing guarantees it. A unit test with a fabricated reference record would lock this down.

**L2. The freshness `recordCount` adjustment is correct by construction, not by coincidence, but only for synthetic data.** `merge.ts:145` copies the generator's formula exactly (`lib/data/synthetic/index.ts:78-83`): portfolio-system = deliverables + PM nodes + requests, work-tracker = work items + RAID, other systems = evidence by source. So the proof test's exact match is real. On a real database, `recordCount` will be whatever the phase 2 sync records (nothing in `lib/sync` writes it yet). Subtracting by the generator's rule can then misstate it, and there is no clamp at 0. This is acceptable while `onRequest` defaults to none for real data; the docstring should say so.

**L3. The snapshot pair is not swapped atomically** (`lib/data/snapshot-writer.ts:71-74`). Each file is written to a temporary file and renamed, so neither is ever half-written. But the two renames run one after the other: if the second fails, a new `bundle.ts` sits beside the old `meta.json`. The fixed `.tmp` names also collide if two snapshots run at once. Harmless in practice.

**L4. A stale snapshot stays after a failed refresh.** Confirmed: a failed `npm run snapshot` (empty database) left the earlier `.snapshot/` in place. `npm run build` stops, which is correct. A direct `next build` or `next dev` with `DATA_SOURCE=db` bypasses `scripts/next.mjs` and bundles the stale snapshot with no warning. The README could say so.

**L5. The Playwright port ignores `.env`** (`playwright.config.ts:8`). The port is chosen from `process.env.DATA_SOURCE` only, but the build (`scripts/next.mjs`) also reads `.env`. Scenario: `DATA_SOURCE=db` is set in `.env` and `npm run e2e` runs. The db build is served on 4173, and with `reuseExistingServer` a synthetic server already on 4173 is reused, or the reverse. That is the case the port split was meant to prevent. `npm run e2e:db` is unaffected, because it sets the variable in the process environment.

**L6. Wrong error text in a db snapshot.** `snapshot-writer.ts:49`: the db bundle's `loadFunction` throws "The synthetic source cannot load…". The user-facing action message is separate (`actions.ts:669`), so only the thrown error is wrong, but it should name the snapshot.

**L7. The real clock is always UTC.** `provider.tsx:38` keeps `current.timeZone`, which starts as `'UTC'`, so `today` is the UTC date. A UK user at 00:30 BST sees yesterday. This matches the packet's `realClock(at, timeZone = 'UTC')`, but no build setting exists for a zone. It is a product decision to record.

**L8. Test writes empty the shared development database.** The `bundle.test.ts` "empty database" test deletes `sync.snapshot` and `sync.sync_run` in whatever database `DATABASE_URL` names, as `lib/db/contract.test.ts` already does. After `npm test` with a database, `DATA_SOURCE=db npm run build` fails with "sync.snapshot is empty" until `db:seed`. I hit this. The message is clear, but the README should say tests reset the database.

**L9. The README and build report are slightly inaccurate.**
- README line 153 says a `db` build with `APP_CLOCK=demo` "renders every screen as the synthetic build does". The footer and About page show "Postgres snapshot" (deviation 7).
- The README does not mention `--on-request` / `SNAPSHOT_ON_REQUEST`.
- Build report open questions 1 and 2 are stale: the Treasury option was decided, and the About sample was updated.

## The nine checks

1. **Two layers: pass.**
   - No file in `app/`, `components/`, `lib/store`, `lib/engine`, `lib/agents`, `lib/slides`, `lib/config`, `bundle.ts`, `bundle-synthetic.ts` or `merge.ts` imports `lib/db`, `lib/sync`, `pg`, `drizzle-orm`, `source.ts` or `snapshot-writer.ts` (grep).
   - The alias is set in all five places: Turbopack (a project-relative path), webpack (an absolute path), vitest (synthetic), tsconfig (synthetic) and `ts-loader.mjs` (synthetic).
   - An unknown `DATA_SOURCE` or `APP_CLOCK`, and a missing snapshot, each fail with a clear message (alias tests plus the orchestrator's `mysql` run).
2. **Synthetic behaviour: pass.**
   - The store diff against `1004807` only replaces source with bundle. `setState`, actions, audit and counters are the same.
   - `reset()` gains one branch, which only fires when the clock was moved, and only real mode moves it.
   - SideNav and About text is identical when `sourceId` is `synthetic` and the clock is `demo`.
   - No e2e file changed. Test edits are mechanical: three call sites in `load-function.test.ts` and one type annotation in `agents.test.ts`. No assertion was weakened.
3. **`splitFunctions`: pass with notes (M2, L1, L2).**
   - No Treasury special case. It is deterministic (a probe on a structured clone gave identical JSON) and order-preserving (`filter`).
   - The proof test uses `toStrictEqual` both ways on raw generator output, with nothing normalised.
   - Reference attribution is conservative. A record moves only when exactly one held-back function uses it and nothing that stays in the base names it, repeated until nothing changes. A person shared by two functions, or by base and a function, stays in the base. A dependency between base and a function goes with the slice, and the base holds no dangling reference (probe: 0).
4. **Snapshot writer: pass with L3.**
   - Nothing is written unless the load succeeds.
   - Temporary files are renamed into place and cleaned up on error.
   - The embedded JSON is double-encoded, so it is a valid string literal. A probe with `"`, a backtick, `${}`, a backslash, U+2028/2029 and `</script>` round-tripped exactly.
   - `meta.json` holds counts after the split, freshness, and `onRequest`.
   - `.snapshot/` and `out/` are git-ignored (`git status --ignored` shows both as `!!`), and the generated file carries a "never commit" header.
5. **Clock: pass with L7.**
   - `realClock` is correct around UTC midnight and in Tokyo and Los Angeles.
   - The first render uses `generatedAt` on both server and client. The effect moves the clock after mount, and the tick fires only when the minute changes.
   - `setClock` does not audit, and does nothing for the same instant.
   - Demo time stamps are unchanged.
   - Wall-clock reads: `provider.tsx:36`, `store.ts:123` (deviation 5) and `realClock`'s caller. The `Date.now()` calls in `components/demo/*` were already there before this commit.
6. **Playwright and `e2e-db.mjs`: pass with L5.**
   - Ports are 4173 and 4174. `e2e-db.mjs` uses `process.execPath` and `spawnSync` with no shell, so it works on Windows.
   - The database address comes only from `DATABASE_URL` (in `e2e-db.mjs`, `snapshot.mjs`, and `db.mjs` seed).
7. **README and About: pass with L9.** The access-control warning is present and correct. The About "Plugging in" sample now matches the async design.
8. **Public-repo hygiene: pass.**
   - The commit holds no real data, no secrets and no local paths.
   - The build report names the local dev port, 54329, and the dev credentials from `docker-compose.yml`, which are already public. That is acceptable.
   - Two items are outside the commit: the untracked `Delivery Intelligence — Jira Cloud Data Model Spec.md` in the app folder, and a stray `D:/tmp_e2e.log` at the drive root, which still exists. The user should delete the log.
9. **Deviations:** judged below.

## Deviation judgements

| # | Deviation | Judgement |
|---|---|---|
| 1 | `scripts/ts-loader.mjs` resolves the alias to synthetic | Accepted. Needed, and scripts must not depend on a snapshot. |
| 2 | `agents.test.ts` type annotation | Accepted. Mechanical, no behaviour change. |
| 3 | `data-source-alias.d.mts` | Accepted. Follows the `terminology-alias.d.mts` pattern. |
| 4 | `DataSource.kind` removed | Accepted. Unused, and could not stay synchronous. |
| 5 | `new Date(Date.now())` in the store's real-mode `now()` | Accepted. Real time stamps need a wall-clock read. It is commented, only in real mode, and outside business logic. The packet's list of allowed reads should be amended. |
| 6 | `clock.test.ts` without JSX | Accepted. |
| 7 | db footer and About show "Postgres snapshot" | Accepted, since it is the truth about the build, but the README sentence needs correcting (L9). |
| 8 | `merge.ts` and the About sample edited on the coordinator's instruction | Accepted. The design was decided, and the implementation is reviewed above. |

## What I ran

| Command | Result |
|---|---|
| `DATABASE_URL=… npx vitest run` | 50 files, 773 passed |
| `npm run typecheck`, `npm run lint` | pass |
| `DATA_SOURCE=db npx vitest run` (no database) | **8 failed**, 746 passed, 19 skipped (M1) |
| `node scripts/snapshot.mjs` on the database the tests had emptied | exit 1, "DbSource: sync.snapshot is empty. Load a snapshot first (npm run db:seed)."; the earlier `.snapshot/` was untouched (L4, L8) |
| `node scripts/db.mjs seed --functions treasury`, then `snapshot.mjs --on-request treasury,nowhere` | succeeded; `loadable: ["treasury","nowhere"]` (M2b) |
| `snapshot.mjs --on-request treasury` | restored the snapshot as `e2e:db` leaves it; `on request: treasury` |
| Scratch probes (in the session scratchpad, not the repo) through `ts-loader` | see checks 3 and 4: deterministic, 0 reference records in the Treasury slice, shared person kept in the base, 0 base references to slice ids, hero held back is missing from the base, the embedded JSON escapes safely |
| `git status --short --ignored` | `.snapshot/` and `out/` ignored |

I did not re-run the browser suites. No finding depends on them.
