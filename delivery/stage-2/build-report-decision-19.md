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
