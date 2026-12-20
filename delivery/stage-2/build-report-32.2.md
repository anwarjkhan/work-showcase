# Build report 32.2: the section list, the rule and the profiles

## What was built

- The list of every screen and switchable part, with slides and agents.
- The rule that decides what is visible, as a pure function.
- Three profiles (`sample`, `production`, `test`) and the checks that stop a bad build.
- Tests for every S case, named by number.

Nothing in the app reads the switches yet. That is 32.3. The built app with default settings is unchanged: same 73 pages, and `npm run slides` still writes a 23 slide portfolio pack.

## Files (all under `prototypes/delivery-intelligence`)

- `lib/config/sections.ts`: the list (`SECTIONS`), `NOT_SWITCHABLE`, `SWITCHABLE_TEST_IDS`.
- `lib/config/section-switches.ts`: the `Switch` type and the three profile tables.
- `lib/sections/evaluate.ts`: `evaluateSection`.
- `lib/sections/validate.ts`: checks a table (unknown entry, `always`, `fixed`, unknown portfolio).
- `lib/sections/profile.ts`: reads the profile and preview flag, returns the checked table (`activeSwitches()`).
- `scripts/sections-profile.mjs` and `.d.mts`: checks the profile name and the preview flag.
- `next.config.ts`, `scripts/slides.mjs`: call that check. `next.config.ts` also passes both values to the bundle.
- `README.md`: a short section, including that hiding is not access control.
- Tests: `lib/sections/evaluate.test.ts`, `lib/sections/validate.test.ts`, `lib/config/sections.test.ts`.

## Checks (run in the worktree)

- `npm run typecheck`: passes, no errors.
- `npm run lint`: passes, no warnings.
- `npm test`: 73 files passed, 5 skipped (database); 1395 tests passed, 65 skipped. The new tests are 64 of these.
- `npm run build`: passes, 73 static pages.
- A build with `NEXT_PUBLIC_SECTIONS_PROFILE=staging` stops with a message naming the value. So does `npm run slides`.

## Break checks

25 lines were broken one at a time (evaluate, list, validate, profile check, profile tables). One was not caught the first time: removing the "empty chosen list" guard, because the result was still hidden but with a different reason. I added a check of the reason in S18. All 25 are now caught, and every file was restored.

## Where the line is drawn

32.2 is the list, the rule, the tables, the checks and their tests. 32.3 is everything that makes the app follow them: `SectionsProvider`, `useSection`, `SectionGate`, scoped snapshots, links, navigation, slides, demo, the `approvals` screen and `useApprovalDesk`, and the ESLint rule.

## Decisions and deviations

- **S19.** The agent entry is tested at the rule level: with `agents` in preview, the agent is hidden for an ordinary viewer (reason `parent`). The store refusal in `startAgentRun` is gating, so it is left to 32.3, which should add its own S19 check there.
- **`approvals` is not a `RouteId` yet.** The screen and route belong to 32.3. The list has an `approvals` entry (always on) through a type `ScreenSectionId = RouteId | 'approvals'`. When 32.3 adds the route, it can use plain `RouteId`.
- **Profile `test`** is added to `SECTION_SWITCHES` (the packet types only `sample` and `production`). It is the sample with `evidence` off, `plan.dependencies` off and `global.map` on except `pf-ccr`. 32.3 may change it.
- **Production** lists every existing switchable entry as `off`. This is the safest reading of "existing entries are listed" and "new sections start off in production". The product owner decides what to turn on. The Home page headline parts are not switchable, so Home still shows the headline status.
- **Sample** is an explicit list of ids (typed, so a typo is a compile error). A new entry is not on in sample until someone adds it, and a test fails until they do.
- **Reasons the packet left open:** an empty `chosen` list gives reason `off`. A preview entry for a viewer without previews gives `off`. A fixed slide copies its parent; if the parent is hidden its reason is `parent`. When the sets of a part and its parent or needs do not meet, the reason names the first step that leaves nothing (`parent` or `needs`).
- **Test ids.** Parts carry a `testIds` list for the ids they render today. Parts with none (`portfolio.stages`, `portfolio.findings`, `deliverable.work`, `.raid`, `.milestones`, `lifecycle.cross-cutting`) have no id yet, so 32.3 must add wrappers with ids. The test compares the lists with every literal `data-testid` and `testId` in `app/` and `components/`, both ways. Ids set by variables are not seen by it.
- The check of the table against the real portfolios runs when `activeSwitches()` is first called (32.3's provider must call it, so the build stops at page generation) and in the unit tests for all three profiles. There is no separate pre-build script.
- `NEXT_PUBLIC_SECTIONS_PREVIEW` accepts empty, `0` or `1`; anything else stops the build.
- New and edited files use the same line endings as the files around them.

## For the 32.3 builder

- `evaluateSection(id, switches, viewer, scopePortfolios, hasUnassigned)` takes `SwitchTable` from `activeSwitches()` and `viewerFromEnv()`.
- A view for a hidden entry has an empty `included` and `leftOut` equal to the whole scope.
- For a deliverable page, evaluate with that deliverable's own portfolio.
- `NOT_SWITCHABLE` already names the blocks of the decision view and the approval desk. Do not gate those.
- `slide.*` entries are children of `slides`; four are `fixed` and have no switch.
