# Build report: 08.5, one configuration for each project

For the reviewer and whoever builds 08.6. Built on 20 December 2026 on branch `build/08.5`, on top of 08.4. No schema change, no migration. `assess.ts` is not touched.

## What there is

| File | What it does |
|---|---|
| `lib/estate/resolve.ts` | `resolveProject`: one company-managed project's stored rows to `{ resolved, sources }`, or `{ notRead }`. Pure. Also `sortConfig` |
| `lib/estate/fingerprint.ts` | `fingerprintOf(resolved, templateVersion, version?)` and `shortIds(fingerprints)` |
| `lib/estate/load.ts` | `loadConfigurations(db, runId)`: reads the run's tables once, resolves every live company-managed project, groups by fingerprint |
| `lib/estate/resolve.test.ts` | 52 unit tests on small hand-made sites |
| `lib/estate/load.test.ts` | 17 tests on the sample estate through a real scan. Eight scans are made once in `beforeAll` and shared |

## For 08.6

`loadConfigurations(db, runId)` gives `{ configurations, notRead, teamManaged }`.

- `configurations[]`: `{ fingerprint, shortId, resolved, projects: [{ projectId, sources }] }`, sorted by fingerprint.
- `notRead[]`: `{ projectId, parts: NotReadPart[] }`. A part is `{ kind, id, dimensions, reason }`. `kind` is a scheme kind or `site`. `id` is null when the project has no such scheme on record. `reason` is the scan's own words (such as the 403) when it gave one. `dimensions` are the ones the part feeds directly: workflow parts give `workflows`, field parts `fields`, screen parts `screens`, the issue type parts `issue-types` and `hierarchy`, link types `links`. Word the class reason as `not-read:<dimension>`. Dimensions that depend on another (screens need present fields; workflows need the types) are not added: if you want them, add them in 08.6. Every unread part is listed, not the first.
- `teamManaged[]`: project ids.
- Gone projects and team-managed ones are never resolved. Archived ones are, and keep their configuration.
- `load` throws when the run's `fingerprint_version` is not `FINGERPRINT_VERSION`. It uses the run's own template version.

`ResolvedConfig` (names, never ids):

- `style`.
- `issueTypes`: `{ name, level }`, every type of the project's issue type scheme.
- `workflows`: `{ issueType, statuses: [{ name, category }], transitions: [{ from, to, global }] }`, only for types that could stand for a template type. Categories are `to-do`, `in-progress`, `done`; any other word is kept as Jira sent it. The initial transition is left out. A transition from several statuses is several pairs. A global one has `from: null`.
- `fields`: `{ name, kind, contexts, schemeTypes, screenTypes }`.
  - `kind` is the raw Jira type.
  - `contexts` is one entry `{ issueType, options }` for each issue type of the project that a context covers, with that context's options (null when the field type has none). This keeps options by issue type, so several contexts with different options lose nothing. A context for "any issue type" is spread over the project's types.
  - `schemeTypes` is null when the field scheme gives the field to every type, else the names it is limited to. `[]` means limited to types not compared.
  - `screenTypes` are the types whose create or edit screen shows it.
  - Only fields that could stand for a template field (`matchName`, so similar names too) and that the project's field scheme has. A field the scheme lacks is missing, so its rows are not even needed.
  - Two fields with one exact name are two entries. If they are identical they are two identical entries.
- `linkTypes`: only those that could stand for a template one.
- Every list is sorted by value (code units, never locale) by `sortConfig`.

`sources` (outside the fingerprint):

- `schemes`: the four scheme ids (`default` for the Default Workflow Scheme).
- `issueTypes[]`: `{ name, id, workflowId, screenSchemeId, createScreenId, editScreenId }` for every type. The last four are null for a type that is not compared.
- `fields[]`: `{ name, fieldId, contextIds }`, in the same order as `resolved.fields` (index for index). A name can appear twice. `contextIds` are the contexts that apply to this project (`contextsFor`).

`shortIds`: each fingerprint gets `cfg-` and its own shortest unique prefix of at least 4 characters. Same fingerprint twice counts once.

## Decisions and doubts

1. **Issue types outside the template are in the fingerprint, as name and level.** Section 3 lists `issueTypes` with no filter, and says "only those" for fields and link types but not here. Section 5 says such a type does not change score or class, which is 08.6's matter, not the fingerprint's. Case E12 and `expected.ts` agree: configuration O (Customer Request) is its own configuration, Conformant, apart from A (`load.test.ts`: "keeps archived projects in their configuration, and the extra type apart"). Reading 7 of `sample-estate.md` says the same. Their workflows, field types and screens are not in it: only types that could stand for a template type are compared, so an unreadable workflow of an outside type cannot hide a project.
2. **Options are kept per issue type.** Not per field as the packet's list suggests, because several contexts of one project can differ.
3. **Types that could stand for a template type** includes similar names, so 08.6 can show "may be the same".
4. **Initial transitions are left out** of the fingerprint: the scoring ignores them.
5. **A field the scheme lacks is not read.** An unread field row that the project's field scheme does not give it does not make it not read.
6. **A transition of a type DIRECTED with no from, or an unknown transition type, makes the workflow not read.** A guess would change a fingerprint without cause.
7. **An issue type id of the scheme that the site list lacks makes the project not read** (issue types and hierarchy).
8. **Screen scheme and workflow lookups.** A type with no entry in the issue type screen scheme uses its `default`; with neither, it is not read. Workflows are found by name among the stored workflows; a `name:...` row (listed by a scheme, not by Jira) is not read.
9. No disagreement found with `expected.ts`. The groups equal it exactly: 16 configurations, ASPEN with A, and the five projects with `config: null` have none (ZEDOARY and ARNICA are team-managed, CALENDULA, DAISY and EDELWEISS name the workflow scheme with its 403).
10. Doubt: `dimensions` on a not-read part are the direct ones only (see above).

## Checks

- Unit tests: 52. Sample tests: 17. They cover E01, E02, E12, E13, E14, E17, E18, E25, E26 (three changes), E27, E28, E31, E38, E39, E41, E45, E46, and the cases about contexts (E10, N), screens (E11, K), duplicates (E45, I, H, F) and short ids.
- Full suite with the database: 1,876 tests in 99 files pass (the 08.4 figure was 1,807 in 97 files).
- Typecheck, lint and build pass. `db:generate` finds nothing to change.

## Breaks

35 deliberate one-line breaks, one at a time, each restored (script outside the repository). 31 were caught at once: 27 by the unit tests and 4 by the sample tests (the gone filter, the team-managed check, the stored reason, the version check).
Four were missed the first time. Three now have a test and are caught:

- The status category `?? s.category` fallback (an unknown category kept as Jira sent it). Test added, break caught.
- The tie-break by field id of two identical fields. The first test had a screen that told the two apart. Test fixed, break caught.
- The template version taken from the run in `load`. A test now changes it on the run and expects other fingerprints. Break caught.

The fourth is not caught on purpose: removing the `new Set(...)` in `shortIds`. The `other !== fp` check already gives the same result for a fingerprint given twice, so it is an equal program.

## Not checked

- A real Jira site, as in 08.4.
- Time on a large site: `load` reads each table once, but `resolveProject` is done one project at a time, with a name index for workflows built once per stored map.
- 08.6's use of `sources` and `dimensions`: nothing here proves they are enough for the backlog.

## Review fixes

These fix the findings of `review-08.4-08.5.md`, Part 3, in `lib/estate/resolve.ts`, `load.ts` and `match.ts`. `lib/estate/sample/expected.ts` was not changed, and it still agrees: `load` finds its 16 configurations.

- **R1:** a limit to every compared type means the same as no limit.
- **R2:** a from and to pair given twice counts once.
- **R3:** a similar name counts only with the same kind (packet section 5).
- **A transition with no end** (`to` null) is a loop to its own status if it is directed. A global one keeps no end.
- **What the scan could not read of a list** is now named:
  - A site issue type that was not read gives a note with its reason, not "unknown type".
  - A field scheme entry whose field was not read is marked not read.
- `FINGERPRINT_VERSION` is now 2, because R1 to R3 change some fingerprints.

Breaks: these are counted with 08.4's, 87 in all. The miss on this side is the version constant: no test can see it.

Checks: see the 08.4 report. The new resolver tests failed on the HEAD code (6 failures) and pass now.

Not checked: the same as in 08.4. The whole suite with the database was not run after the last test edits.
