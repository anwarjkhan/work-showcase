# Build report 08.2: estate tables

Built by the orchestrator (Opus) on 20 December 2026. A separate agent reviews it.

## What was built

- `lib/estate/types.ts`: the words the scan shares (classes, dimensions, gap kinds and so on). The database checks are made from these lists.
- `lib/db/schema/estate.ts` and migration `0003_estate_discovery`: twelve tables in the schema `estate`, as packet 08 section 7 lists them.
- `lib/estate/current.ts`: which scan to show, the newest complete full or delta scan of a site.
- `lib/db/estate.test.ts`: 12 tests on a fresh database of their own.

## Choices the packet left open

- "Not read" is always a null, and the database refuses a half-read value.
- A configuration can never be classed Incompatible, because those rules belong to the project.
- A delta records the scan it copied from.
- Scores keep their sum and number of items. The percentage is worked out when read, so rounding happens in one place.
- A status map names its workflow, because one status name can mean different things in two workflows.
- A key can be used again once its first project has gone.
- Filled can be higher than the total for usage, because Jira's counts are approximate.
- Boards are only a count for each project, so no board name or owner is stored.

## Checks

Each of the 33 database checks was replaced with "always true" in turn. The tests noticed 30. Tests were added for the other three, which are now noticed too. Removing the two "only live rows" conditions and each of four parts of the current-scan rule was also noticed. Generating the migration again changes nothing.

Typecheck, lint and the build pass. With a database, 1,467 tests pass and 1 is skipped (it needs an earlier build). No scan table name is in the static app.
