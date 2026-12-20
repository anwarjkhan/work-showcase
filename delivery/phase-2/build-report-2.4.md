# 09.12 — Portfolio feed and importer

Built locally on 19 December 2026 by Codex using the pending 09.6 migration. Independent review and live PTS validation remain open.

## Changes

- `lib/sync/portfolio/feed.ts` defines the transport interface. `csv-folder-feed.ts` checks the manifest, filenames, sizes, checksums and row counts before returning raw values and physical source lines.
- `validate.ts` combines the existing row checks with request lookups, duplicate detection, conflicting claims, node ancestry and email matching. `import.ts` serialises imports and stores the raw rows, run results and core updates transactionally.
- `lib/config/portfolio-feed.ts` chooses the sample portfolio `pf-ccr`, the 20 MB limit and the 10% pause threshold. The first import creates that portfolio from the sample catalogue if absent. Confirm the default portfolio and email availability during onboarding.
- `lib/db/upsert.ts` adds `applyPortfolioAssignments`. The importer calls it and the future Jira writer (09.9) must call it in the same transaction after inserting targets. The integration test exercises that sequence directly.
- `package.json` and `scripts/portfolio-import.mjs` expose [the import command](../../prototypes/delivery-intelligence/README.md#import-a-sample-portfolio-extract). Task 09.10 still covers the Jira commands and combined summaries.

## Results on sample extracts

| Input | Result |
| --- | --- |
| First extract | 10 requests, 3 links and 3 history rows. The latest period sets TD-1001 to amber. |
| Next extract | 9 live requests, two nodes and a newer report changing TD-1001 to red. |
| Bad manifest or structure | Rejected. The structural fixture first fails on the missing owner email header in line 1. |
| Bad rows | 14 raw rows, 8 with errors, one DQ8 finding. Four requests, one link and one report loaded. |
| Mass delete | Paused without core changes, then succeeded with the matching extract ID. |
| Older or duplicate | Rejected. Concurrent copies produced one success and one rejection. |

The CLI was run on an empty Postgres 16 database with both dated extracts and the mass deletion fixture, including the confirmation step. Tests also cover omitted nodes, late links, removed assignments, rollback on a forced database error and joins to the full normalised Jira sample.

## Combined checks

From `prototypes/delivery-intelligence`, covering 09.8, 09.12 and 05.2 together.

| Command | Result |
| --- | --- |
| `npm run db:migrate` then `npm test` on temporary Postgres 16 | 1,150 passed across 64 files |
| `npm test` without a database | 1,096 passed, 54 skipped |
| `npm run typecheck` and `npm run lint` | Passed |
| `npm run build` | 73 static pages. No importer or normaliser identifiers found in the static output. |
| `node scripts/licences.mjs --check` | Current, 664 components |

All data was synthetic. No corporate system or Jira site was contacted.
