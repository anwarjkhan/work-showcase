# Work packet 08: Jira estate discovery

| | |
|---|---|
| Tasks | 08.1 (this design), then 08.2 to 08.10 |
| Designed by | Opus (orchestrator) |
| Build model | Sonnet. 08.3 (sample estate) and 08.5/08.6 (the code it tests) go to different instances |
| Review | Design reviewed by a separate Opus instance on 20 December 2026 and corrected. Each build is reviewed after it |
| App folder | `prototypes/delivery-intelligence`; code in `lib/estate` |
| Leave alone | `lib/config/estate.ts` holds the blueprint's placeholder projects. `lib/estate` never imports it |
| Order | 08.2 and 08.3 together; 08.4 and 08.5; 08.6; then 08.7 to 08.10 |

## 1. Goal

Read the configuration of every Jira project, group the projects that share one, and compare each group with template 0.3.0. The result says which projects are ready, which need only a map, which need one Jira change, and which need a conversation. It reads only. Nothing here changes Jira or switches a project on.

## 2. What is read

The scanner has its own client with its own allow-list, separate from the sync client, so the sync never gains these endpoints. The queue, retries and limits are private to `createJiraClient` today: extract `createJiraTransport(options, allowList)` and build both clients on it. Add `status` to `JiraAuthError`, because 401 and 403 are handled differently here. The existing client tests stay unchanged.

| Reads | Endpoints | Notes |
|---|---|---|
| Projects | `GET /rest/api/3/project/search` | Pages of 100, `status=live&status=archived` (live only by default), `expand=insight,lead`. Both `status` and `insight` are experimental. A live project carries no `archived` flag, so a project is archived only when its reply says so. Without insight, the issue count is not read |
| Issue types | `GET /issuetype`, `/issuetypescheme`, `/issuetypescheme/mapping`, `/issuetypescheme/project` | Every `/project` association read needs project ids: send 50 at a time. Team-managed projects have types of their own with the same names (`scope`): join types by id, never by name |
| Workflows | `GET /workflowscheme/project` (not paged), `/workflowscheme/{id}`, `/workflows/search` | The Default Workflow Scheme has no id: use the scheme given inline, under the key `default`. Fetch every other scheme by its id, even though the association carries its mappings, so that a refusal is recorded as one. `/workflows/search` takes `expand=values.transitions` and always returns the statuses. An issue type with no mapping uses the scheme's default workflow. Statuses come from here, not `/status`, which shows only what the account can browse |
| Fields | `GET /field/search?type=custom`, `/field/{id}/context` with its issue type and project mappings and options | A field can have several contexts in one project: take those that list the project together. The global context counts only when none lists it |
| Which fields a project has | `GET /config/fieldschemes/projects`, `/config/fieldschemes/{id}/fields` | Experimental. A field not associated with the project is missing, whatever its context. Where `restrictedToWorkTypes` names issue types, only those have the field. Pages hold 100 at most; more is a 400. If unreadable, fields are not read. Do not use `/fieldconfiguration*`: it is deprecated |
| Screens | `GET /issuetypescreenscheme` with its mapping and project lists, `/screenscheme`, each screen's tabs and fields | An issue type with no mapping uses the `default` entry. A missing create or edit screen uses the default screen |
| Links | `GET /issueLinkType` | |
| Boards | `GET /rest/agile/1.0/board` | Information only. Not in the fingerprint, scores or class |
| Usage | `POST /search/approximate-count` | Only for projects that are not Incompatible, and only for Deliverable ID (Epics), Outcome ID, Pod, Risk Tier and the four Core Four seats. The screen says counts are approximate |

Paths are under `/rest/api/3` unless shown. They were checked against Atlassian's published API description on 20 December 2026. The 08.4 builder checks them again before coding, records the page and date, and reports a change rather than guessing. Only `search/approximate-count` is a POST; a test proves that no other method or path can pass.

**Permissions.** These reads need a Jira administrator's view, and Browse Projects everywhere, or a hidden project looks empty. If a project's insight reports issues but its count is 0, usage is not read and the project is Not assessed. Use granular `read:` scopes only, listed for each endpoint. The classic scopes for schemes and screens (`manage:…`) also allow writing: the command refuses to run when `JIRA_DISCOVERY_SCOPES` is missing or names a `manage:` or `write:` scope. Say plainly in the README that this checks what the operator states, not what the token holds.

Credentials come from their own variables, `JIRA_DISCOVERY_*`, read the same way as the sync's. They never fall back to the sync's.

**Personal data.** Replies carry the lead, who archived a project, who last changed a workflow, and boards named after people. Reduce every user object to its account id **before** storing raw JSON, and never store the location of a board that belongs to a user.

## 3. From raw configuration to a comparable one

`ResolvedConfig` is what one project really has, by name rather than id:

- `style`: `company` or `team`
- `issueTypes`: name and level
- `workflows`: for each issue type, its statuses (name and category) and transitions (from, to, global)
- `fields`: for each field that could stand for a template field (section 5), its name, kind, options, the issue types in its context for this project, the issue types its field scheme limits it to, and the issue types whose create or edit screen shows it
- `linkTypes`: name, inward, outward, only for those that could stand for a template link type (section 5). Link types belong to the whole site, so any other one would change every fingerprint

**Team-managed projects** get no configuration and no fingerprint. They are counted separately.

**Fingerprint.** SHA-256 of the canonical JSON of `ResolvedConfig`, with keys and lists sorted, plus a format version and the template version. Raise the format version when the aliases or matching rules change. Order, ids, descriptions and scheme names never change it. A status's category does. Names are compared exactly here: `Peer review` and `Peer Review` are two configurations, because each needs its own map.

Unrelated custom fields are left out, so they do not split groups. A group is shown as `cfg-` and the shortest prefix of at least 4 characters that is unique in the scan.

**A project with a scheme that cannot be read** gets no configuration and no fingerprint either: half a configuration would look like a different one. It is Not assessed unless an Incompatible rule fits.

**Schemes stay known.** Two projects with one fingerprint can use different schemes. The fix backlog is grouped by scheme, because that is what an admin changes.

## 4. Scores

Seven dimensions: issue types, hierarchy, fields, workflows, links, screens, usage. The table on screen shows the five in the mockup; the detail panel shows all seven.

- Each item scores 1 when it matches, 0.75 when a map absorbs the difference, and 0 when it is missing or wrong. These are the items:

| Dimension | Items |
|---|---|
| Issue types | One for each required type (18). Optional types are never scored. A required type that is absent is one item at 0 here and is skipped everywhere else |
| Hierarchy | One for each required type present: 1 at the template's level, else 0 |
| Fields | One for each template field with at least one required type present. Its score is the **lowest** of: name, kind, association with the project for every such type, a context for every such type, and options. Extra options are ignored, a missing option is 0, and an empty option list in the template accepts any |
| Workflows | For each required type present: one for each template status, and one for each template transition whose two statuses were both found. Transitions that touch a missing status are skipped, and the initial transition is ignored. Where the template sets `noGlobalTransitions`, each extra transition adds an item at 0. Where it does not, a global transition to a status satisfies every required transition to it, and each extra status adds an item at 0.75 |
| Links | One for each template link type (4): name, inward and outward together |
| Screens | One for each present field that **people** write: 1 if it is on the create or edit screen of every required type present, else 0. Fields written by automation, integrations, the PTS feed or a transition belong on neither, so they are not counted |

- Score = 100 × total ÷ number of items, **rounded down**, so 100 always means everything matches.
- A map's 0.75 is counted once, at the status. Its transitions then match and score 1. A status in the wrong category scores 0, and its transitions still count.
- A field is "present" when exactly one field stands for it, by exact name, same words, alias or an approved map, even if its kind is wrong.
- With nothing to score, a dimension has 0 items and no percentage. It is neither a gap nor "not read".
- An item nobody could read makes its dimension "not read": no score and no guess.
- Usage is per project, for the fields in section 2: the share filled on at least half of the issues they apply to. Those are the issue types in the template's list for the field (only Epics for Deliverable ID) that have a context for it in this project. There is a gap when 2 × filled is less than the total. It is reported as a gap and never changes the class. With no such issues, or a field that is not present, it is "not measured", not 0.
- Automations, validators and conditions are listed as "check by hand". They are not scored, and the screen says so.

## 5. When a difference can be absorbed

| Match | Rule | Effect |
|---|---|---|
| Exact | Same name and an accepted kind | Matches |
| Same words | Equal once case, spaces and punctuation are ignored, and an accepted kind | Absorbed; a map is suggested |
| Alias | Listed in `lib/estate/aliases.ts`, for example status `Peer Review` for `In review` | Absorbed; a map is suggested |
| Approved | A map a person approved for this configuration | Absorbed |
| Similar | Edit distance 1 or 2 once case, spaces and punctuation are ignored, both names at least 6 letters, same kind | **Not absorbed.** Shown as "may be the same"; counts only once approved |
| Wrong kind or category | Right name, wrong field kind or status category | Wrong: needs a Jira change |

An exact match beats the others. If several fields or statuses could then stand for one template item, nothing is absorbed and all are listed. Two fields with the same exact name are wrong, because the sync refuses them. One field can stand for only one template item. A difference can be absorbed in an issue type, field, status or link type name. An issue type outside the template affects neither the score nor the class of a configuration; section 6 covers the project. A suggestion never applies itself, and only a listed candidate can be approved: any other field is not in the fingerprint, and adding it would lapse the approval at once. A status map belongs to one issue type, because two types can use different workflows.

**Duplicate names across the site.** The sync finds a field by name across the whole site and refuses a template name that two fields share. The scan gives a site warning (`scan_run.warnings`) for each, shown above the results and in the gap report. It changes no class, because the fix is one change for the whole site, but until it is made the sync cannot read even a Conformant project.

## 6. Classes

The first rule that fits wins. Each class carries its reasons.

| Order | Class | Rule |
|---|---|---|
| 1 | Incompatible | Judged only on facts that were read. Team-managed; or archived; or no issues at all; or last updated more than 365 days before the scan, counting UTC calendar dates; or it has issues but none of a type at hierarchy level 1 |
| 2 | Not assessed | Any dimension except usage, the issue count or the Epic count could not be read |
| 3 | Remediable | At least one required item is missing or wrong and no map absorbs it |
| 4 | Mappable | Every difference is absorbed, and there is at least one |
| 5 | Conformant | Every required item matches |

- "Not assessed" is added to the plan's four classes. Without it, a permission error would look like a missing field, or worse, like a pass.
- A project in a Conformant configuration that has issues of an extra type is Mappable: the sync leaves those issues out.
- An extra status in a workflow that allows global transitions scores 0.75, as an absorbed difference does, so it counts towards Mappable even though no map is involved and no Jira change is needed. A configuration whose only difference is such a status is Mappable.
- Rules about activity and Epics belong to the project; the rest belong to the configuration. So a configuration shows the class of its setup and, beside it, how many of its projects are set aside and why. Headline counts use the project's class and add up to the projects scanned.
- For an issue type the project does not have, its workflow, fields and screens are not scored again. One missing type is one gap, not twenty.
- A workflow is compared by shape, not by its name. Transitions are compared after absorbed status names are applied. An extra transition, or one from any status, is wrong where the template allows none, because it gets round a gate.
- Theme and Initiative are optional: a site without Premium cannot have them. Their absence is noted and does not change the class.

## 7. Storage (08.2)

Schema `estate`, in the next free migration: `scan_run` (with `kind`: full, delta or project), `scan_unit` (run, kind, external id, state), `project`, `scheme` (raw JSON and content hash), `project_scheme`, `configuration`, `project_configuration`, `dimension_score` (total, number of items, not read), `gap`, `gap_target` (the things to change for a gap, and the projects on each), `usage_count`, `suggested_map` and, apart from it, `approved_map` (who and when).

- A scan writes under its own run id. Readers use the **complete** scan that **finished** last, so a failed or partial one never replaces it, and a delta that ran during a long full scan does not hide it.
- A partial delta does not carry on once another scan has become the current view: its copied rows are out of date. It is marked failed and a new one starts.
- `scan_unit` is how a partial scan carries on, under the same run id, for up to 7 days. After that a new one starts.
- A delta copies unchanged rows forward into its own run. A `--project` scan is never the current view.
- Scan status: `running`, `complete`, `partial`, `failed`. Two scans never run together: use a Postgres advisory lock, so a crashed scan does not block the next.
- Approving a map works out the class again from the stored configuration, without a new scan.
- Only a complete full scan can mark a project as gone. A partial one never does.
- Approved maps outlive scans. They are tied to the configuration and the item, and lapse when the fingerprint changes.

## 8. Running (08.4, 08.10)

- `npm run estate:scan`, with `--full`, `--delta`, `--project KEY`, `--dry-run` and `--json`. Anything that looks like a credential on the command line is refused, as in the other commands.
- **Budget.** A maximum number of requests per run, from config. When it is reached the scan stops as `partial`, says what is left, and the next run carries on from there.
- Each scheme is fetched once per scan, however many projects share it.
- An answer about one scheme, field or project that cannot be used is recorded as not read too, or it would stop every later scan at the same place. Any other error from Jira, such as 503 or an odd project list, stops the scan as `partial`. A fault in our own code stops it as `failed`.
- `--dry-run` checks the settings and lists what may be sent. It calls neither Jira nor the database.
- `scheme.raw` holds only the parts of a reply the comparison uses, picked by name, so personal data is never written.
- A 403 or 404 on one project or scheme records "not read" and goes on. A 401, or failure to list projects, fails the scan. An empty project list fails it too.
- A delta re-reads the project list and scheme assignments, and fetches only schemes not seen before. It cannot notice an edit inside a known scheme, and its summary says so; the weekly full scan does. Which projects a field context lists is an assignment, so it is read again too. Counts are copied when a project's issue count, last update and schemes are unchanged. A project that is not listed is kept as it was until a full scan.

## 9. Sample estate (08.3)

About 60 invented projects across 4 silos (project category), sharing about 15 configurations: every class, every reason in section 6, and every case below. Written as raw Jira-shaped replies, so the crawler is tested on it, with expected results in a separate file worked out by hand, never copied from the code's output. No real names.

## 10. Screen, exports and suggestions (08.7 to 08.9)

- The screen follows `docs/designs/html/05-estate-discovery.html`, with the app's own components and theme, marked as sample data. It adds "Not assessed" as a class and a detail panel for a configuration.
- It is for platform admins. Until sign-in exists it has a section entry (packet 32): `preview` in `sample`, and no entry in `production`, which means off. Its tests build with `NEXT_PUBLIC_SECTIONS_PREVIEW=1`.
- Where the mockup lists an Incompatible configuration, show projects only. The template is 0.3.0.
- "Rescan now" and "Approve" appear disabled with the reason in the static app; they need the server. "Export gap report" works.
- Percentages are shown rounded, and the counts beside them always add up.
- Exports: `gaps.csv` (one row per configuration and gap) and `fix-backlog.csv` (one row for each thing to change, with every fix it needs and the projects it helps, most first). A row helps the projects that use the thing and are not set aside.
- The thing to change, by gap: an issue type, its issue type scheme; a level, a link type or a duplicate name, the site; a status or transition, the workflow scheme; a field that is missing, of the wrong kind, ambiguous or limited to other types, the field scheme; a missing option or issue type, the context the project uses for that field, or the field when it has none; a screen gap, the edit screen of that issue type.
- One problem is one gap, however many issue types share it. A transition the template lacks is named by its ends, such as `In progress > In test`.
- Exports are UTF-8 with a byte order mark, quoted, and any cell whose first character, after any leading white space, is `=`, `+`, `-` or `@`, or which starts with a tab or carriage return, gets a leading apostrophe, because project names come from outside and spreadsheets run formulas. The full-width signs are not triggers.
- Each site warning (a duplicate name, which section 5 says stops the sync reading even a Conformant project) is a row of `fix-backlog.csv` with the thing `site`, its fix, and as the projects it helps every project that is not set aside. Decided by the orchestrator, 23 December 2026, after the 08.9 review.
- `fix-backlog.csv` also says, for each thing, which items and issue types its fixes are for and, where the scan stored one, the thing's name; a workflow fix names its workflow, and a transition is named by its ends. A gap that names no thing and is not absorbed shows "no thing found" in `gaps.csv`.
- Builder decision 1, as the 08.9 review rules it: usage gaps are in `gaps.csv`, last, one row for each project and field, with no thing to change and the one project; section 4 says a usage gap "is reported as a gap".
- Builder decision 6, as the 08.9 review rules it: 08.9 has no command-line export, because section 8 gives `estate:scan` no export option. 08.10 may add `--export DIR`.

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
| E11 | A field written by people, on no create or edit screen; then a field written by automation | Remediable, in the screens dimension; then no gap |
| E12 | Two projects with one configuration and an extra issue type: one has 5 issues of it, the other none | Configuration Conformant; projects Mappable and Conformant |
| E13 | Team-managed, otherwise perfect | Incompatible |
| E14 | Archived, otherwise perfect | Incompatible |
| E15 | Last updated 365 days before the scan, then 366 | Conformant, then Incompatible |
| E16 | No issues; then issues but no Epic-level one; then one Epic | Incompatible, Incompatible, Conformant |
| E17 | 403 on the workflow scheme | Not assessed, never Remediable or Conformant |
| E18 | E17, and archived | Incompatible |
| E19 | The Evidence type is missing | Remediable with one gap, not one for each field |
| E20 | The PDLC workflow with a transition from any status | Remediable, workflows below 100 |
| E21 | The template's workflow under another name | Conformant |
| E22 | No Theme or Initiative level | Conformant, with a note |
| E23 | The scoring function with 199 of 200 items matching | 99, not 100 |
| E24 | Deliverable ID present but filled on 49%, then 50%, of Epics | A usage gap, then none; class unchanged |
| E25 | E01 with every list in another order and other ids | Same fingerprint |
| E26 | E01 with one status category changed; one transition removed; one context changed | Three different fingerprints |
| E27 | E01 with an unrelated custom field | Same fingerprint |
| E28 | Two projects, same configuration, different workflow schemes, one status missing and one extra transition | One configuration, two backlog rows: the two gaps on one scheme share a row |
| E29 | 50 projects sharing one workflow scheme | That scheme is fetched once |
| E30 | Budget reached half way | `partial`; the last complete scan still shown; the next run finishes it; no project marked gone |
| E31 | A complete full scan without a project seen before | Marked gone; it returns if a later scan lists it |
| E32 | An empty project list | The scan fails and nothing is marked gone |
| E33 | Two scans started together | One runs, the other refuses |
| E34 | A project named `=HYPERLINK("x")` | The exported cell starts with an apostrophe |
| E35 | Any request not in section 2 | Refused before it is sent |
| E36 | An approved map, then the fingerprint changes | The map lapses and is suggested again |
| E38 | A missing field and an unreadable workflow | Not assessed |
| E39 | The issue count could not be read | Not assessed |
| E40 | Insight reports 40 issues and the count says 0 | Not assessed |
| E41 | A new link type unrelated to the template is added to the site | No fingerprint changes |
| E42 | `JIRA_DISCOVERY_SCOPES` missing, or with `manage:jira-configuration` | Refuses to start |
| E43 | Raw replies with names, emails and a user's board | None of them in any table |
| E44 | A `--project` scan after a full one | The current view is still the full scan |
| E45 | Two custom fields both named exactly `Deliverable ID` | Remediable, both listed |
| E46 | The field scheme gives Risk Tier to Epics only | Remediable, and another fingerprint |
| E37 | The whole sample estate | Class counts equal the hand-worked file and add up to the projects scanned |

## 12. Done when

Every case passes, the existing verifier tests are unchanged, the migration applies to a fresh database and regenerating it changes nothing, and no test uses the network.
