# Build report: fixes after the review of 08.4 to 08.6

Fixes for `review-08.4-08.6.md` (commit a2ad22d), on `build/08.6`. Paths are under `prototypes/delivery-intelligence/`.

## Findings

| Finding | What changed |
|---|---|
| a1, one whole kind of scheme refused | `scan.ts` `mustHaveSchemes`: when one or more (not all) of the four assignment kinds has no scheme read at all, the scan ends **partial** (`SchemesLost`), so the last complete scan stays current. The refused units of that kind are put back to pending, so a carry-on asks again and completes once the permission is back. All four lost is still `failed`. Effect on older tests: a whole list refused or empty (field-scheme list 404, empty issue-type-scheme, field-scheme and issue-type-screen-scheme answers) is now partial, not complete; those tests were changed to say so, and to carry the scan on to completion. |
| a2, contexts named by a mapping but not listed | `scan.ts` `readField`: a context id in the project or issue type mapping that the context list leaves out is an `OddAnswer`, so the field is not read (Not assessed), never "no context". All three lists empty still means no context. |
| b1, approval lapsed by a not-read scan | `assess.ts` `persist`: a missing fingerprint lapses only when every project that last had it (from the latest earlier scan of the site that shows it) has a configuration in this scan. A project not read, gone, unlisted or late keeps the approval. With no earlier scan to show who had it, it lapses as before. |
| b2, approval for a never-suggested candidate | `score.ts` `matchNames`: an approval applies only when its candidate is a name that could be suggested for the item (a same-words, alias or, where allowed, similar match). Any other applies to nothing, and `Scored.ignoredApprovals` lists it. `assess.ts` turns each into a site warning `approval-not-applied`, written by scan and by `reassess`. Scoring no longer throws on it. |
| b3, usage on types the field scheme does not give | `usage.ts`: types outside `schemeTypes` (when not null) are not counted. |
| Minor: reason text | `classify.ts`: "Every difference is absorbed, and no Jira change is needed." |
| Packet section 6 | One sentence added: an extra status where global transitions are allowed counts 0.75 towards Mappable though no map is involved. |
| Minor a3, window between lock check and write | Closed, not explained away. Every write takes `pg_advisory_xact_lock_shared(WRITE_GATE)` (727204) before it checks the lock. A scan that has just taken the lock takes the gate exclusively once, and lets it go, before it reads or writes. It waits for any write of the earlier scan that passed its check, so none lands after the new scan began. |
| Minor b4, missed global-transition break | New unit test: a global transition to a status does not stand in for a required directed transition where the template allows none. |
| Minor b5, usage after reassess | Not changed: the usage of a field made present by an approval stays unmeasured until the next scan. 08.7 should say so on the screen or offer a scan. |

## Tests that reproduce each case

- a1: `scan.odd.test.ts` "ends partial, and keeps the last good view, when one whole kind of scheme is refused": `workflowscheme/project` 403, partial, good scan current, then carry-on completes the same run.
- a2: `scan.odd.test.ts` "does not read a field as having no context when the mappings name contexts the list leaves out".
- b1: `assess.test.ts` "keeps the map when its projects were not read for one scan" (403 on H's workflow scheme, then a good scan), and "still lapses it when the configuration was read and has changed".
- b2: `score.test.ts` (Bug missing, approved to Customer Request, with no workflow) and `assess.test.ts` (reassess and the next scan go on, warning recorded).
- b3: `classify.test.ts` "count only the issue types the field scheme gives the field".
- a3: `scan.test.ts` two tests: a scan waits for an in-flight write; every write holds the gate.
- Reason text: `classify.test.ts`. b4: `score.test.ts`.

## Breaks (one line each, confirmed caught, restored)

| Break | Caught by |
|---|---|
| a1: return unless all four kinds lost (old rule) | a1 test |
| a2: the unlisted-context check made `if (false)` | a2 test |
| a3: remove the shared gate in `write` | "holds the write gate" test |
| a3: remove the exclusive gate wait in `runScan` | "waits for a write" test |
| b1: lapse every missing fingerprint | b1 test |
| b2: approved candidate always accepted | 3 score tests, and the assess b2 test |
| b3: drop the `schemeTypes` condition | b3 test |
| Reason text back to "absorbed by a map" | classify test |
| b4: global transition satisfies required ones where the template forbids them | b4 test |

## Class changes

None. `lib/estate/sample/expected.ts` is not touched, and `assess.test.ts` still matches it (class counts, configurations, gaps, maps, usage).

## Checks

- Full vitest with the database (`rev_086`, `--maxWorkers=3`): 104 files, 2,043 tests, all passed.
- `tsc --noEmit`: clean. `eslint .`: clean. `npm run build` (run alone): passed.
