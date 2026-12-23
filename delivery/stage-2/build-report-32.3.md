# Build report 32.3: the section switches in the app

## What was built
- A provider and hooks (`lib/sections/`), and two gates: `SectionGate` for a screen and `SectionPart` for a part. A hidden screen shows "Not available for this portfolio" with a link Home. A hidden part draws nothing.
- Every screen follows its switches: Home, Hierarchy, Plan, Global, Lifecycle, Roles, Deliverable (tabs fall back to the first visible one, also from `#pod`), Workflow, Agents, Blueprint, Evidence, About and Slides.
- Lists and totals are narrowed to the portfolios an entry includes (scoped snapshots). The scope banner says "Leaves out: ...", and so does a note on the screens that read the whole book (Agents, Pilot evidence, Slides, About, Template blueprint; added after review).
- Links and navigation: `SectionLink` and `useSectionNav` replace `next/link` and `router.push`. A lint rule (`eslint-rules/sections.mjs`) refuses the old ways in `app/`, `components/` and `lib/**/*.tsx`. (As first built it was passed by accident; it was rewritten after review, see `review-32.3.md`.)
- Slides: one function (`lib/sections/slides.ts`) judges each slide for the builder, packs, basket, "Add to slides", pack buttons and `npm run slides`. A pack says how many slides were left out. A saved basket keeps a hidden slide, marked "Not available", and never exports it.
- Guided demo: steps on hidden screens or parts are skipped; the display is renumbered with no gap; the control is not offered with fewer than two steps.
- Agents: the store refuses a hidden agent on every start path. A run across the portfolio or a programme reads the book less what `agent.X` and `agents.run` leave out; a run about one deliverable is judged by its portfolio and reads the whole book. (After review, a hidden agent is also no longer offered anywhere.)
- Approvals screen (`/approvals/`, always on, holds the audit trail), the same approval desk code as the Agents screen, and the decision view of a hidden workflow.
- Tests U01 to U15 and S19 (`components/sections/`), and one browser spec built with the `test` profile (`npm run e2e:sections`).

## Readings that differ from, or fill gaps in, the packet
- Whole-book readers (Agents, hierarchy explorer, slides) narrow the whole loaded book by the entry's view. Corrected after review: the plan index did not do this. It judged `plan.dependencies` in the current scope, so with everything on the Plan lost late dependencies outside All portfolios, and the navigation targets changed with scope. Now the plan computes on the whole book and only hides what it draws. "With everything on nothing changes" is now tested against a recording of the merge base (`components/sections/merge-base.test.tsx`).
- The audit trail and run history are never narrowed (they are never hidden).
- Home counts only decisions whose own screen is hidden. After review, a deliverable ready to move forward (every review approved) counts as one, and is listed on Approvals.
- Corrected after review: hiding `plan.dependencies` changed the forecasts, because dependencies were removed before they were computed. Now it hides the late-dependency tile, knock-on block, connectors, row marks, drawer rows and key only; the headline and every forecast stay as they are. The headline loses its totals sentence when `plan.totals` is hidden.
- U14: a decision view stays open while a review waits or a forward move is allowed; the next stage has its own reviews, so "Not available" shows only when nothing waits and no move is allowed.
- A deliverable that is not loaded keeps today's "not found" or "load it" message (its portfolio is not known until loaded).
- No per-agent enabled flag exists in `lib/agents`, so only the section switch is checked.
- One existing test was changed: `components/portfolio/portfolio.test.tsx` now renders inside a store (scope All), because the parts read their view from the store. `store.test.ts` now expects 14 routes (Approvals added). `build-checks.test.ts` got a 60 second limit on one test that spawns three processes.

## Unfinished
- Citations and agent text were not changed beyond using `SectionLink`, which offers no link to a hidden screen.
- The portfolio switcher still lists left-out portfolios (the banner says what is left out).

## After review
An independent review found faults in this build. `review-32.3.md` lists them, says what was done about each one and which breaks the tests now catch, and states how scope, included portfolios and the whole book relate. Besides the corrections marked above, "Every screen follows its switches" was not true as first built: a hidden agent was still offered, and "Approve all eligible" approved proposals that were not on screen. Both are fixed.

## Third round
The third review (`review-32.3-3.md`) found one must-fix, MF-A: a brief from a narrowed run went on the deck as "The whole portfolio". This round fixes it and takes minors m-A and m-C.

### What changed
- **MF-A, the draft.** A run that reads less than the book now stores what it left out on its draft (`StatusDraft.leftOut`, absent when nothing is left out). The run sets this in `startRun` (`lib/store/actions.ts`). The draft's title also says so:
  - a portfolio brief reads "Executive brief: the portfolios in view, leaving out Counterparty & Credit Risk, 8 Mar 2027";
  - any other draft, such as a programme brief, gets " (leaving out …)" at the end of its title.

  With everything on, drafts are as before. The merge-base recording still matches.
- **MF-A, the slide.** `withDraftLeftOut` (`lib/slides/extract/common.ts`) adds the draft's left-out names to the slide's own, without repeats. It covers `portfolio-brief` (the executive brief) and `td-status` (the weekly status of a deliverable). `build` in `lib/slides/compose/packs.ts` applies it to every slide, so these parts all say what is left out: the slide's subtitle ("The portfolios in view, leaving out …"), the pack cover ("some slides leave out …") and the contents slide ("Leaves out: …").
- **Other draft-to-slide paths.** Only two kinds of draft reach a slide: the executive brief and a deliverable's weekly status.
  - A weekly status comes from a run about one deliverable. That run reads the whole book, so it leaves out nothing, and the tests confirm this for the reviewer's switches. Its slide is still wired the same way, in case a stored draft or a future route does leave something out.
  - A portfolio weekly status and the other draft kinds never reach a slide.
  - Not fixed here, because it is older than the section switches: a programme executive brief, if it is the latest brief, goes on the portfolio-brief slide as "The whole portfolio". The fix would be to let only a portfolio-wide brief onto that slide. That would change what this slide shows with everything on, so it is left for a decision.
- **m-A, the subtitle band.** I measured every pack of the sample book with two and three portfolios left out on every slide entry and on `agents.run`.
  - The longest subtitle is 100 characters: a project path, about 10.9 in wide at 14 pt, against a 12.3 in band. It fits.
  - In this book, a node slide never gets " · leaving out", because each programme sits in one portfolio. A book with mixed programmes would overflow the band: a path plus two names runs to about 160 characters.
  - The fix is `subtitleFit` (`lib/slides/render/theme.ts`), used by both the PowerPoint renderer (`pptx.ts`) and the HTML preview. A subtitle that fits on one line at 14 pt stays as it is. A longer one goes to one line at 12 pt, then to two lines at 12 pt with 0.9 line spacing (0.36 in, exactly the band). Past that, the size drops until two lines fit, but never below 9 pt.
- **m-C, the whole-book forecast branch.** A new test runs with `plan.dependencies` on except pf-rdp and checks a narrowed slide's plan. It must have the forecasts of the whole book, TD-1016's included (the narrowed book cannot forecast TD-1016). Its knock-on rows must be the whole book's, filtered to the deliverables the slide shows.

### Tests added
- `components/sections/slides.test.tsx`:
  - six tests on the reviewer's input: `agents.run` on except pf-ccr, everything else on, scope All. They cover:
    - the draft's `leftOut` and title, and the same with everything on;
    - a programme brief's title;
    - the portfolio-brief slide's subtitle, and the same with everything on;
    - the name given once when `slide.portfolio-brief` also leaves out pf-ccr;
    - the pack cover and contents;
    - the weekly status slide;
  - one test on the plan of a narrowed slide.
- `lib/slides/render/theme.test.ts`: two tests on the subtitle band.
- `lib/slides/render/pptx.test.ts`: the font size written to the .pptx.
- `lib/slides/render/html.test.tsx`: the font size in the preview.

### Breaks
I made 15 one-line breaks of the new code, each restored afterwards. For each one I ran `components/sections/slides.test.tsx`, `components/sections/agents.test.tsx` and `lib/slides`. All 15 were caught.

| # | Break | Caught by |
|---|---|---|
| 1 | The draft gets no `leftOut` or title | 4 tests, including the brief draft, the slide, and the cover and contents |
| 2 | `narrowedTitle` returns the title unchanged | the draft title and programme title tests |
| 3 | The programme title is unchanged | the programme title test |
| 4 | `withDraftLeftOut` never adds the names | the slide subtitle, cover and contents, and weekly status tests |
| 5 | `withDraftLeftOut` does not remove repeats | "names it once" |
| 6 | `build` does not call `withDraftLeftOut` | the slide subtitle, cover and contents, and weekly status tests |
| 7 | The `td-status` branch is never taken | the weekly status test |
| 8 | `subtitleFit` is always 14 pt | the theme and pptx subtitle tests |
| 9 | The .pptx renderer ignores the fit | the pptx subtitle test |
| 10 | Two lines do not shrink | the theme subtitle test |
| 11 | Two lines keep 1.0 line spacing | the theme subtitle test |
| 12 | The whole-book plan branch is never taken | the narrowed-plan test (m-C) |
| 13 | The knock-on rows are not filtered | "leaves out the rows of the portfolio" |
| 14 | Forecasts come from the narrowed book | the narrowed-plan test (m-C) |
| 15 | The HTML preview ignores the fit | the preview subtitle test |

### Checks
I ran these one after another:
- `npx vitest run --maxWorkers=3`: 93 files passed, 5 skipped; 1732 tests passed, 123 skipped. The merge-base test is among them and passes unchanged.
- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `npm run build`: clean.
- `npm run e2e:sections` with system Chrome (`PW_CHROMIUM_PATH`): 4 passed.
