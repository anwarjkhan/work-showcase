# Build report: decision 19, a programme brief on the portfolio-brief slide is labelled as one

## What changed
- A programme run of the executive-briefing agent now records its programme on the draft (`StatusDraft.programmeId`, absent for a portfolio brief). Files: `lib/types.ts`, `lib/agents/definitions/executive-briefing.ts`.
- `withDraftLeftOut` (`lib/slides/extract/common.ts`) sets `briefProgramme` (the programme's ref and title) on the env of the portfolio-brief slide when the latest brief is a programme brief.
- `scopePath` (`lib/slides/extract/scope.ts`): that slide reads "Programme brief: PG-XXX Title", never "The whole portfolio". Narrowed, it reads "Programme brief: PG-XXX Title, leaving out ...". A portfolio brief reads as before.
- Pack cover and contents (`lib/slides/compose/packs.ts`, `kit.ts`, `slides/common.ts`): the pack carries `briefProgramme`. The cover subtitle adds "the executive brief is a programme brief, PG-XXX Title"; the contents slide adds a caption saying so and that it is not a brief of the whole portfolio. Both combine with the "leaving out" notes from 32.3. The pptx and the HTML preview render the same slide specs, so both carry the label.
- Other slides of the portfolio pack still say "The whole portfolio".

## Tests (`components/sections/slides.test.tsx`, six added)
Programme brief with everything on; cover and contents; narrowed (slide, cover, contents); no repeat when the slide's own entry leaves out the same portfolio; portfolio brief unchanged (everything on and narrowed); label present in the .pptx XML and the HTML preview.

## Breaks (each a one-line change that compiles, caught, restored)
1. Slide label switched off in `scopePath`: 4 tests fail.
2. Cover note switched off: 3 fail.
3. Contents note switched off: 2 fail.
4. Left-out note dropped from the programme label: 2 fail.
5. Agent stops recording `programmeId`: 5 fail.

## Checks
1. tsc clean. 2. eslint clean. 3. `npm run build` clean (run alone). 4. Full vitest without a database: 110 files passed, 12 skipped (database); 2327 tests passed, 319 skipped.

## merge-base.json
Unchanged. The merge-base comparison still passes: with everything on, a portfolio brief and every other slide read as before. Only a programme brief changes, and the recording holds no programme brief.

## Fixes after review (review-decision-19.md)
- **MF-1.** The draft now stores what the brief is about: `subject` (id, label such as "PG-FRTB FRTB Capital Delivery", level) and `covers` (the portfolios it draws on), both written when the run happens (`executive-briefing.ts`). The slide takes the label from the draft, so it no longer depends on the slide's narrowed index. `programmeId` is gone.
- **Orchestrator's decision, hidden means hidden.** `withDraftLeftOut` picks the latest executive brief whose `covers` names none of the portfolios the slide's own switches leave out. If none qualifies, the slide reads "Executive brief: none in view" and names the left-out portfolios; the cover and contents then carry no brief note. An older brief in view is used in preference to a newer one that is not. This applies to portfolio briefs too (a brief that draws on a portfolio the slide leaves out is not shown).
- **SF-1.** Test: the latest brief wins (programme brief, then portfolio brief, then programme brief again).
- **SF-2.** Test: a nested programme (pm-ledger under an initiative) is named by its own ref and title.
- **Minors.** Speaker notes say "a programme brief for ..., not the whole portfolio". The cover body reads "The portfolio, with an executive brief for <label> only" instead of "The whole portfolio". The word follows the node's level ("Programme brief", "Project brief", "Initiative brief").

### Tests added (seven, `components/sections/slides.test.tsx`)
Stored subject and covers; the reviewer's case (pm-frtb brief, slide leaves out pf-mrc: none in view); older in-view brief used; portfolio brief out of view; latest wins; nested programme; speaker notes and cover body.

### Breaks (one-line, compiled, caught, restored)
Label stored as the ref only: 10 fail. `covers` empty: 4. First in-view brief instead of latest: 1. View filter off: 3. Subject id taken from the parent: 1. Notes lose the label: 1. Cover body keeps "The whole portfolio": 1. Out-of-view slide disabled: 2.

### Checks
tsc clean; eslint clean; `npm run build` clean (alone); full vitest without a database: 110 files passed, 12 skipped; 2334 tests passed, 319 skipped. `merge-base.json` unchanged (its comparison passes).
