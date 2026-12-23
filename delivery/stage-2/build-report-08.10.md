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

## Fixes after review

Merged `codex/stage-1-and-wp11` (no conflicts; 12.1 and decision 19 are in). Review: `review-08.10.md`.

- **S1.** Help and README no longer say a refused value is "never printed". They say the command does not repeat it, but npm prints the command line and the shell keeps its history, so a token typed there must be revoked.
- **S2.** `--json` must end in `.json` (case ignored), and a base name starting `ATATT`, `ATCTT` or `eyJ` is refused too. Test: the review's real paths are accepted (they pass the check and stop at the missing database); the token shapes (24-character token, `./ATATT...`, `Basic ...`, `user@host:secret`, a `postgres://` address, and others) are refused and never printed.
- **S3.** A process test against the test database with a preload whose `fetch` answers 503 to everything: `--full --json` ends `partial`, exit 1, prints the carry-on sentence, and writes the JSON file (status `partial`; mode 0600 checked off Windows). `--delta` (after a seeded complete scan of the same site) prints the delta line.
- **12.1.** `estate-scan.mjs` calls `readDbConnection()` first inside the `try`, so a dry run is refused too. Help and README name `SYNC_DB_CONNECTION`. Test: `transaction-pooler` and `foo` are refused in a dry run and in a real run, without printing the value; `direct` and `session-pooler` pass. Lock keys moved to `lib/sync/locks.ts` by 12.1: the estate lock test (L16) passes unchanged.
- **Minors.** The help reads the budget and carry-on days from `ESTATE_SCAN` (it loads the config for `--help` only), and the test compares them. Added `--json=` and `--project=` forms, an `eyJ` value and the 31 and 32 character edge. The help's token sentence is now pinned.

Break list (one-line breaks of the script, each restored): help's npm sentence changed (help test), README's changed (README test), `.json` check off (token and S2 tests), only `failed` exits 1 (both S3 tests), delta line dropped (delta S3 test), carry-on line dropped (full S3 test), `readDbConnection()` removed (SYNC_DB_CONNECTION test), help's days hard-coded to 8 (help test), help's token sentence changed (help test).

Checks after fixes: tsc and eslint clean; full vitest with a fresh database, 129 files, 2706 passed and 1 skipped; build clean (run alone).
