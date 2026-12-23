# Review: 08.10, the estate scan command

Branch `build/08.10` at `2df05be`, built on `68e162d`. Paths are under `prototypes/delivery-intelligence/`. Reviewed against plan line 891 ("It behaves like the other sync commands and refuses a token as an argument") and packet 08 sections 8 and 12.

## Verdict

**Ready**, with the should-fix items below done before or with the merge. Nothing needs fixing first: the command parses, refuses and exits as `jira-sync.mjs` and `portfolio-import.mjs` do. It refuses a credential in every form I tried, and it never repeats the refused value itself. A dry run touches neither Jira nor the database, and the test proves that in a way that can fail.

Checks, run from `/C/dev/...` with `DATABASE_URL=.../rev_0810r`: full vitest `--maxWorkers=3`, 123 files and 2646 tests passed. `tsc --noEmit` and `eslint .` are clean. After the breaks, `git status` is clean.

## What was checked

- **Options and refusals** (`scripts/estate-scan.mjs:37-74`). `parseArgs` is strict with no positionals, so a bare token, `--token=x`, `--api-token x`, `-x y`, `--full=x` and `--json --token` all fail at line 49. That line does not print the error, which would hold the argument. A `--project` value, including `--project=<token>`, must match `PROJECT_KEY` (`^[A-Z][A-Z0-9]{1,9}$`), and the refusal does not repeat it. `--json`, in both its space and `=` forms, goes through the heuristic at line 59. `--dry-run --json` is refused at line 57. Every refusal exits 1 and prints the usage line, as the other two commands do.
- **Same shape as the other commands.** It has the same `fail`, the same `.env` load, the same loader, and the same "JiraError message or a fixed sentence" catch (lines 116-121). It saves JSON with `0o600` and exits 1 when the run is not the good ending, like `jira-sync.mjs:85` and `portfolio-import.mjs:51`. It goes beyond the others in two ways: full help, and the `--json` check.
- **Dry run** (lines 80-83). It only reads the env and prints `ESTATE_REQUESTS`. `createDb` is reached only in the `else` branch. The preload recorder (`lib/estate/command.test.ts:20-31`) replaces `globalThis.fetch` and `net.Socket.prototype.connect`. `pg`, `http`/`https`/`tls` and undici all open sockets through that `connect`, so it covers every way out. The test checks the recorder against a real scan, which does reach for the database (`:87-90`), so the check is not empty. Breaks B6 and B7 show that a quiet `fetch` or database connect inside the dry run is caught.
- **Budget, partial, failed, carry-on** (lines 94-106). The budget and the carry-on days come from `ESTATE_SCAN`. On `partial` the command prints "at least N left" and the carry-on sentence. Errors and not-read units are printed by kind, id and reason. Any status other than `complete` exits 1. "Another estate scan is running" comes through as a `JiraError` message. Carry-on works per kind and per project key (`lib/estate/scan.ts:366-377`), so "run the same command" is the right advice.
- **`--delta`, `--full`, `--project`.** It takes exactly one kind, the delta's summary carries the line section 8 asks for (line 105), and a `--project` key is checked before any settings are read.
- **README** (`README.md:192-201`). It has the examples and `--help`, and states the refusals and exit codes. The claim that a refused value is "never printed" is too strong (S1).

## Must fix

None.

## Should fix

**S1. "Never printed" is not true through `npm run`.** See `scripts/estate-scan.mjs:25-26` and `README.md:201`. npm prints the command line it runs before the script starts. Here is what `npm run estate:scan -- --full --token=SECRETVALUE99` printed:

```
> delivery-intelligence@0.1.0 estate:scan
> node scripts/estate-scan.mjs --full --token=SECRETVALUE99
```

The script cannot stop this, and `sync:jira` and `import:portfolio` behave the same. The new help and README now make the claim in writing, though. Say instead that the command does not repeat the value, but npm prints the command line and the shell keeps it in its history, so a token typed there must be revoked. Optionally, mention `npm run -s`.

**S2. The `--json` heuristic refuses real paths and misses real tokens** (`scripts/estate-scan.mjs:59`). The character class includes `/`, so any path of 32 or more characters without a dot is taken as a key:

| Value | Result | Should be |
|---|---|---|
| `reports/estate-scan-2026-12-23-full` | refused | accepted |
| `/var/tmp/estatescanjsonoutputfile` | refused | accepted |
| `estate_scan_result_for_the_board` (32 characters) | refused | accepted |
| A 24-character API token with no prefix (older Atlassian tokens look like this) | accepted | refused |
| `./ATATT3xFfGF0…` | accepted | refused |
| `Basic <base64>` | accepted | refused |
| `user@host:secret` or a `postgres://` address | accepted | refused |

A missed token reaches a real run, and the token becomes the name of a file in the working folder. The simpler rule is better both ways: require the value to end in `.json` (case ignored). A token never does, and the README example (`scan.json`) already does. Keep the `ATATT`/`ATCTT`/`eyJ` test on the base name if you like. Add the rows above to the test.

**S3. A partial or failed run's ending is not tested at the process level.** B8 changed line 106 so that only `failed` exits 1, and B9 removed the delta line (line 105). The whole of `lib/estate`, 442 tests, still passed. The help and README promise both. Add one process test against the test database. It should use a preload like the recorder, whose `fetch` answers 503 to everything except the token call, and check these:
- `--full` ends `partial`, exits 1, and prints the carry-on sentence.
- `--delta` prints the delta line.
- With `--json`, the file is written, with mode `0o600` where the platform keeps it.

## Minor

- **m1.** The help hard-codes "within 7 days" (`scripts/estate-scan.mjs:29`), and the README hard-codes 5,000 and 7 (`README.md:207`), while the code reads `ESTATE_SCAN`. A test that the help contains `${ESTATE_SCAN.carryOnDays} days` would catch drift. The help is printed before the loader is registered, so the other option is to import the config only for `--help`.
- **m2.** The token test (`lib/estate/command.test.ts:59-78`) leaves out a few forms: `--json=<token>`, `--project=<token>`, an `eyJ` value, and the 31/32-character edge. All of them behave correctly today (I ran them by hand), but none is pinned. The build report says "8 shapes". There are 6 shapes for each of the two values, plus 2.
- **m3.** Removing the help's sentence "An argument that is not listed above, including a token, is refused" (break B11) fails no test. The help test could check for it.
- **m4.** `--help` together with an unknown argument exits 1 with the usage line instead of the help. That is the safe choice, but the build report's "works with other arguments" holds only for listed ones.
- **m5.** Partial and failed both exit 1, so a scheduler cannot tell "carry on next time" from "broken". This matches `jira-sync` (`paused` exits 1), so it is a note, not a change.

## After 12.1 merges: `SYNC_DB_CONNECTION`

**Yes, the estate scan needs it.** Packet 12-13 section 2.1 says every sync command refuses to start unless the value is `direct` or `session-pooler`, because session advisory locks do not work behind a transaction pooler. The estate scan depends on exactly such a lock. It takes `pg_try_advisory_lock(727203)` on a dedicated connection for the whole run (`lib/estate/scan.ts:181-197`), and each write checks it through `pg_locks` (`scan.ts:157-165`). Behind a transaction pooler, two scans could both "hold" the lock, and `stillHeld` would check a backend the pooler hands to someone else.

How to do it, following `portfolio-import.mjs` on `b383ae2`:

1. In `scripts/estate-scan.mjs`, import `readDbConnection` from `@/lib/sync/connections` and call it inside the `try`, before line 85. It throws a `JiraError`, so line 118 already prints its message, with no change to the catch. Call it in the dry run too, because a dry run "checks the settings". That needs no database.
2. Add `SYNC_DB_CONNECTION` to the help's settings paragraph and to the README estate section, and test `transaction-pooler` and `foo` as a dry-run refusal.
3. **Merge conflict to expect** in `lib/db/client.ts`. This branch's `DbHandle` has `connect` (from 08.4), and 12.1 adds `pool`. Keep both, or drop `connect` and pass `() => handle.pool.connect()`.
4. Optional: the 12.1 session `SET`s (keepalives, `application_name`) would help the scan's long-held lock as well. Packet 12 asks for them only on Jira runs.
5. Lock keys. 12.1's `lib/sync/locks.ts` says it is the only file that writes a lock key, and it uses 727203 and 727204 as two-integer classes, while the estate scan uses 727203 and 727204 as single keys (`scan.ts:84,91`). Postgres keeps the two forms apart, so they do not collide. Still, move the estate keys into `locks.ts` with a comment, and add `l.objsubid = 1` to `stillHeld` (`scan.ts:161`) so that only the single-key form is matched.

## Breaks

Each break was one changed line in `scripts/estate-scan.mjs`. Each one passed `node --check`, was run against `lib/estate/command.test.ts` and `lib/estate/env.test.ts` (or all of `lib/estate` where marked), and was then restored.

| # | Break (line) | Result |
|---|---|---|
| B1 | `--json` credential check off (59) | caught: refuses a token given as an argument |
| B2 | Parse error echoes `process.argv` (49) | caught: refuses a token…, and env.test "repeats no argument it does not know" |
| B3 | Help prints the usage line only (52) | caught: prints help with every option |
| B4 | `-h` short option removed (44) | caught: prints help with every option |
| B5 | `--project` key check off (74) | caught: refuses a token…; a dry run with a bad project key is refused |
| B6 | Dry run sends a quiet `fetch(...).catch()` (83) | caught: a dry run calls neither Jira nor the database |
| B7 | Dry run opens and releases a database connection (83) | caught: a dry run calls neither Jira nor the database |
| B8 | Only `failed` exits 1, so a partial run exits 0 (106), all of `lib/estate` | **not caught** (442 passed): S3 |
| B9 | Delta summary line dropped (105), all of `lib/estate` | **not caught** (442 passed): S3 |
| B10 | Database fault prints `e.message` (119) | caught: env.test "names no part of a database address it cannot reach" |
| B11 | Help's sentence on refusing a token dropped (25-26) | **not caught**: m3 |
