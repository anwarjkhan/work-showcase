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
