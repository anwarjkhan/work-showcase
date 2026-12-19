# Work packet 3.1: the app reads the database

| | |
|---|---|
| Phase | 3, App reads the database |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet (`claude-sonnet-5-5`). The phase plan gives all of it to Sonnet; the design below is fixed |
| Review | A fresh Opus instance that did not build it |
| App folder | `prototypes/delivery-intelligence` (paths are relative to it unless they start with `/`) |
| Depends on | Phase 1 passed review (`DbSource`, `writePortfolio`, `db:seed`) |
| Gate | The whole browser suite passes with `DATA_SOURCE=synthetic` and with `DATA_SOURCE=db` |

## 1. Goal

The app can be built from Postgres instead of the generator, with no change to any screen:

1. `DataSource.load()` becomes async.
2. A `DATA_SOURCE` switch (`synthetic` or `db`) picks the source at build time.
3. A real clock is available beside the fixed demo clock. `APP_CLOCK` (`demo` or `real`) picks it.
4. A build-time snapshot. The app is a static export with no server, so in `db` mode a script reads the database before `next build` and bundles the result. The browser never talks to Postgres.

## 2. The design (fixed)

### 2.1 Two layers

| Layer | Sync or async | Who uses it | Implementations |
|---|---|---|---|
| `DataSource` (`lib/data/source.ts`) | Async: `load(): Promise<PortfolioData>`, `loadFunction?(id): Promise<PortfolioData>` | Build-time code only: the snapshot script and tests | `SyntheticSource`, `DbSource` (phase 1's class, now declared `implements DataSource`) |
| `PortfolioBundle` (`lib/data/bundle.ts`) | Sync | The store, the pages' `generateStaticParams`, everything in the browser | One per build, picked by an alias |

```ts
// lib/data/bundle.ts
export interface PortfolioBundle {
  readonly sourceId: 'synthetic' | 'db';
  readonly label: string;               // "Synthetic portfolio (seeded)" or "Postgres snapshot"
  readonly data: PortfolioData;
  readonly loadable: readonly string[]; // [] in db mode: the snapshot holds everything
  loadFunction?(functionId: string): PortfolioData;
}
export function getBundle(): PortfolioBundle;   // imports the alias `@di/portfolio-bundle`
```

- **Synthetic mode.** The alias points at `lib/data/bundle-synthetic.ts`. It does exactly what `SyntheticSource` does today, synchronously, in the browser: generate on first use, then cache, with `loadFunction` for the loadable functions. Behaviour and bundle size do not change.
- **Database mode.** The alias points at `.snapshot/bundle.ts`, which the snapshot script writes. It holds the data as a JSON string passed to `JSON.parse` (faster than an object literal for large data) and `loadable: []`.
- **The alias** follows the existing pattern in `scripts/terminology-alias.mjs`. A new `scripts/data-source-alias.mjs` exports `PORTFOLIO_BUNDLE_ALIAS` and `portfolioBundleFile(rootDir)`:
  - `DATA_SOURCE=db` resolves to `.snapshot/bundle.ts`. The build fails with a clear message if that file is missing.
  - Anything else resolves to the synthetic file.
  - An unknown `DATA_SOURCE` value fails the build, naming the allowed values.
- **Who uses the alias.** `next.config.ts` uses it for Turbopack and webpack. `vitest.config.ts` always resolves to synthetic: unit tests never depend on a snapshot. `tsconfig.json` maps the alias to the synthetic file, so `typecheck` works with no snapshot.

### 2.2 The snapshot script

`scripts/snapshot.mjs` (run through `scripts/ts-loader.mjs`, as `scripts/db.mjs` does):

1. Load `.env` when present, as `scripts/db.mjs` does.
2. Read through `createDb()` and `new DbSource(db).load()`.
3. Write `.snapshot/bundle.ts`, plus `.snapshot/meta.json` holding the source id, `generatedAt`, the record counts per array, and the snapshot's freshness.
4. Close the pool and print one line: the counts and the freshness.
5. If the database is unreachable, empty, or `DbSource` refuses it, exit non-zero with the reason. Never write a half snapshot: write to a temporary file, then rename.

`scripts/next.mjs build` runs it first when `DATA_SOURCE=db`, so `npm run build` stays the one command. `DATA_SOURCE` is read from the environment or from `.env`; Next loads `.env` itself, but the snapshot runs before Next, so the script loads it too.

Add `.snapshot/` to `.gitignore`. In `db` mode the snapshot, and so `out/`, can hold real Jira data once phase 2 loads it. Say in the README that a `db` build's `out/` must only be served behind access control and never committed.

### 2.3 The store

- **The store reads the bundle.** `createDemoStore(bundle: PortfolioBundle = getBundle(), clock?: AppClock)` takes the bundle instead of a `DataSource`. `bundle.data` replaces `source.load()`, and `bundle.loadFunction` / `bundle.loadable` replace the source's.
- **No other store logic changes.** Every action, the audit trail and reset behave as before.
- **Call sites.** Tests that pass a source switch to a bundle. Add a test helper `syntheticBundle(seed?)` in `lib/data/bundle-synthetic.ts` for them. These call-site updates are the mechanical part of this phase.
- **Static params.** `deliverableStaticParams()` moves to `lib/data/bundle.ts` and reads the bundle: loaded deliverables plus any loadable function's deliverables, as now. The two pages update their import.
- **`getDataSource()` is removed.** Nothing in the browser needs it. `SyntheticSource` stays, async, for the snapshot script's tests and for symmetry with `DbSource`.

### 2.4 The clock

```ts
// lib/config/clock.ts
export type ClockMode = 'demo' | 'real';
export interface AppClock extends DemoClock { readonly mode: ClockMode }
export const DEMO_CLOCK: AppClock;                  // today's DEMO_CLOCK plus mode 'demo'
export function realClock(at: Date, timeZone = 'UTC'): AppClock; // the only place a Date becomes a clock
export function clockMode(): ClockMode;              // from APP_CLOCK, baked in at build time
```

- **Default.** `APP_CLOCK` defaults to `demo` when `DATA_SOURCE` is `synthetic`, and to `real` when it is `db`. Setting it overrides the default, which is how the database browser run keeps the demo clock (section 3).
- **How the value reaches the browser.** Pass both values to the browser through `next.config.ts` `env` (`DATA_SOURCE`, `APP_CLOCK`). Do not use `NEXT_PUBLIC_`-prefixed copies elsewhere.
- **Hydration.**
  - The static HTML is rendered at build time, so its first render must not depend on when someone opens the page.
  - In `real` mode the store starts on `realClock(new Date(bundle.data.meta.generatedAt))`, which is the same on the server and in the browser.
  - The provider then switches to `realClock(new Date())` in an effect after mount, and again every 5 minutes while the page is open, but only when the minute has changed. The engine recomputes, as it already does when the clock changes. Add a `setClock` method to the store if it has none, and keep it out of the audit trail (it is not a user action).
- **Time stamps.**
  - In `demo` mode the store's time stamps stay deterministic, as now (`clock.now` plus one minute per call).
  - In `real` mode they are the real time at the call.
  - The rule "never call `new Date()` for business logic" still holds: the only new `new Date()` calls are in the provider effect and `realClock`, each with a comment.
- **What shows the clock.**
  - Screens that print "as at <date>" take it from the store's clock. No text change is needed in `demo` mode.
  - The About page and the sidebar footer show the bundle's `label`, and in `real` mode the snapshot's `generatedAt` as "data as of".

### 2.5 What does not change

- **Screens.** No screen, engine, agent or slide file changes beyond the import of `deliverableStaticParams` and reading the bundle label.
- **Data in `db` mode.** A database seeded from the synthetic book gives byte-identical `PortfolioData`, the phase 1 contract. So in `db` mode with `APP_CLOCK=demo` every screen must render exactly as in synthetic mode, including the "Synthetic data" notes: `meta.sourceKind` is still `synthetic`, because that is the truth about the data.
- **What the browser bundle never holds.** `pg`, `drizzle-orm` and anything from `lib/db` or `lib/sync`. A test checks the built `out/_next` JavaScript holds none of them (search for `pg-protocol` and `drizzle-orm`).

## 3. Running the browser suite against both sources

- **`playwright.config.ts`.**
  - Pick the port from `DATA_SOURCE`: 4173 for synthetic, 4174 for db. Otherwise `reuseExistingServer` could quietly serve the other build.
  - The build command already inherits the environment.
- **New scripts in `package.json`:**
  - `snapshot`: `node scripts/snapshot.mjs`.
  - `e2e:db`: a `.mjs` runner. It sets `DATA_SOURCE=db` and `APP_CLOCK=demo`, runs `db:seed` (which migrates and writes the default synthetic book), then `playwright test --trace off`. Write it as a `.mjs` script, not `VAR=x` syntax, so it works on Windows.
  - **The database address.** Every script takes the address from `DATABASE_URL` (environment or `.env`), never a hard-coded port. Some Windows machines reserve the default port 55432, and there compose runs on `DI_DB_PORT` with a matching `DATABASE_URL` (phase 1 build report, deviation 1).
- **The gate.**
  - `npm run e2e` passes, and so does `npm run db:up && npm run e2e:db`, with the same test count and no test skipped or changed to pass in one mode only.
  - If a test needs to differ by source, stop and say why in the build report.
- **CI.** Not changed in this packet: the browser suite is still local, because this project never runs `playwright install`. Record the two local runs in the build report.

## 4. Files you may touch

Create:

- `lib/data/bundle.ts`, `lib/data/bundle-synthetic.ts`, and `lib/data/bundle.test.ts`.
- `scripts/data-source-alias.mjs`, `scripts/snapshot.mjs`, and `scripts/e2e-db.mjs`.
- `lib/store/clock.test.ts`, a jsdom test of the provider's switch to the real clock using fake timers.
- `/delivery/phase-3/build-report-3.1.md`.

Edit:

- `lib/data/source.ts` (async; remove `getDataSource`, `deliverableStaticParams` and `JiraSourceOptions`) and `lib/db/source.ts` (`implements DataSource` only).
- `lib/config/clock.ts`, `lib/store/store.ts` and `lib/store/provider.tsx`.
- `app/deliverables/[id]/page.tsx` and `app/lifecycle/[id]/page.tsx` (one import each).
- `components/about/AboutScreen.tsx` and `components/shell/SideNav.tsx` (source label and "data as of" only).
- `next.config.ts`, `vitest.config.ts`, `tsconfig.json`, `playwright.config.ts`, and `scripts/next.mjs` (run the snapshot first in db mode).
- `package.json` (scripts only), `.gitignore` (`.snapshot/`), and `.env.example`. Only append `DATA_SOURCE=synthetic` and `APP_CLOCK=` with a comment; do not reorder what is there.
- `README.md`: a "Data source and clock" subsection next to the phase 1 database subsection.
- The existing test files that call `createDemoStore(source)` or `getDataSource()` (the mechanical call-site updates), and `lib/data/load-function.test.ts`.

Do not touch anything else. If you believe another file must change, stop and say so in the build report.

## 5. Tests

1. **Bundle.** The synthetic bundle equals `createSyntheticPortfolio(DEFAULT_SEED)`, and its `loadFunction` matches today's results for every loadable function. The existing `load-function.test.ts` keeps passing.
2. **Alias.** `portfolioBundleFile` picks synthetic when unset, picks synthetic for `synthetic`, picks the snapshot for `db`, throws on an unknown value, and throws a clear message for `db` with no snapshot file.
3. **Snapshot** (database; skipped without `DATABASE_URL`).
   - Seed the default book, run the snapshot writer's function (export it from a `lib/data/snapshot-writer.ts` if that makes it testable; add that file to the list and say so), and import the written bundle. Its `data` `toStrictEqual`s the synthetic book.
   - On an empty database it exits with a clear error and writes nothing.
4. **Clock.**
   - `realClock` gives the right `today` around UTC midnight, and in a non-UTC time zone.
   - The store's time stamps are deterministic in `demo` mode and real in `real` mode.
   - The provider swaps to the real clock after mount and ticks on the 5-minute interval (fake timers).
5. **Unchanged behaviour.** The whole existing unit suite passes. The unit test count only grows.

## 6. Definition of done

- `npm test`, `npm run typecheck`, `npm run lint` and `npm run build` pass with no database and no `.snapshot/`.
- `npm run e2e` passes (synthetic).
- `npm run db:up && npm run e2e:db` passes with the same test count.
- `DATA_SOURCE=db npm run build` with the database stopped fails with a clear message and no partial `out/`.
- The built JavaScript holds no `pg` or Drizzle code in either mode.
- No file in `app/`, `components/`, `lib/store`, `lib/engine`, `lib/agents` or `lib/slides` imports `lib/db` or `lib/sync`.
- `/delivery/phase-3/build-report-3.1.md` written: what was built, every call site changed, any deviation and why, open questions, the commands run and their results (both browser runs with their test counts).
- Do not commit or push.

## 7. Left for later, on purpose

- **Screens for missing data.** Phase 2 lets real Jira and PTS data hold nulls the types do not allow, and `DbSource` refuses them. How screens show a deliverable with no reported RAG, risk tier or pod is a design decision. It needs its own packet, after the sandbox load shows how often each gap happens.
- **Refreshing without a rebuild.** A `db` build is a snapshot. Fresh data means a new build. A scheduled rebuild after each sync, or a small read API, is platform work for phase 5.
