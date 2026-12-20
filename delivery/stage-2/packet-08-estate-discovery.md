# Work packet 08: Jira estate discovery

| | |
|---|---|
| Tasks | 08.1 (this design), then 08.2 to 08.10 |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet. 08.3 (sample estate) and 08.5/08.6 (the code it tests) go to different instances |
| Review | A fresh Opus instance reviews this design before 08.2 starts, and each build after it |
| App folder | `prototypes/delivery-intelligence`; code in `lib/estate` |
| Order | 08.2 and 08.3 together; 08.4 and 08.5; 08.6; then 08.7 to 08.10 |

## 1. Goal

Read the configuration of every Jira project, group the projects that share one, and compare each group with template 0.3.0. The result says which projects are ready, which need only a map, which need one Jira change, and which need a conversation. It reads only. Nothing here changes Jira or switches a project on.

## 2. What is read

The scanner has its own client with its own allow-list, separate from the sync client, so the sync never gains these endpoints. It reuses the sync client's queue, retries, limits and errors.

| Reads | Endpoints (all read-only) |
|---|---|
| Projects | `GET /rest/api/3/project/search`, with the insight expansion for issue count and last update; live and archived |
| Issue types and their schemes | `GET /rest/api/3/issuetype`, `/issuetypescheme`, `/issuetypescheme/mapping`, `/issuetypescheme/project` |
| Workflows | `GET /rest/api/3/workflowscheme/project`, `/workflowscheme/{id}`, `/workflows/search`, `/status` |
| Fields | `GET /rest/api/3/field`, `/field/{id}/context` with its issue type and project mappings and its options |
| Screens | `GET /rest/api/3/issuetypescreenscheme` with its mapping and project lists, `/screenscheme`, and each screen's tabs and fields |
| Links, boards | `GET /rest/api/3/issueLinkType`, `GET /rest/agile/1.0/board` |
| Usage | `POST /rest/api/3/search/approximate-count` |

The 08.4 builder checks each path, its paging and its scope against Atlassian's public documentation before coding it, and records the page and date. If a path has changed, it reports that rather than guessing. Only `search/approximate-count` is a POST; a test proves that no other method or path can pass.

Credentials come from their own variables, `JIRA_DISCOVERY_*`, read the same way as the sync's. They never fall back to the sync's.

**Personal data.** Store no names or emails. Of a project's lead, keep only the account id.

## 3. From raw configuration to a comparable one

`ResolvedConfig` is what one project really has, by name rather than id:

- `style`: `company` or `team`
- `issueTypes`: name and level
- `workflows`: for each issue type, its statuses (name and category) and transitions (from, to, global)
- `fields`: for each field that could stand for a template field (section 5), its name, kind, options, the issue types in its context for this project, and the issue types whose create or edit screen shows it
- `linkTypes`: name, inward, outward (the same for the whole site)

**Fingerprint.** SHA-256 of the canonical JSON of `ResolvedConfig`, with keys and lists sorted, plus a format version and the template version. Order, ids, descriptions and scheme names never change it. A status's category does. Names are compared exactly here: `Peer review` and `Peer Review` are two configurations, because each needs its own map.

Unrelated custom fields are left out, so they do not split groups. A group is shown as `cfg-` and the shortest prefix of at least 4 characters that is unique in the scan.

**Schemes stay known.** Two projects with one fingerprint can use different schemes. The fix backlog is grouped by scheme, because that is what an admin changes.

## 4. Scores

Seven dimensions: issue types, hierarchy, fields, workflows, links, screens, usage. The table on screen shows the five in the mockup; the detail panel shows all seven.

- Each required item scores 1 when it matches, 0.75 when a map absorbs the difference, and 0 when it is missing or wrong.
- Score = 100 × total ÷ number of items, **rounded down**, so 100 always means everything matches.
- An item nobody could read makes its dimension "not read": no score and no guess.
- Usage is per project: the share of required fields filled on at least half of the issues they apply to. It is reported as a gap and never changes the class. With no issues to measure it is "not measured", not 0.
- Automations, validators and conditions are listed as "check by hand". They are not scored, and the screen says so.

## 5. When a difference can be absorbed

| Match | Rule | Effect |
|---|---|---|
| Exact | Same name and an accepted kind | Matches |
| Same words | Equal once case, spaces and punctuation are ignored, and an accepted kind | Absorbed; a map is suggested |
| Alias | Listed in `lib/estate/aliases.ts`, for example status `Peer Review` for `In review` | Absorbed; a map is suggested |
| Approved | A map a person approved for this configuration | Absorbed |
| Similar | One or two letters different, in names of at least 6 letters, same kind | **Not absorbed.** Shown as "may be the same"; counts only once approved |
| Wrong kind or category | Right name, wrong field kind or status category | Wrong: needs a Jira change |

If two fields or statuses could stand for one template item, nothing is absorbed and both are listed. An issue type outside the template is absorbed ("the sync leaves it out") when it has issues, and ignored when it has none. A suggestion never applies itself.

## 6. Classes

The first rule that fits wins. Each class carries its reasons.

| Order | Class | Rule |
|---|---|---|
| 1 | Incompatible | Team-managed; or archived; or no issues at all; or last updated more than 365 days before the scan; or it has issues but none at Epic level |
| 2 | Not assessed | Any required dimension could not be read |
| 3 | Remediable | At least one required item is missing or wrong and no map absorbs it |
| 4 | Mappable | Every difference is absorbed, and there is at least one |
| 5 | Conformant | Every required item matches |

- "Not assessed" is added to the plan's four classes. Without it, a permission error would look like a missing field, or worse, like a pass.
- Rules about activity and Epics belong to the project; the rest belong to the configuration. So a configuration shows the class of its setup and, beside it, how many of its projects are set aside and why. Headline counts use the project's class and add up to the projects scanned.
- For an issue type the project does not have, its workflow, fields and screens are not scored again. One missing type is one gap, not twenty.
- A workflow is compared by shape, not by its name. Transitions are compared after absorbed status names are applied. An extra transition, or one from any status, is wrong where the template allows none, because it gets round a gate.
- Theme and Initiative are optional: a site without Premium cannot have them. Their absence is noted and does not change the class.

## 7. Storage (08.2)

Schema `estate`, in the next free migration: `scan_run`, `project`, `scheme` (raw JSON and content hash), `project_scheme`, `configuration`, `project_configuration`, `gap`, `usage_count`, `suggested_map` (with who approved it and when).

- A scan writes under its own run id. Readers use the newest **complete** scan, so a failed or partial one never replaces it.
- Scan status: `running`, `complete`, `partial`, `failed`. Two scans never run together.
- Only a complete full scan can mark a project as gone. A partial one never does.
- Approved maps outlive scans. They are tied to the configuration and the item, and lapse when the fingerprint changes.

## 8. Running (08.4, 08.10)

- `npm run estate:scan`, with `--full`, `--delta`, `--project KEY`, `--dry-run` and `--json`. Anything that looks like a credential on the command line is refused, as in the other commands.
- **Budget.** A maximum number of requests per run, from config. When it is reached the scan stops as `partial`, says what is left, and the next run carries on from there.
- Each scheme is fetched once per scan, however many projects share it.
- A 403 or 404 on one project or scheme records "not read" and goes on. A 401, or failure to list projects, fails the scan. An empty project list fails it too.
- A delta re-reads the project list and scheme assignments, and fetches only schemes not seen before. It cannot notice an edit inside a known scheme, and its summary says so; the weekly full scan does.

## 9. Sample estate (08.3)

About 60 invented projects across 4 silos (project category), sharing about 15 configurations: every class, every reason in section 6, and every case below. Written as raw Jira-shaped replies, so the crawler is tested on it, with expected results in a separate file worked out by hand, never copied from the code's output. No real names.

## 10. Screen, exports and suggestions (08.7 to 08.9)

- The screen follows `docs/designs/html/05-estate-discovery.html`, with the app's own components and theme, marked as sample data. It adds "Not assessed" as a class and a detail panel for a configuration.
- It is for platform admins. Until sign-in exists it has a section entry (packet 32), `preview` in both profiles.
- "Rescan now" and "Approve" appear disabled with the reason in the static app; they need the server. "Export gap report" works.
- Percentages are shown rounded, and the counts beside them always add up.
- Exports: `gaps.csv` (one row per configuration and gap) and `fix-backlog.csv` (one row per scheme and fix, with the projects it helps, most first). UTF-8, quoted, and any cell starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading apostrophe, because project names come from outside and spreadsheets run formulas.

## 11. Cases

One test for each, named by its id.

| Id | Given | Expect |
|---|---|---|
| E01 | A project exactly as the template | Conformant, 100 in every structural dimension |
| E02 | E01 with one status named `Peer Review` for `In review` | Mappable, workflows below 100 |
| E03 | E01 with `In review` missing and nothing like it | Remediable |
| E04 | E01 with status `In review` in category `done` | Remediable |
| E05 | Field `deliverable-id`, short text | Mappable, "same words" |
| E06 | Field `Deliverable ID`, number | Remediable, wrong kind |
| E07 | Field `Deliverable IDs` and no exact one | Remediable, shown as "may be the same" |
| E08 | E07 with that map approved | Mappable |
| E09 | `deliverable-id` and `DELIVERABLE ID`, no exact one | Remediable, both listed |
| E10 | The exact field, but no context for Epic in this project | Remediable |
| E11 | The exact field, on no create or edit screen | Remediable, in the screens dimension |
| E12 | An extra issue type with 5 issues, then with none | Mappable, then Conformant |
| E13 | Team-managed, otherwise perfect | Incompatible |
| E14 | Archived, otherwise perfect | Incompatible |
| E15 | Last updated 365 days before the scan, then 366 | Conformant, then Incompatible |
| E16 | No issues; then issues but no Epic-level one; then one Epic | Incompatible, Incompatible, Conformant |
| E17 | 403 on the workflow scheme | Not assessed, never Remediable or Conformant |
| E18 | E17, and archived | Incompatible |
| E19 | The Evidence type is missing | Remediable with one gap, not one for each field |
| E20 | The PDLC workflow with a transition from any status | Remediable |
| E21 | The template's workflow under another name | Conformant |
| E22 | No Theme or Initiative level | Conformant, with a note |
| E23 | 199 of 200 items match | Score 99, not 100 |
| E24 | Deliverable ID present but filled on 49%, then 50%, of Epics | A usage gap, then none; class unchanged |
| E25 | E01 with every list in another order and other ids | Same fingerprint |
| E26 | E01 with one status category changed; one transition removed; one context changed | Three different fingerprints |
| E27 | E01 with an unrelated custom field | Same fingerprint |
| E28 | Two projects, same configuration, different workflow schemes, one status missing | One configuration, two backlog rows |
| E29 | 50 projects sharing one workflow scheme | That scheme is fetched once |
| E30 | Budget reached half way | `partial`; the last complete scan still shown; the next run finishes it; no project marked gone |
| E31 | A complete full scan without a project seen before | Marked gone; it returns if a later scan lists it |
| E32 | An empty project list | The scan fails and nothing is marked gone |
| E33 | Two scans started together | One runs, the other refuses |
| E34 | A project named `=HYPERLINK("x")` | The exported cell starts with an apostrophe |
| E35 | Any request not in section 2 | Refused before it is sent |
| E36 | An approved map, then the fingerprint changes | The map lapses and is suggested again |
| E37 | The whole sample estate | Class counts equal the hand-worked file and add up to the projects scanned |

## 12. Done when

Every case passes, the existing verifier tests are unchanged, the migration applies to a fresh database and regenerating it changes nothing, and no test uses the network.
