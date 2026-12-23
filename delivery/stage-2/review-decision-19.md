# Review: decision 19, a programme brief on the portfolio-brief slide is labelled as one

Branch `fix/decision-19` at 53d7e4f, diff 68e162d..53d7e4f. Reviewer did not build it.

## Verdict: not ready

There is one must-fix. When the portfolio-brief slide's own section switch leaves out the portfolio that the programme belongs to, the programme brief is labelled "The portfolios in view, leaving out …". That is a portfolio label, not a programme label. The cover and contents then say nothing about a programme brief. Everything else in the decision is met, and the checks are clean.

## Checks (run from `/C/dev/work-showcase/_build/dec19/prototypes/delivery-intelligence`, no `DATABASE_URL`)
- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npx vitest run --maxWorkers=3`: 110 files passed and 12 skipped (database). 2327 tests passed and 319 skipped. This matches the build report.

## Paths checked (probe tests, deleted afterwards)
| Path | Result |
|---|---|
| Slide, everything on | "Programme brief: PG-FRTB FRTB Capital Delivery". OK |
| Slide, `agents.run` leaves out pf-ccr (another portfolio) | "Programme brief: …, leaving out Counterparty & Credit Risk". OK |
| Slide, scope switcher on pf-ccr, everything on | "Programme brief: PG-FRTB …". OK |
| Pack cover and contents, everything on and narrowed by `agents.run` | Both carry the programme note, together with the "leave out" note. OK |
| .pptx XML and HTML preview | Both carry the label (the builder's test, and the same slide specs). OK |
| Programme brief, then a portfolio brief | "The whole portfolio" (the latest is a portfolio brief). OK |
| Portfolio brief, then a programme brief | "Programme brief: …". OK |
| `includeAgentNarrative: false` | No brief slide, and the cover has no programme note. OK |
| **`slide.portfolio-brief` leaves out pf-mrc, the programme's own portfolio** | **Slide: "The portfolios in view, leaving out Market Risk & Capital". Cover: "Portfolio pack · some slides leave out Market Risk & Capital". No contents caption. Not labelled as a programme brief.** |

## Must fix

**MF-1. A programme brief is labelled as a portfolio brief when the slide's own entry leaves out the programme's portfolio.** File: `lib/slides/extract/common.ts:147`.
- Case: `exceptPortfolios('slide.portfolio-brief', ['pf-mrc'])`, then run executive-briefing on the pf-mrc programme (pm-frtb), then build the portfolio pack with scope All.
- Why it happens: `withDraftLeftOut` looks up `programmeId` in `env.idx.pmNodes`. `env` is the slide's narrowed env (`packs.ts:75-77`, `scopeData` in `lib/sections/slides.ts:63`), which no longer holds pm-frtb. So `briefProgramme` stays unset. `scopePath` (`scope.ts:110`) then falls through to the portfolio wording at `scope.ts:114`, and `packs.ts:90` finds no programme for the cover (`common.ts:245`) or the contents (`common.ts:81`).
- Required fix: resolve the programme against the whole book, not the narrowed one. Either of these works:
  - pass the un-narrowed `env` from `build` (`packs.ts:73`) into `withDraftLeftOut` for the lookup;
  - or, simpler, store the label itself on the draft at run time (for example `programme: { id, label: "PG-FRTB FRTB Capital Delivery" }` in `executive-briefing.ts:183`), so the label never depends on what a slide's env holds.
- Expected result: "Programme brief: PG-FRTB FRTB Capital Delivery, leaving out Market Risk & Capital", with the cover and contents notes.
- Add a test for this case. The current tests only leave out pf-ccr, which is not the programme's portfolio.
- For the product owner: in this case the slide shows a brief about a programme whose whole portfolio the slide is meant to leave out. `portfolioBrief` (`lib/slides/compose/slides/portfolio-more.ts:166`) uses the draft whatever the slide's switches say. That is older than this change (it comes from 32.3), but the corrected label will make it visible ("Programme brief: X, leaving out X's portfolio"). Whether the slide should then show "no brief in view" is a question for a decision, not part of this fix.

## Should fix

**SF-1. Nothing tests that the latest brief wins.** File: `lib/slides/extract/common.ts:66`.
- Break B11 changes `executiveBrief = d` to `executiveBrief ??= d` (the first brief wins). The whole suite passes with it.
- Effect of that break: a programme brief followed by a portfolio brief would go on the deck as the programme brief, and a portfolio brief followed by a programme brief would be shown as "The whole portfolio". The second case is exactly what decision 19 forbids.
- Fix: add a test that runs a programme brief, then a portfolio brief, and expects "The whole portfolio". Then run a programme brief again and expect "Programme brief: …".

**SF-2. The tests use only a top-level programme.** pm-frtb has `parentId: null` (`lib/data/synthetic/catalogue.ts:141`). Break B12 (`programmeId: node.parentId ?? node.id`) records the wrong node for a nested programme such as pm-ledger, and it survives.
- Fix: one assertion with a nested programme, for example pm-ledger under pm-ledger-init (`catalogue.ts:145`). The MF-1 test could use it.

## Minor

- **m-1.** The slide's speaker notes (`portfolio-more.ts:189`) say "scripted draft of <date>" and do not say it is a programme brief. They never say "The whole portfolio", so the decision is met. One clause, "a programme brief for PG-…", would help whoever presents.
- **m-2.** The cover body line (`slides/common.ts:48`) still reads "Portfolio\nThe whole portfolio", while its subtitle says the brief is a programme brief. This is correct, because the deck does cover the whole portfolio, and the build report says so. Noted only because a reader sees both on one slide.
- **m-3.** "Programme brief" is used for any pm-node. `startAgentRun` accepts any existing node (`lib/agents/registry.ts:57`). The console offers only programme-level nodes (`components/agents/model.ts:99-100`), so in practice it is always a programme.
- **m-4.** B13 (dropping `scope.kind === 'portfolio' &&` at `scope.ts:110`) is an equivalent mutant today, because only the portfolio-brief env carries `briefProgramme`. The guard is harmless. No action needed.

## The builder's gap: a programme brief stored before this change, with no `programmeId`
**Such a draft cannot exist in practice, so no fallback is required.**
- Drafts are created only in `startRun` (`lib/store/actions.ts:262-279`), into the in-memory store, which starts with `drafts: []` (`lib/store/store.ts:66`).
- Nothing persists them: `lib/store/provider.tsx:22` says "nothing is persisted"; no draft table or `StatusDraft` appears under `lib/db` or the sync code; no seeded drafts exist in `lib/data`.
- The slide basket keeps only `{ kind, scope }` in sessionStorage (`components/slides/basket.ts:5-8, 16-20`), and the guided demo keeps only its step. Slides are rebuilt live from the current store.
- So every executive brief in a session comes from code that sets `programmeId`. The only exception would be a dev-server hot reload that kept old in-memory state, which is not a product path.
- I confirmed the cost of the gap: a programme draft with `programmeId` stripped reads "The whole portfolio". If you prefer belt and braces, the MF-1 option of storing the label on the draft is the place to add it. The title fallback ("Executive brief: PG-…" does not start with "Executive brief: the portfolio") would also work, but it is brittle wording-matching and is not needed.

## Could a portfolio brief be labelled a programme brief?
No.
- `programmeId` is set only when `scope.kind === 'programme'` and the node exists (`executive-briefing.ts:34, 183`).
- `briefProgramme` is set only on the portfolio-brief slide's env (`extract/common.ts:147`), and only from the latest brief (probe: programme brief then portfolio brief gives "The whole portfolio").
- The cover and contents take it only from a planned portfolio-brief slide (`packs.ts:90`), so other slides and other packs are not affected (break B7 is caught).

## merge-base.json unchanged: correct
- The capture (`components/sections/capture.tsx:188-190`) builds slides "after runs" only after portfolio-scope runs.
- The programme run in `agentRuns` (`capture.tsx:200-219`) records only proposals, draft count, findings, result and summary. The new field changes none of these.
- The merge-base comparison passes in the full suite.

## Breaks (each a one-line change that compiles, run against `components/sections/slides.test.tsx`, `lib/slides`, `lib/agents` and `components/agents`; every file restored, `git status` clean)
| # | File:line | Break | Result |
|---|---|---|---|
| B6 | `compose/packs.ts:90` | Pack reads `briefProgramme` from `portfolio-headline`, not `portfolio-brief` | caught, 3 fail |
| B7 | `extract/common.ts:147` | Label set on every portfolio slide except td-status | caught, 1 fail |
| B8 | `extract/scope.ts:111` | "Leaving out" added to the label only when 2 or more names are left out | caught, 2 fail |
| B9 | `slides/common.ts:245` | Cover drops the programme note when narrowed | caught, 1 fail |
| B10 | `slides/common.ts:81` | Contents drops "It is not a brief of the whole portfolio." | caught, 1 fail |
| B11 | `extract/common.ts:66` | First executive brief wins, not the latest | **survives the full suite (SF-1)** |
| B12 | `executive-briefing.ts:183` | Records `node.parentId ?? node.id` | **survives (equivalent on pm-frtb; SF-2)** |
| B12b | `executive-briefing.ts:183` | Records `pmNodes[0].id` (the wrong programme) | caught, 3 fail |
| B13 | `extract/scope.ts:110` | Drops the `scope.kind === 'portfolio'` guard | survives (equivalent mutant; m-4) |

Together with the builder's five breaks, every behavioural break is caught except B11 and the nested-programme case, which the should-fixes cover.
