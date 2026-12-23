# Build report: 08.10, the estate scan command

Branch `build/08.10`, from `68e162d`. Paths are under `prototypes/delivery-intelligence/`. Packet 08 section 8 is the design.

## What was built

`scripts/estate-scan.mjs` already did most of section 8 from 08.4 (`--full`, `--delta`, `--project`, `--dry-run`, `--json`, budget, scope refusal, no printing of database errors). `npm run estate:scan` was already in `package.json`. What was missing and is now added:

| Change | Where |
|---|---|
| Full help text (`--help`, `-h`): each option, the settings read from the environment, the budget and carry-on rule, exit codes. Works with no settings and with other arguments. | `scripts/estate-scan.mjs` |
| A `--json` value that looks like a token or key (`ATATT`, `ATCTT`, `eyJ` prefix, or a bare word of 32 or more token characters) is refused, and not printed. Unknown options, positional arguments and `--full=value` were already refused by `parseArgs` without echoing. | `scripts/estate-scan.mjs` |
| README: `--help` line, and what the command refuses and its exit codes. | `README.md` |
| `lib/estate/command.test.ts`: 6 tests on the command as a process. | new |

`--json` writes the scan result only (run id, status, requests, not read, errors). No summary or export is added: section 8 gives estate:scan no export option.

## Deviations

- `SYNC_DB_CONNECTION` (12.1) is not in this branch, so the command still uses `DATABASE_URL` through `createDb`, as `jira-sync` and `portfolio-import` do today. If 12.1 changes how those connect, this command needs the same change after it merges.
- The dry run does not "call neither Jira nor the database" by construction only: a test now proves it with a preload that records every `fetch` and socket (see the break list).

## Tests

`lib/estate/command.test.ts`: the command is in package.json and the README; help text; a token as an argument is refused in 8 shapes (two token values) and never printed; a dry run with a database address set sends nothing (and the recorder is shown to catch a real scan reaching for the database); dry runs of all three kinds pass and a lower-case project key is refused; wrong settings fail a dry run. `env.test.ts` (08.4) keeps its command tests.

## Break list

| Break | Test that failed |
|---|---|
| Disable the `--json` credential check | refuses a token given as an argument |
| Dry-run branch never taken | a dry run calls neither Jira nor the database; a dry run of each kind passes |
| Help prints the usage line only | prints help with every option |
| Remove the `-h` short option | prints help with every option |

## Shared files changed

`README.md` (estate scan section only). No change to `package.json`, `lib/sync`, `lib/estate/maps.ts` or `assess.ts`.

## For a reviewer

The file-name test for `--json` is a heuristic: a legitimate bare file name of 32 or more letters and digits with no extension would be refused.

## Checks

`tsc --noEmit` clean, `eslint .` clean, `npm run build` clean (run alone), full vitest with the database: 123 files, 2646 tests passed.
