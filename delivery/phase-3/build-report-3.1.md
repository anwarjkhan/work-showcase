# Build report: work packet 3.1, the app reads the database

Builder: Sonnet (`claude-sonnet-5-5`). Nothing committed or pushed. **Status: gate passes.** `npm run e2e` 210 of 210 and `npm run e2e:db` 210 of 210, no test edited or skipped. The first db run had 4 failures (the Treasury loading tests); the "Treasury blocker" section says how they were resolved.

Paths are relative to `prototypes/delivery-intelligence` unless they start with `/`.

## What was built

- `lib/data/bundle.ts` (`PortfolioBundle`, `getBundle()`, `deliverableStaticParams()`), `lib/data/bundle-synthetic.ts` (`syntheticBundle(seed?)`, and the `bundle` the alias resolves to), `lib/data/snapshot-writer.ts` (`writeSnapshot`, `snapshotMeta`, `snapshotModule`; added to the list as the packet allows).
- `lib/data/source.ts`: `DataSource` is async, `SyntheticSource` is exported and async (built on `syntheticBundle`). `getDataSource`, `deliverableStaticParams` and `JiraSourceOptions` removed.
- `lib/db/source.ts`: `DbSource implements DataSource`; header comment updated.
- `lib/config/clock.ts`: `ClockMode`, `AppClock`, `DEMO_CLOCK: AppClock` (mode `demo`), `realClock(at, timeZone)`, `clockMode()`.
- `lib/store/store.ts`: `createDemoStore(bundle = getBundle(), clock?)`. New `clockMode` and `setClock` on the store API (not audited). Time stamps stay deterministic in `demo` mode and use real time in `real` mode. `reset()` keeps a real clock's current value.
- `lib/store/provider.tsx`: in `real` mode moves the clock to the present after mount, then every 5 minutes (`CLOCK_TICK_MS`), only when the minute changed.
- `scripts/data-source-alias.mjs` (+ `.d.mts` typings), `scripts/snapshot.mjs`, `scripts/e2e-db.mjs`; `scripts/next.mjs` runs the snapshot first for `build` when `DATA_SOURCE=db`.
- `next.config.ts` (alias for Turbopack and webpack, `env: { DATA_SOURCE, APP_CLOCK }`), `vitest.config.ts` (always synthetic), `tsconfig.json` (alias to the synthetic file), `playwright.config.ts` (port 4174 for db).
- `package.json` scripts `snapshot`, `e2e:db`; `.gitignore` `.snapshot/`; `.env.example` appended; README subsection "Data source and clock" (with the access-control warning).
- Components: `AboutScreen.tsx` (bundle label for a db bundle, "data as of" in real mode) and `SideNav.tsx` (bundle label for a db bundle, a "Data as of" row in real mode). In synthetic mode the text is unchanged.
- Tests: `lib/data/bundle.test.ts` (bundle, alias, built-JS check, snapshot writer against the database, skipped without `DATABASE_URL`), `lib/store/clock.test.ts` (realClock, time stamps, setClock, provider with fake timers).

## Call sites changed

- `getDataSource()` and `deliverableStaticParams` from `source`: `app/deliverables/[id]/page.tsx`, `app/lifecycle/[id]/page.tsx` (import now `@/lib/data/bundle`), `lib/data/load-function.test.ts` (now `syntheticBundle()`, `createDemoStore(syntheticBundle())`).
- `createDemoStore(source)`: only `load-function.test.ts` passed a source. Every other call (`createDemoStore()` in about 15 test files, `e2e/roles.spec.ts`, `scripts/slides.mjs`, the provider) uses the default and needed no edit.
- `lib/agents/agents.test.ts` line 19: `clock: DemoClock = DEMO_CLOCK` (see deviation 2).

## Deviations

1. **`scripts/ts-loader.mjs` edited** (not on the list): the loader now resolves `@di/portfolio-bundle` to the synthetic file. Without it `scripts/slides.mjs` and `scripts/snapshot.mjs` cannot import the store or the writer in plain Node. Scripts always read the synthetic bundle.
2. **`lib/agents/agents.test.ts` edited** (not on the list): a helper's default parameter inferred `AppClock` from `DEMO_CLOCK`, so passing a plain `DemoClock` failed typecheck. One type annotation, no behaviour change.
3. **`scripts/data-source-alias.d.mts` added** (not on the list): `next.config.ts` imports the `.mjs` and needs the typings, as `terminology-alias.d.mts` does.
4. **`DataSource.kind` removed.** It could not stay synchronous with an async `load()`, and `DbSource` has none. Nothing used it.
5. **`new Date(Date.now())` in the store's real-mode `now()`**, with a comment. Real time stamps need a wall-clock read; it is outside business logic. The provider effect is the other wall-clock read.
6. **Alias test uses `lib/store/clock.test.ts` without JSX** (`createElement`), because the packet names a `.ts` file.
7. In `db` mode the footer and About page show the bundle label ("Postgres snapshot") instead of "Synthetic", so the text differs from the synthetic run there. No test checks it.
8. `merge.ts` and `AboutScreen.tsx` (sample text) were also edited, on the coordinator's instruction.

## Treasury blocker (resolved: functions held for loading on request)

First db run: 206 of 210, the 4 failures being the two B14 Treasury tests in `e2e/portfolio-switcher.spec.ts` in both projects, because a db bundle had `loadable: []`. Resolution, as decided by the coordinator:

- `lib/data/merge.ts`: `splitFunctions(full, functionIds)` returns `{ base, slices }`. Membership cascades from the portfolios whose `functionId` is listed: investment requests, PM nodes, deliverables, then outcomes, criteria, work items (by deliverable, Epic key or outcome), evidence, RAID, dependencies (either end), milestones and PDLC runs. A reference record (hub, pod, person, agent identity, sprint) goes with a function only when no record outside it mentions its id. Order is preserved; nothing is special-cased for Treasury.
- Meta: each slice has the full book's meta (as `portfolioDifference` gives). The base has the full book's meta with each freshness `recordCount` reduced by the records removed from that system (portfolio-system: deliverables, PM nodes, requests; work-tracker: work items and RAID; other systems: their evidence). The proof test shows this equals the default book's meta exactly.
- Proof test (`lib/data/bundle.test.ts`): for every id in `SYNTHETIC_LOADABLE_FUNCTIONS`, `splitFunctions(createSyntheticPortfolio(DEFAULT_SEED, { functions: [f] }), [f])` gives a base that `toStrictEqual`s the default book and a slice that `toStrictEqual`s `syntheticBundle().loadFunction(f)`. It passed first time.
- `scripts/snapshot.mjs` takes `--on-request a,b` or `SNAPSHOT_ON_REQUEST` (default none). `writeSnapshot(source, dir, onRequest)` splits; `bundle.ts` holds `data` = base, `loadable` = the ids and a `loadFunction` that returns the slice (same "cannot load" message as the synthetic one). `meta.json` records `onRequest`; the one-line output ends with `on request: ...`.
- `scripts/e2e-db.mjs` reads `SYNTHETIC_LOADABLE_FUNCTIONS` (through the TS loader), seeds with `--functions` set to them and sets `SNAPSHOT_ON_REQUEST` to the same ids. Result: 30 deliverables seeded, the app holds 26 and offers Treasury, as the synthetic build does.
- `AboutScreen.tsx` "Plugging in" code sample updated (text only) to the async `DataSource` and snapshot design. Also removed the `/* eslint-disable */` header from generated snapshots (lint passes with a snapshot present).
- Two more tests in `bundle.test.ts` (slice held back by the writer, and `splitFunctions` with no or unknown ids).

## Commands and results

Database on port 54329 (`DI_DB_PORT=54329`, `DATABASE_URL=postgres://di:di@localhost:54329/delivery_intel_dev`).

| Command | Result |
|---|---|
| `npm test`, no database | 48 files passed, 2 skipped; 754 tests passed, 19 skipped (773) |
| `npm test`, with `DATABASE_URL` | 50 files, 773 tests passed, none skipped |
| `npm run typecheck` | passes |
| `npm run lint` | passes |
| `npm run build`, no database, no `.snapshot/` | passes; `grep -rlE "pg-protocol\|drizzle-orm" out/_next` finds nothing |
| `DATA_SOURCE=db npm run build`, database address unreachable | stops with "snapshot: connect ECONNREFUSED ... Build stopped: the database snapshot failed, so nothing was built."; Next never starts, nothing in `.snapshot/` written. An older `out/` from a previous build is left as it was |
| `DATA_SOURCE=mysql npm run build` | fails: `DATA_SOURCE must be one of "synthetic", "db" (got "mysql")` |
| `npm run snapshot` | one line: counts per array and freshness |
| `npm run e2e` (synthetic) | 210 passed (2.0 min) |
| `npm run e2e:db` | 210 passed (2.0 min), no test edited or skipped; `out/_next` has no `pg-protocol` or `drizzle-orm` |

I did not run `npm run db:down`.

## Fixes after review

Review: `review-3.1.md` (pass with notes). Fixed in the working tree, nothing committed:

- **M1.** `vitest.config.ts` pins `test.env` to `DATA_SOURCE: ''` and `APP_CLOCK: ''`. Proof: `DATA_SOURCE=db APP_CLOCK=real npx vitest run` gives 758 passed, 19 skipped, the same as a plain run (the review saw 8 failures before).
- **M2.** `writeSnapshot` refuses, writing nothing: an `--on-request` id with no portfolio in the database (the message names it and lists the functions present), and holding back the function that owns `meta.heroDeliverableId` or `meta.workflowDeliverableId` (the message names the deliverable). Tests in `lib/data/bundle.test.ts` (they use an in-memory source, so they run without a database).
- **L1.** `splitFunctions` tests on a hand-made book (the synthetic book with Treasury, plus edits): a hub, pod and person used only by Treasury go to its slice; a person also used by a base work item stays in the base; every record is in exactly one place. Decision on dependencies: a dependency goes with a function only when both ends are held-back deliverables; one from a base deliverable into a held-back one stays in the base and its reference dangles until the function loads (code comment says so). This changes the earlier cascade, which gave such a dependency to the slice; the Treasury proof test is unaffected.
- **L2.** The freshness `recordCount` adjustment is floored at zero, with a comment that it follows the generator's counting rule.
- **L6.** The db bundle's error now reads `This snapshot cannot load "<id>".`
- **L8, L9.** README: "except the source label in the sidebar and the About page"; `--on-request` and `SNAPSHOT_ON_REQUEST` documented; a note that the database tests reseed (and sometimes empty) the database `DATABASE_URL` names.
- Left as they are, as instructed: rename atomicity (L3), stale `.snapshot` with a direct `next dev` (L4), Playwright port from `.env` (L5), UTC-only real clock (L7).

Results after the fixes (database on port 54329): `npm test` without a database 758 passed, 19 skipped; with the database 777 passed; typecheck, lint and build pass; `npm run e2e:db` 210 passed. `npm run e2e` was not re-run (synthetic path unchanged).

## Open questions

1. A stray `D:	mp_e2e.log` (my mistaken log path) is at the drive root; the safety check blocked deleting it. Raised by the coordinator with the user.
2. Product decision recorded by the review (L7): the real clock is UTC only; no build setting exists for a time zone.
