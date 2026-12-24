# Build report: 08.6, scores, classes, gaps, maps and warnings

For the reviewer and the builders of 08.7 to 08.9. Built on branch `build/08.6`, from `build/08.5` at 0454721 (the review fixes: `FINGERPRINT_VERSION` 2). No schema change, no migration. The placeholder `assess` is replaced, so a scan of the sample estate now ends `complete`.

Honest note on method: the pure modules were written before their tests, not after a failing test. The break checks below stand in for the red step. The database tests were written before the first database run, and passed on it.

## What there is

| File | What it does |
|---|---|
| `lib/estate/score.ts` | `scoreConfiguration(resolved, approved, notRead)`: the six configuration dimensions (items 1, 0.75, 0), findings, suggested maps, `percent()`. Also `matchNames` (uses `matchName`; there is no second matcher) |
| `lib/estate/gaps.ts` | `gapsOf(findings)` (one problem, one gap), `gapTargets(fix, projects)` (the thing to change, for each project) |
| `lib/estate/classify.ts` | `classifyConfiguration`, `classifyProject`, `withDependents`, `reasonRows` |
| `lib/estate/usage.ts` | `usagePlans` (what to count in a project), `isLowUsage` |
| `lib/estate/warnings.ts` | `siteWarnings(fields)`: a template field name shared by two fields |
| `lib/estate/assess.ts` | `assess` (the scan's hook), `reassess(db, runId)` (classes again from stored rows) |
| `lib/estate/perfect.ts` | A resolved configuration made from the template, for tests |
| `score.test.ts`, `classify.test.ts` | 87 unit tests, no database |
| `assess.test.ts` | 30 tests on the sample estate through a real scan |

README: the estate scan section no longer says scans end partial.

## Interface for 08.7 to 08.9

Read the current scan with `currentScan(db, site)`. Everything below is by `run_id`.

- `project.class`, `project.reasons`: reasons are `{code, text}`. Class codes are `ClassReason`. A **note** is stored in the same array with the code `note:<note>`: `note:optional-types-absent`, `note:extra-type: <name>` (configuration only), `note:may-be-the-same: <name>` (configuration only). A project carries only `optional-types-absent`. For a not-assessed project the text is the scan's own words (such as the 403).
- `configuration.class` (never incompatible or not assessed), `.reasons` (one class reason, then notes), `project_configuration` for membership.
- `dimension_score(fingerprint, dimension, total, items)`: six dimensions. The percent is `percent(total, items)` from `score.ts` (round down, null at 0 items). Usage is not here: it is per project.
- `gap`: configuration gaps have `fingerprint`, no `project_id`; usage gaps have `project_id`, `kind = low-usage`, `item` = the template's field name, `found = ['49 of 100']`. `issue_types` are the template's names in the template's order. `position` runs 0..n-1 in a stable order: configurations by fingerprint, gaps by dimension then template order, usage last by project id.
- `gap_target(position, kind, external_id, project_id)`: one row for each thing to change and project on it. Every project of the configuration is listed, set aside or not: the backlog must leave out those whose class is incompatible or not-assessed, and WOAD-like projects (reason `extra-type-issues`) are not set aside by the expected file's backlog, only counted in `setAside`. Absorbed gaps and usage gaps have no targets. Kinds: `issue-type-scheme` (missing type), `site` (level, link type), `field-scheme` (missing, wrong kind, ambiguous, duplicate, limited to other types), `field-context` (a context lacking a type or option; the `field` itself when the project has no context), `workflow-scheme`, `screen` (edit screen of each issue type).
- `suggested_map`: same-words, alias, and similar (those are "may be the same"); nothing for ambiguous or exact. A status map is by issue type (template name). An approved one is still listed. Look in `approved_map` for approval.
- `scan_run.warnings`: `duplicate-field-name`, text with the count.
- `reassess(db, runId)` returns the project counts by class. Throws unless the scan is complete.

## Decisions the packet did not settle

1. **Notes live in `reasons`** with a `note:` prefix, because there is no column for them (section 6, "noted"). No schema change.
2. **An extra status** where the template allows global transitions (section 4) is an item at 0.75 and a gap of kind `absorbed` with no target. It makes a configuration Mappable. Where the template allows none, an extra status costs nothing by itself, but its transitions are extra transitions at 0. Doubt: Mappable by "absorbed" without a map is a stretch of section 6.
3. **Transitions at a status that "may be the same"** (similar, ambiguous, duplicate) are not counted as extra: the status gap explains them. A similar status is not an extra status either.
4. **Several problems of one field are several gaps** (not given to a type, no context, missing option, wrong kind, name), because they are fixed in different places (section 10). The same problem across issue types is one gap. Options are checked only when the kind is right, and the options of two contexts of one type are taken together.
5. **A name is claimed once**: an exact name is kept for its own template item, and a name absorbed for one item is not offered to another (section 5).
6. **Approved candidates outrank ambiguity** but not an exact name. A similar field of another kind is never a candidate (also in the scoring, not only in the fingerprint).
7. **An extra transition's name** uses the template's name for a status when a map made one stand for it, else the site's name; a global one is `any status > X`.
8. **Approved maps lapse** when their fingerprint is not among the configurations of a full or delta scan (a `--project` scan never lapses). Doubt: a configuration that disappears only because its projects were not read this time lapses its approvals too.
9. **Counts reasons**: `count-mismatch` replaces `epic-count-not-read`; an unread issue count hides both; the counts reasons are left out when the issue types themselves were not read. A project's extra-type issues add `extra-type-issues` to a Remediable or Mappable class without changing it.
10. **Dependent dimensions** (08.5 review): unread issue types or hierarchy also give `not-read:` for workflows, fields, screens; unread fields give screens. Unread workflows give only workflows (matches `expected.ts`).
11. **`assess` runs twice** in a scan: once for `usageOf`, once inside the completing transaction, so late and gone projects are right. Cost: the stored rows are read and resolved twice.
12. Template version: `assess` throws if the run's template version is not 0.3.0.

## Disagreement with expected.ts

None found. Every project, configuration, score, gap, suggested map, set-aside count, warning, usage gap and backlog row of the file is matched by `assess.test.ts` with no change to `expected.ts`.

## Checks

- Unit tests without a database: 87 (score 58+, classify 29). Sample estate tests with the database: 30, all pass, with `expected.ts` unchanged. Whole suite with the database: 2,030 tests in 104 files pass (08.5 had 1,876 in 99). Typecheck, lint and build pass; `db:generate` finds nothing to change.
- Database: `rev_086` on localhost:54329, back after the first part was built with it down. The pure parts were built and tested first.
- Cases with a test named by id: E01 to E12, E15 to E24, E28, E36 to E40, E45, E46, E37. E13 and E14 are in `classify.test.ts` and the sample. E21 and E25 are shown by ASPEN and the repeat scan in `assess.test.ts`; E28 by the targets of D; E36 by a scan after `e36ConfigEdited`; E08 by a new scan and by `reassess`.
- Breaks (one-line, one at a time, each restored; scripts in the scratchpad, outside the repository; `git status` shows no stray change): 59 on the pure code. 50 were caught at once, 9 missed. Eight of the nine now have a test and are caught: exact names not claimed, a similar status counted as an extra one, the status map not per issue type, problems of one field merged, gaps not ordered by dimension, targets not deduplicated, an extra type needing two issues, absent types counted for usage. One (`total > 0` in `isLowUsage`) was an equal program, so the guard was removed. 6 on `assess.ts` with the database: 5 caught (lapse, mismatch reason, old gaps kept, targets of one project, scan date). One missed on purpose: skipping usage gaps for a set-aside project, because a scan never asks for their usage, so no row exists; it guards a delta that copied old rows.

## Not checked

- A real Jira site.
- Time on a large site: `assess` reads and resolves all projects twice.
- The approval screen, `approved_map` writes (a test inserts rows directly) and the exports: tasks 08.7 to 08.9.
