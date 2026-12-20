# Work packet 2.4: PTS CSV importer behind the PortfolioFeed interface

| | |
|---|---|
| Phase | 2, Read sync and CSV import |
| Designed by | Opus (orchestrator). Opus shapes the interface the PTS MCP source will implement later (spec, phase plan row 2) |
| Build model | Sonnet (`claude-sonnet-5-5`) |
| Review | A fresh Opus instance that did not build it |
| Tasks | In the platform extensions plan: 09.11 (the parser, `csv.ts` and its tests, which needs only packet 2.1) and 09.12 (everything else; needs 09.6) |
| App folder | `prototypes/delivery-intelligence` |
| Depends on | Packet 2.1 (row checkers, sample extracts). Packet 2.3's migration `0001` (`raw.portfolio_import`, `core.investment_request_link`, `core.reported_status`, `person.email`, the `sync_run` columns). Run it after 2.3 is reviewed, or in parallel only if 2.3's schema change is already reviewed |

## 1. Goal

Load one PTS extract into the database, following steps 1 to 8 of the spec's "Load and validation", behind an interface a future PTS MCP connector can implement without any change below the interface.

## 2. The interface (fixed)

```ts
// lib/sync/portfolio/feed.ts
export type PortfolioFile = 'investment_requests' | 'investment_request_links' | 'reported_status' | 'portfolio_nodes';

export interface PortfolioRows {
  /** Strings as sent, empty cells as null. */
  rows: RawRow[];
  /** rowNumbers[i] says where rows[i] is in its source: the line it starts on for a CSV file, the 1-based record number for any other transport. */
  rowNumbers: number[];
}

export interface PortfolioExtract {
  extractId: string;
  asOf: string;                                    // ISO 8601 UTC
  /** portfolio_nodes is absent when not sent. */
  files: Partial<Record<PortfolioFile, PortfolioRows>> & Pick<Record<PortfolioFile, PortfolioRows>, 'investment_requests' | 'investment_request_links' | 'reported_status'>;
  /** Things worth logging that do not stop the load, such as an unknown column. Each names its file. */
  notes: string[];
}

export type FeedResult =
  | { ok: true; extract: PortfolioExtract }
  | { ok: false; code: 'manifest' | 'structure' | 'transport'; message: string; details: string[] };

export interface PortfolioFeed {
  readonly kind: 'csv-folder' | 'pts-mcp';
  /** Transport and structure checks only (spec steps 2 and 4). Never row checks. */
  read(): Promise<FeedResult>;
}
```

Decided on 19 December 2026, after the parser review:

- **Row numbers.** `rowNumber` in `raw.portfolio_import` and in `sync_run.errors` is the value from `rowNumbers`. For a CSV it is the line in the file, so a person can go straight to it even after a multi-line commentary.
- **Notes.** `importExtract` writes `notes` to `sync_run.findings` with code `unknown-column`.
- **File names.** The parser does not know the file's name. The feed puts it in front of every structure error, as `reported_status.csv, line 4: …`.
- **Headers.** Every column in the spec's tables must be in the header row; only `theme` may be missing. The spec's "Required" column is about values. A missing column must never load as a column of nulls, because that would blank every forecast or flatten the node hierarchy. The lists are exported once, as `PTS_COLUMNS` in `csv.ts`.
- **File size.** The feed refuses a file over `maxFileBytes` in `lib/config/portfolio-feed.ts` (default 20 MB) with code `structure`, before parsing it.

Why the interface takes raw strings rather than typed records: steps 5 to 8 must stay identical when the transport changes (spec). So the MCP connector hands over the same text the CSV would hold, and the same row checkers run on both. The CSV feed is `CsvFolderFeed(folderPath)`. The MCP feed is not built in this phase.

## 3. Files you may touch

Create:

- `lib/sync/portfolio/feed.ts`, the interface above.
- `lib/sync/portfolio/csv.ts`:
  - An RFC 4180 parser of its own, about 80 lines. No new dependency.
  - Enforces UTF-8 without a BOM: a BOM is a structure error.
  - Handles quoted commas, quotes and line breaks.
  - Turns empty cells into null.
  - Returns unknown columns, which the feed turns into notes.
- `lib/sync/portfolio/csv-folder-feed.ts`. Checks:
  - Manifest: every file present; `extract_id` matches the folder; one `as_of`; row counts and sha256 match.
  - Structure: every header in `PTS_COLUMNS` present; the file parses; the size limit.
- `lib/sync/portfolio/import.ts`: `importExtract(db, feed, { now, confirmDeletions? })`.
- `lib/config/portfolio-feed.ts`: `defaultPortfolioId`, the 10% pause threshold and `maxFileBytes`.
- `lib/sync/portfolio/*.test.ts`.
- `scripts/portfolio-import.mjs`.
- `/delivery/phase-2/build-report-2.4.md`.

Edit:

- `package.json`, to add the `import:portfolio` script.

## 4. `importExtract`, step by step

1. **Read.** Call `feed.read()`. On `ok: false`, record a `sync_run` with `source 'portfolio-csv'`, `mode 'import'`, status `rejected`, and the code and details. Nothing else is written.
2. **Order check.** If `asOf` is earlier than the `as_of` of the last `succeeded` portfolio run, reject the extract the same way, with code `order`. An extract id that was already loaded is also rejected, with code `duplicate`. An extract whose request or node refs are already used by the synthetic book is rejected with code `synthetic-conflict`.
3. **Row checks.** Run the 2.1 checker on every row. Then run the checks that need the whole extract:
   - Duplicate keys within a file (`ir_ref`; `ir_ref` + `target_ref`; `target_type` + `target_ref` + `period_end`; `node_ref`).
   - Every link's `ir_ref` exists among the valid request rows.
   - One request per target: when two requests claim one target, reject both rows and add a data-quality finding (`DQ8 target-claimed-twice`).
   - `parent_ref` points to a node in the file, with no cycles.
   - Email to person: match by `person.email`. No match leaves the person reference null and logs error `unknown-email`; the row is still loaded.

   Every row goes to `raw.portfolio_import`, with `error` set when it failed. Failing rows are not written to core. A record that is already loaded stays as it was. They are listed in `sync_run.errors` as `{ code, file, rowNumber, column, value, message }`.
4. **Snapshot files** (requests, links, nodes). For each one, count the refs in core (`source 'portfolio-csv'`, not deleted) that the new extract leaves out. A ref on a row that failed a check is not left out. When the ref of a row cannot be read, nothing is deleted because of that file, and a finding says why. If that is strictly more than 10% of the file's current refs (exactly 10% loads: the `pts-20261127-0900` extract removes 1 of 10), and `confirmDeletions` is not this extract id, stop. A confirmation accepts only the deletions that the last paused run of this extract listed; anything new pauses again. When stopping:
   - Record the run as `paused`, listing the refs that would go from every file.
   - Write nothing to core.
   - The command line prints how to confirm: run it again with `--confirm-deletions <extract-id>`.
5. **History file.** Upsert `reported_status` by its key, keeping the row with the later `reported_at`. A row the extract leaves out is never deleted.
6. **Normalise and write**, in one transaction. A database error rolls all of it back and leaves a `failed` run record. Otherwise:
   - Upsert `investment_request` by `ref`:
     - New rows take `id = 'pts-' + ir_ref` and `source 'portfolio-csv'`.
     - `portfolio_id` comes from `defaultPortfolioId` in `lib/config/portfolio-feed.ts`.
     - `theme` comes from the optional column, or null.
   - Soft-delete the refs the snapshot leaves out, and the links of a request that goes.
   - Links become `investment_request_link` rows. Then set `investment_request_id` on `deliverable` (matching `target_ref` to `deliverable.ref`) and on `pm_node` (an initiative's `target_ref` is a Jira key: match it through `work_item.key` to the pm_node with the same `jira_id`; a node's `target_ref` matches `pm_node.ref`). A link whose target is not in core yet is kept, and it applies when Jira brings the target in: the Jira upsert (2.3) reads `investment_request_link` when it inserts a deliverable or pm_node. Add that read to `lib/db/upsert.ts` and list it in the build report as the one change outside this packet's files.
   - For every target, the newest `period_end` of its present ref sets `reported_rag` and `reported_at` (the date of `reported_at`) on its `deliverable` or `pm_node`, and `reported_commentary` and `reported_forecast_end` on a `deliverable`. A `pm_node` has no columns for those two; `core.reported_status` keeps them. An empty commentary or objective is written as `''`. A target whose ref has no status row has no reported RAG or date. These are the columns the feed owns. A request's own status rows stay in `core.reported_status` only, because `InvestmentRequest` has no reported fields.
   - Nodes become `pm_node` rows with `source 'portfolio-csv'`, but only where no Jira row has the same ref (the spec's Standard-plan fallback).
   - Record a `sync_run` with `source 'portfolio-csv'`, `mode 'import'`, status `succeeded`, `as_of`, `extract_id`, counts, errors and findings.

## 5. Tests

Against Postgres where needed (they skip without `DATABASE_URL`). Use the 2.1 sample extracts:

| Extract | Expect |
|---|---|
| `pts-20261126-1730` | Succeeded; counts match the manifest; TD-1001's reported RAG set from the latest period |
| then `pts-20261127-0900` | One request soft-deleted; the replaced status row has the later `reported_at` |
| `pts-bad-manifest` | Rejected with code `manifest`; core unchanged |
| `pts-bad-structure` | Rejected with code `structure`; the message names the file and line |
| `pts-bad-rows` (loaded into an empty database, or the pause fires first) | Succeeded; the five bad rows plus the two claims plus the unknown `ir_ref` are in `raw.portfolio_import` with errors; one `DQ8` finding; good rows loaded |
| `pts-mass-delete` | Paused; core unchanged; then with `confirmDeletions` it succeeds |
| `pts-older` after `pts-20261126-1730` | Rejected with code `order` |
| The same extract twice | The second run is rejected with code `duplicate` |

Plus parser tests: quoted comma, quoted line break, doubled quote, a BOM, CRLF and LF line endings, a trailing newline or none, an unknown column.

## 6. The command line

`npm run import:portfolio -- <folder> [--confirm-deletions <extract-id>] [--json <file>]` prints the run id, status, counts, errors by code and findings by code, like `sync:jira`.

## 7. Definition of done

As in 2.3: every test passes with and without a database (skipping where needed), the checks pass, the import boundary holds, no new dependency, the build report is written, nothing is committed.
