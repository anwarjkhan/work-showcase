# Phase 3 gate pack: the app reads the database

| | |
|---|---|
| Gate | All browser tests pass with both sources |
| Packet | `packet-3.1-app-reads-database.md` |
| Built by | Sonnet; build report `build-report-3.1.md` |
| Reviewed by | A fresh Opus instance; verdict in `review-3.1.md`: **PASS WITH NOTES** |
| Committed | `eacba28` (the build before review). The review fixes are in the working tree, not committed |
| Decision | **Approved** by the product owner, 19 December 2026 |

## The gate, and the evidence

All results below were run by the orchestrator after the review fixes, on 4 Dec 2026, with Postgres on port 54329.

| Claim | Evidence |
|---|---|
| Every browser test passes on synthetic data | `npm run e2e`: 210 passed |
| Every browser test passes on Postgres | `npm run e2e:db` seeds the database with the default book plus Treasury, snapshots it with Treasury held back for loading on request, builds with `DATA_SOURCE=db APP_CLOCK=demo`, and runs the suite: 210 passed. No test was edited or skipped to pass in one mode only |
| Unit suite | 777 passed with the database. With no database, 758 passed and 19 skipped. Setting `DATA_SOURCE=db APP_CLOCK=real` in the shell gives the same result as a clean shell |
| Typecheck, lint and build pass with no database | Pass |
| No database code reaches the browser | No `pg-protocol` or `drizzle-orm` in `out/_next` for either build. A unit test checks this whenever `out/` exists |
| A bad configuration fails clearly | `DATA_SOURCE=mysql` names the allowed values. An unreachable database stops the build before Next starts, and no snapshot is written |

## What phase 3 changed

- **Data source.**
  - `DataSource.load()` is async and is used only at build time.
  - The browser reads a `PortfolioBundle`, chosen by `DATA_SOURCE` through a build alias.
  - In `db` mode, `npm run build` first snapshots Postgres into `.snapshot/` (git-ignored).
- **Holding a function back.** A function can be held back in the snapshot and loaded on request, as the synthetic source does with Treasury. It is off by default, so real data loads everything. The proof test splits the Treasury book and gets back exactly the default book plus exactly the synthetic Treasury slice.
- **Clock.** `APP_CLOCK=demo|real`.
  - **Real mode:** the page first renders at the snapshot's time, so the pre-built HTML is the same everywhere, then moves to the present after it loads.
  - **Demo mode:** behaves as before.

## Fixed after review

| Finding | Fix |
|---|---|
| M1: unit results depended on the shell's `DATA_SOURCE` and `APP_CLOCK` | Pinned in `vitest.config.ts` |
| M2: the snapshot accepted a held-back function the database does not have, and could hold back the function that owns the story deliverables | Both refused, with nothing written |
| L1: the logic that splits shared people, pods and hubs was untested | Tests on a hand-made book. Rule decided: a dependency goes with a held-back function only when both of its ends are held back |
| L2: the freshness count could go below zero | Floored at zero |
| Small | Error wording, the README's claim of identical screens (the source label differs), a README warning that the database tests reseed the database they point at, and the build report's open questions |

## Known limits, accepted

- The real clock is UTC only.
- A leftover `.snapshot/` is used by a direct `next build` or `next dev` with `DATA_SOURCE=db`. `npm run build` always takes a fresh one.
- The browser-test port follows `DATA_SOURCE` from the shell, not from `.env`.
- The snapshot's two files are each renamed atomically, but not together as one step.
- A `db` build is a snapshot: fresh data needs a new build. Scheduled rebuilds are phase 5 work.
- The browser suite runs locally only; CI runs the unit suite.

## Left for a later packet

How screens show missing values from real Jira and PTS data. Phase 2 lets the database hold them, and `DbSource` refuses them with a clear error until that design is done.
