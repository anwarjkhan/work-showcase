# Build report 32.3: the section switches in the app

## What was built
- A provider and hooks (`lib/sections/`), and two gates: `SectionGate` for a screen and `SectionPart` for a part. A hidden screen shows "Not available for this portfolio" with a link Home. A hidden part draws nothing.
- Every screen follows its switches: Home, Hierarchy, Plan, Global, Lifecycle, Roles, Deliverable (tabs fall back to the first visible one, also from `#pod`), Workflow, Agents, Blueprint, Evidence, About and Slides.
- Lists and totals are narrowed to the portfolios an entry includes (scoped snapshots). The scope banner says "Leaves out: ...".
- Links and navigation: `SectionLink` and `useSectionNav` replace `next/link` and `router.push`. A lint rule (`eslint-rules/sections.mjs`) refuses the old ways in `app/` and `components/`.
- Slides: one function (`lib/sections/slides.ts`) judges each slide for the builder, packs, basket, "Add to slides", pack buttons and `npm run slides`. A pack says how many slides were left out. A saved basket keeps a hidden slide, marked "Not available", and never exports it.
- Guided demo: steps on hidden screens or parts are skipped; the display is renumbered with no gap; the control is not offered with fewer than two steps.
- Agents: the store refuses a hidden agent on every start path. A partly included agent runs on the narrowed book.
- Approvals screen (`/approvals/`, always on, holds the audit trail), the same approval desk code as the Agents screen, and the decision view of a hidden workflow.
- Tests U01 to U15 and S19 (`components/sections/`), and one browser spec built with the `test` profile (`npm run e2e:sections`).

## Readings that differ from, or fill gaps in, the packet
- Whole-book readers (Agents, plan index, hierarchy explorer, slides) narrow the whole loaded book by the entry's view, so with everything on nothing changes.
- The audit trail and run history are never narrowed (they are never hidden).
- Home counts only decisions whose own screen is hidden.
- The plan headline loses its dependency sentence and the late-dependency tile when `plan.dependencies` is hidden, and its totals sentence when `plan.totals` is hidden.
- U14: a decision view stays open while a review waits or a forward move is allowed; the next stage has its own reviews, so "Not available" shows only when nothing waits and no move is allowed.
- A deliverable that is not loaded keeps today's "not found" or "load it" message (its portfolio is not known until loaded).
- No per-agent enabled flag exists in `lib/agents`, so only the section switch is checked.
- One existing test was changed: `components/portfolio/portfolio.test.tsx` now renders inside a store (scope All), because the parts read their view from the store. `store.test.ts` now expects 14 routes (Approvals added). `build-checks.test.ts` got a 60 second limit on one test that spawns three processes.

## Unfinished
- Citations and agent text were not changed beyond using `SectionLink`, which offers no link to a hidden screen.
- The portfolio switcher still lists left-out portfolios (the banner says what is left out).
