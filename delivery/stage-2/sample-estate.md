# Sample estate: the expected results, worked by hand

Task 08.3, for work packet 08 (Jira estate discovery). Section 9 of the packet asks for about 60 invented projects across 4 silos sharing about 15 configurations, with expected results worked out by hand. This file shows the working. The same figures are typed into `prototypes/delivery-intelligence/lib/estate/sample/expected.ts`. No program scored this estate. The only machine checks are arithmetic (a total, a rounded-down score, a sum of counts) and a test that the data says what this file assumes.

The scan date is 20 December 2026, 09:00 UTC (`SCAN_AT`). The template is 0.3.0. The estate has 60 projects, 16 configurations (A to P), 4 silos of 15 projects each, and a site of invented fields, issue types, schemes and link types. Every name is invented. Addresses use `.invalid`.

## 1. How many items the template gives

Counted from `lib/jira/template.ts`, by hand, then confirmed by a test that counts the same lists.

- **Issue types: 18.** The template has 20 types. Theme and Initiative are optional and never scored. 20 - 2 = 18.
- **Hierarchy: 18.** One for each required type present. With all 18 present, 18.
- **Fields: 41.** The template has 41 fields. Each has at least one required type in its list, so each counts when all 18 types are present.
- **Links: 4.** Provides, Needs, Evidences, Delivers.
- **Screens: 29.** One for each field that people write. 41 fields, of which 12 are written by something else (automation 4: Stage Gate Cleared, Accepted By, Review Role, PDLC Stage = 4; integration 5: Evidence Kind, Evidence Result, Source System, Source Reference, Observed At; portfolio feed 1: Reported RAG; transition 2: Return Reason, Rejection Reason; 4 + 5 + 1 + 2 = 12). 41 - 12 = 29.
- **Workflows: 144.** For each required type present: statuses plus transitions. The initial transition is not in the template's list.

| Workflow | Statuses | Transitions | Items for one type | Required types using it | Items |
|---|---|---|---|---|---|
| PDLC | 6 (five stages and Closed) | 9 (five forward, four back) | 15 | 1 (Tech Deliverable) | 15 |
| Outcome | 4 | 4 | 8 | 1 | 8 |
| Criterion | 3 | 3 | 6 | 1 | 6 |
| Delivery | 5 | 6 | 11 | 3 (Story, New Feature, Improvement) | 33 |
| Task | 3 | 3 | 6 | 4 (Epic, Task, Spike, Sub-task; Theme and Initiative are optional) | 24 |
| Defect | 5 | 5 | 10 | 2 (Bug, Production Issue) | 20 |
| Risk | 4 | 5 | 9 | 1 | 9 |
| Dependency | 5 | 6 | 11 | 1 | 11 |
| Milestone | 3 | 3 | 6 | 1 | 6 |
| Evidence | 1 | 0 | 1 | 1 | 1 |
| Review | 3 | 2 | 5 | 1 | 5 |
| Work Product | 3 | 3 | 6 | 1 | 6 |

15 + 8 + 6 + 33 + 24 + 20 + 9 + 11 + 6 + 1 + 5 + 6 = 144.

A score is 100 x total / items, rounded down. 100 therefore means every item matches.

## 2. Readings chosen where the packet was not clear

An independent review on 20 December 2026 agreed with these, apart from part of 6 and of 15, corrected below. The packet now says the same.

1. **A transition whose status was absorbed by a map counts 1.** Section 4 gives 0.75 for "a map absorbs the difference", and section 6 says transitions are compared after the maps are applied. I read it as: the difference is scored once, at the status (0.75), and the transitions then match. Touches C.
2. **A status with the right name and the wrong category scores 0, and its transitions still count at 1.** The status is found, so "transitions that touch a missing status are skipped" does not apply. Touches E.
3. **An extra transition where the template allows none is one item at 0.** A transition that is not in the template and not global (D: In progress to In test) and one from any status (M: Reset) are each one item. Touches D, M.
4. **A "present" field, for the screens dimension, is one that resolved to exactly one candidate** by exact name, same words, alias or an approved map, even if its kind is wrong. A field that is missing, only similar, ambiguous (two same-words) or duplicated (two exact names) is not present, and has no screens item. Its create or edit screen is not asked about. Touches G (present, 29 items) and H, I, P (not present, 28 items). The screens item for a present field needs the field on the create or edit screen of every required type in the template's list for it.
5. **Usage of a field that is not present is "not measured".** Touches the projects of H, I and P.
6. **Which issues a usage field applies to.** Deliverable ID: Epic. Outcome ID: Story, New Feature, Task, Bug, Improvement, Spike, Production Issue. Pod: Epic and those. Risk Tier: Tech Deliverable, Epic and those. Each Core Four seat: Tech Deliverable. Only issue types with a context for the field in that project count, because nobody can fill it on the others. So Deliverable ID is not measured in J, which has no context for Epic. A field filled on all issues it applies to is the default.
7. **The fingerprint covers every issue type of the project's scheme** (name and level), because section 3 says `issueTypes` without limiting them to the template's. So configuration O, the template plus Customer Request, is its own configuration, and case E12 says it is Conformant. Touches O.
8. **A project whose scheme cannot be read has no configuration letter** (CALENDULA, DAISY, EDELWEISS). A project whose configuration was read but whose counts were not (FOXGLOVE, GENTIAN, HELIOTROPE) keeps letter A.
9. **A project that is archived and also unreadable is Incompatible, with the one reason `archived`** (DAISY). Rule 1 wins and carries only its own reasons.
10. **Not assessed has four reasons:** a dimension not read (`not-read:workflows`), the issue count not read (insight missing), the Epic count not read (the count answers 403), and a count of 0 while insight reports issues (`count-mismatch`).
11. **Reason codes** are in `CLASS_REASONS` in `lib/estate/types.ts`. Section 6 below gives the rule for each.
12. **The fix backlog "projects helped"** is the configuration's projects that sit on that thing and are not set aside. Rows are ordered by projects helped, most first. The order of rows that help as many is only this file's. There is one row for each thing to change, with every fix it needs: D has two gaps, both on its workflow scheme, so they share a row. A map that only needs approving is listed under suggested maps, not in the backlog.
13. **Link types belong to the site**, so every configuration scores 4 of 4 on links. A missing link type would lower every configuration at once; the estate has no such defect, and `withoutLinkType` in `cases.ts` makes one.
14. **Two statuses named In review exist** (configuration E has it in category done, the rest in progress). Jira itself would refuse the second. The sample does it so one estate holds every class.
15. **The Default Workflow Scheme** has no id and is given in full inside the association (VERBENA). As in Atlassian's example, every other association carries the scheme's mappings too. The packet still has each fetched by its id, so that a refusal (CALENDULA) is recorded as one.
16. **A project with no `insight` in its reply** (FOXGLOVE) stands for the experimental expand being missing. `withoutExperimental` in `cases.ts` removes `insight` and the archived flag from every project.

## 3. The configurations

Every configuration is A with one change (B to P). Items are the section 1 numbers unless shown.

| Cfg | What differs from A | Dimension that moves | Total / items | Score | Class |
|---|---|---|---|---|---|
| A | Nothing: the template exactly | none | all full | 100 | Conformant |
| B | No Theme or Initiative | none (optional types are never scored) | all full | 100 | Conformant, note optional types absent (E22) |
| C | Status `Peer Review` for `In review` in the Delivery workflow | Workflows | 143.25 / 144 | 99 | Mappable |
| D | Delivery workflow has no `In review`, and a transition In progress to In test | Workflows | 132 / 138 | 95 | Remediable |
| E | `In review` is in category done | Workflows | 141 / 144 | 97 | Remediable |
| F | Field `deliverable-id`, short text | Fields | 40.75 / 41 | 99 | Mappable |
| G | Field `Deliverable ID` is a number | Fields | 40 / 41 | 97 | Remediable |
| H | Field `Deliverable IDs`, no exact one | Fields, Screens | 40 / 41; 28 / 28 | 97; 100 | Remediable |
| I | `deliverable-id` and `DELIVERABLE ID`, no exact one | Fields, Screens | 40 / 41; 28 / 28 | 97; 100 | Remediable |
| J | The exact field has no context for Epic | Fields | 40 / 41 | 97 | Remediable |
| K | Governance Mode Advice on no create or edit screen | Screens | 28 / 29 | 96 | Remediable |
| L | No Evidence issue type | Issue types, Hierarchy, Fields, Workflows, Screens | see below | 94 on issue types | Remediable |
| M | PDLC workflow has a transition from any status | Workflows | 144 / 145 | 99 | Remediable |
| N | Risk Tier has no option T4 | Fields | 40 / 41 | 97 | Remediable |
| O | An extra type, Customer Request | none | all full | 100 | Conformant |
| P | Two fields both named exactly `Deliverable ID` | Fields, Screens | 40 / 41; 28 / 28 | 97; 100 | Remediable |

### The working for each change

**C.** Delivery is used by 3 required types (Story, New Feature, Improvement). In each, the status In review scores 0.75 instead of 1, a loss of 0.25. Its transitions are compared after the map is applied and score 1 (reading 1). 144 - 3 x 0.25 = 143.25. 100 x 143.25 / 144 = 99.48, so 99. The class is Mappable because every difference is absorbed and there is one. The suggested map is the alias In review for Peer Review.

**D.** The Delivery workflow keeps 4 statuses (To do, In progress, In test, Done) and has 4 transitions: Start (To do to In progress), Fail test (In test to In progress), Done (In test to Done), and Send to test (In progress to In test), which the template does not have. For one type: statuses 5 items, of which 4 score 1 and In review scores 0, so 4. The template's transitions are 6; Submit for review, Start test and Rework touch In review, which is missing, so they are skipped; Start, Fail test and Done remain, 3 items at 1, so 3. The extra transition adds 1 item at 0. One type: 5 + 3 + 1 = 9 items, 4 + 3 + 0 = 7 total. Three types: 27 items, 21 total. Whole dimension: items 144 - 33 + 27 = 138; total 144 - 33 + 21 = 132. 100 x 132 / 138 = 95.65, so 95.

**E.** In review is in category done, so the status is wrong and scores 0 on each of 3 types. Its transitions are all there. 144 - 3 = 141. 100 x 141 / 144 = 97.9, so 97.

**F.** Deliverable ID is found as `deliverable-id`, kind short text, a same-words match: 0.75. Name, kind, association, contexts and options are the lowest of; the lowest is 0.75. 40 fields at 1 + 0.75 = 40.75 of 41. 100 x 40.75 / 41 = 99.39, so 99. Screens: the field is present and on the screens of its types, so 29 of 29. Class Mappable; the suggested map is same words.

**G.** Deliverable ID is found by exact name, but the kind is a number where short text is wanted. The kind score is 0, so the item is 0. 40 of 41; 100 x 40 / 41 = 97.56, so 97. The field is present (reading 4), so screens are 29 of 29.

**H.** `Deliverable IDs` is only similar (edit distance 1, both over 6 letters, same kind). Similar is never absorbed, so Deliverable ID has no match: item 0, 40 of 41, 97. Not present, so screens have 28 items: 28 of 28, 100. The map `Deliverable IDs` for `Deliverable ID` is suggested and is "may be the same" until approved. With it approved (E08), the item is 0.75: 40.75 of 41, 99, screens 29 of 29, and the class is Mappable.

**I.** Two fields are the same words as Deliverable ID (`deliverable-id`, `DELIVERABLE ID`), no exact one. With several candidates nothing is absorbed and both are listed: item 0, 40 of 41, 97, class Remediable. Not present, so screens 28 of 28.

**J.** The exact field is there, but its contexts cover only Tech Deliverable. For Epic, the context score is 0, so the item is 0. 40 of 41, 97. Present, so screens 29 of 29.

**K.** 28 of the 29 people-written fields are on a create or edit screen of every type in their list. Governance Mode Advice (only on Tech Deliverable) is on neither: 0. 28 of 29. 100 x 28 / 29 = 96.55, so 96.

**L.** Evidence is missing.
- Issue types: 17 at 1, Evidence at 0: 17 of 18; 100 x 17 / 18 = 94.4, so 94.
- Hierarchy: one item for each required type present, 17, all at the right level: 17 of 17, 100.
- Fields: a field counts only when a required type from its list is present. Six fields exist only for Evidence (Evidence Kind, Evidence Result, Evidence Conditions, Source System, Source Reference, Observed At). 41 - 6 = 35 of 35, 100. PDLC Stage is on PDLC Review and Evidence, so it counts.
- Workflows: the Evidence workflow has 1 item and is not scored again. 144 - 1 = 143 of 143, 100.
- Links: 4 of 4. Screens: Evidence Conditions is the one people-written field only on Evidence: 29 - 1 = 28 of 28, 100.
- One gap (the missing type), not one for each field.

**M.** The PDLC workflow has one more transition, Reset, from any status. PDLC does not allow global transitions, so it is one extra item at 0. 144 of 145; 100 x 144 / 145 = 99.31, so 99.

**N.** Risk Tier has options T1, T2, T3 but not T4. The template's options are T1 to T4; a missing option is 0. 40 of 41, 97. N has its own context for the field, listing UMBEL and VERBENA. The site's global context has T4, but it does not count for a project with a context of its own.

**O.** Customer Request is not in the template, so it is not scored. Everything else is A. The configuration is Conformant. A project in O that has issues of that type is Mappable, because the sync leaves them out (WOAD, 5 issues). A project with none stays Conformant (XERANTH). That is case E12.

**P.** The site has two fields named exactly `Deliverable ID`, both short text. Two fields with one exact name are wrong, because the sync refuses them. Item 0, 40 of 41, 97. Not present, so screens 28 of 28.

### Gaps of each configuration

| Cfg | Gap | Kind |
|---|---|---|
| C | Status In review, in the Delivery workflow, is Peer Review | absorbed |
| D | Status In review is missing from the Delivery workflow | missing |
| D | Extra transition In progress > In test in the Delivery workflow | wrong |
| E | Status In review is in category done | wrong |
| F | Deliverable ID is `deliverable-id` | absorbed |
| G | Deliverable ID is a number field | wrong |
| H | Deliverable ID is missing (Deliverable IDs may be the same) | missing |
| I | Deliverable ID: two same-words fields | ambiguous |
| J | Deliverable ID has no context for Epic | missing |
| K | Governance Mode Advice is on no create or edit screen | missing |
| L | Evidence issue type | missing |
| M | Global transition Reset in the PDLC workflow | wrong |
| N | Risk Tier has no option T4 | missing |
| P | Deliverable ID: two fields with the same exact name | wrong |

Configurations A, B and O have no gap. B carries the note "optional types absent". O carries the note "extra type: Customer Request".

### Projects set aside inside a configuration

| Cfg | Set aside, by reason |
|---|---|
| A | stale 1 (BIRCH), no-issues 1 (CEDAR), no-epic-level-issues 1 (CYPRESS), archived 1 (HOLLY), issue-count-not-read 1 (FOXGLOVE), epic-count-not-read 1 (GENTIAN), count-mismatch 1 (HELIOTROPE): 7 of 21 |
| C | archived 1 (VETCH): 1 of 4 |
| O | extra-type-issues 1 (WOAD): 1 of 2 |

A has 21 projects: 18 in the roster plus FOXGLOVE, GENTIAN and HELIOTROPE. 18 + 3 = 21. 21 - 7 set aside = 14 Conformant.

## 4. The sixty projects

Columns: key, name, silo, configuration letter, class, reasons, issues in the project, usage. "Not read" means usage is not read for this project because it is Incompatible or Not assessed.

| Key | Name | Silo | Cfg | Class | Reasons | Issues | Usage |
|---|---|---|---|---|---|---|---|
| ALDER | Alder Ledger | Harbour | A | conformant | all-match | 104 | - |
| ASPEN | Aspen Intake | Meadow | A | conformant | all-match | 104 | - |
| BEECH | Beech Archive | Granite | A | conformant | all-match | 104 | - |
| BIRCH | Birch Records | Lantern | A | incompatible | stale | 104 | not read |
| CEDAR | Cedar Pilot | Harbour | A | incompatible | no-issues | 0 | not read |
| CYPRESS | Cypress Support | Meadow | A | incompatible | no-epic-level-issues | 30 | not read |
| ELM | Elm Starter | Granite | A | conformant | all-match | 6 | not measured: Core Four |
| FIR | Fir Metrics | Lantern | A | conformant | all-match | 194 | gap deliverableId 49/100 |
| FIG | Fig Forecast | Harbour | A | conformant | all-match | 194 | - |
| HOLLY | Holly Hold | Meadow | A | incompatible | archived | 104 | not read |
| HAZEL | =HYPERLINK(\"x\") | Granite | A | conformant | all-match | 104 | - |
| IVY | Ivy Gateway | Lantern | A | conformant | all-match | 104 | - |
| JUNIPER | Juniper Desk | Harbour | A | conformant | all-match | 104 | - |
| LARCH | Larch Net | Meadow | A | conformant | all-match | 104 | gap pod 0/100 |
| LINDEN | Linden Flow | Granite | A | conformant | all-match | 104 | gap core.risk-lead 1/4 |
| MAPLE | Maple Core | Lantern | A | conformant | all-match | 104 | - |
| OAK | Oak Bridge | Harbour | A | conformant | all-match | 104 | gap outcomeId 44/90 |
| SPRUCE | Spruce Lab | Meadow | A | conformant | all-match | 100 | not measured: Core Four |
| FOXGLOVE | Foxglove Dock | Granite | A | not-assessed | issue-count-not-read | 104 | not read |
| GENTIAN | Gentian Yard | Lantern | A | not-assessed | epic-count-not-read | 104 | not read |
| HELIOTROPE | Heliotrope Quay | Harbour | A | not-assessed | count-mismatch | 40 | not read |
| QUILL | Quill Court | Meadow | B | conformant | all-match (note: optional-types-absent) | 104 | - |
| REED | Reed Mill | Granite | B | conformant | all-match (note: optional-types-absent) | 104 | - |
| SEDGE | Sedge Row | Lantern | B | conformant | all-match (note: optional-types-absent) | 104 | - |
| TANSY | Tansy Lane | Harbour | C | mappable | differences-absorbed | 104 | - |
| THYME | Thyme Walk | Meadow | C | mappable | differences-absorbed | 104 | - |
| TEASEL | Teasel Green | Granite | C | mappable | differences-absorbed | 104 | gap riskTier 0/104 |
| VETCH | Vetch Field | Lantern | C | incompatible | archived | 104 | not read |
| YARROW | Yarrow Hall | Harbour | D | remediable | required-item-missing-or-wrong | 104 | - |
| ZINNIA | Zinnia Wharf | Meadow | D | remediable | required-item-missing-or-wrong | 104 | - |
| ANISE | Anise Court | Granite | D | remediable | required-item-missing-or-wrong | 104 | - |
| BASIL | Basil Gate | Lantern | D | remediable | required-item-missing-or-wrong | 104 | - |
| CLOVER | Clover Heights | Harbour | E | remediable | required-item-missing-or-wrong | 104 | - |
| DILL | Dill Point | Meadow | E | remediable | required-item-missing-or-wrong | 104 | - |
| ELDER | Elder Cross | Granite | F | mappable | differences-absorbed | 104 | - |
| FENNEL | Fennel Rise | Lantern | F | mappable | differences-absorbed | 104 | - |
| GORSE | Gorse Bank | Harbour | F | mappable | differences-absorbed | 104 | - |
| HEATH | Heath Rest | Meadow | G | remediable | required-item-missing-or-wrong | 104 | - |
| IRIS | Iris Bend | Granite | G | remediable | required-item-missing-or-wrong | 104 | - |
| JASMINE | Jasmine Cove | Lantern | H | remediable | required-item-missing-or-wrong | 104 | not measured: deliverableId |
| KALE | Kale Dene | Harbour | H | remediable | required-item-missing-or-wrong | 104 | not measured: deliverableId |
| LOVAGE | Lovage Stair | Meadow | I | remediable | required-item-missing-or-wrong | 104 | not measured: deliverableId |
| MINT | Mint Yard | Granite | J | remediable | required-item-missing-or-wrong | 104 | not measured: deliverableId |
| NETTLE | Nettle Hythe | Lantern | J | remediable | required-item-missing-or-wrong | 104 | gap pod 0/100; not measured: deliverableId |
| ORACH | Orach Close | Harbour | K | remediable | required-item-missing-or-wrong | 104 | - |
| PANSY | Pansy Row | Meadow | K | remediable | required-item-missing-or-wrong | 104 | - |
| QUINCE | Quince Orchard | Granite | L | remediable | required-item-missing-or-wrong | 104 | - |
| RUE | Rue Mews | Lantern | L | remediable | required-item-missing-or-wrong | 104 | - |
| SAGE | Sage Terrace | Harbour | M | remediable | required-item-missing-or-wrong | 104 | - |
| TARRAGON | Tarragon Pier | Meadow | M | remediable | required-item-missing-or-wrong | 104 | - |
| UMBEL | Umbel Reach | Granite | N | remediable | required-item-missing-or-wrong | 104 | - |
| VERBENA | Verbena Spur | Lantern | N | remediable | required-item-missing-or-wrong | 104 | - |
| WOAD | Woad Lock | Harbour | O | mappable | extra-type-issues | 109 | - |
| XERANTH | Xeranth Weir | Meadow | O | conformant | all-match | 104 | - |
| YUCCA | Yucca Steps | Granite | P | remediable | required-item-missing-or-wrong | 104 | not measured: deliverableId |
| ZEDOARY | Zedoary Isle | Lantern | none | incompatible | team-managed | 104 | not read |
| ARNICA | Arnica Bay | Harbour | none | incompatible | team-managed | 104 | not read |
| CALENDULA | Calendula Dell | Meadow | none | not-assessed | not-read:workflows | 104 | not read |
| DAISY | Daisy Ford | Granite | none | incompatible | archived | 104 | not read |
| EDELWEISS | Edelweiss Peak | Lantern | none | not-assessed | not-read:workflows | 104 | not read |

Count of the table by hand: Harbour 15, Meadow 15, Granite 15, Lantern 15 (15 x 4 = 60).

## 5. Class counts

| Class | Projects | Count |
|---|---|---|
| Conformant | A: ALDER, ASPEN, BEECH, ELM, FIR, FIG, HAZEL, IVY, JUNIPER, LARCH, LINDEN, MAPLE, OAK, SPRUCE (14); B: QUILL, REED, SEDGE (3); O: XERANTH (1) | 18 |
| Mappable | C: TANSY, THYME, TEASEL (3); F: ELDER, FENNEL, GORSE (3); O: WOAD (1) | 7 |
| Remediable | D: YARROW, ZINNIA, ANISE, BASIL (4); E: CLOVER, DILL (2); G: HEATH, IRIS (2); H: JASMINE, KALE (2); I: LOVAGE (1); J: MINT, NETTLE (2); K: ORACH, PANSY (2); L: QUINCE, RUE (2); M: SAGE, TARRAGON (2); N: UMBEL, VERBENA (2); P: YUCCA (1) | 22 |
| Not assessed | CALENDULA, EDELWEISS, FOXGLOVE, GENTIAN, HELIOTROPE | 5 |
| Incompatible | BIRCH, CEDAR, CYPRESS, HOLLY, VETCH, DAISY, ZEDOARY, ARNICA | 8 |
| **Total** | | **60** |

18 + 7 = 25; 25 + 22 = 47; 47 + 5 = 52; 52 + 8 = 60. The projects scanned are 60.

Configuration classes: Conformant A, B, O (3); Mappable C, F (2); Remediable D, E, G, H, I, J, K, L, M, N, P (11). 3 + 2 + 11 = 16 configurations. Not assessed and Incompatible are classes of a project, not of a configuration, so no configuration has them.

Projects in a configuration: A 21, B 3, C 4, D 4, E 2, F 3, G 2, H 2, I 1, J 2, K 2, L 2, M 2, N 2, O 2, P 1 = 55. The other 5 have none: ZEDOARY and ARNICA (team-managed, nothing to read) and CALENDULA, DAISY and EDELWEISS (a scheme refused). 55 + 5 = 60.

## 6. Reasons

| Code | Class | Rule it stands for |
|---|---|---|
| team-managed | Incompatible | Rule 1: team-managed (ZEDOARY, ARNICA) |
| archived | Incompatible | Rule 1: archived (HOLLY, VETCH, DAISY) |
| no-issues | Incompatible | Rule 1: no issues at all (CEDAR) |
| stale | Incompatible | Rule 1: last update more than 365 days before the scan, UTC dates (BIRCH) |
| no-epic-level-issues | Incompatible | Rule 1: issues, but none of a type at hierarchy level 1 (CYPRESS) |
| not-read:workflows | Not assessed | Rule 2: a dimension could not be read (CALENDULA, EDELWEISS) |
| issue-count-not-read | Not assessed | Rule 2: the issue count was not in the reply (FOXGLOVE) |
| epic-count-not-read | Not assessed | Rule 2: the Epic count was refused (GENTIAN) |
| count-mismatch | Not assessed | Section 2: insight reports 40 issues, the count says 0 (HELIOTROPE) |
| required-item-missing-or-wrong | Remediable | Rule 3 |
| differences-absorbed | Mappable | Rule 4 |
| extra-type-issues | Mappable | Section 6: a Conformant configuration, a project with issues of an extra type (WOAD) |
| all-match | Conformant | Rule 5 |

The note `optional-types-absent` goes with B's projects and never changes a class (E22).

The two dates for E15: the scan is on 20 December 2026. 20 December 2025 is 365 days earlier (2026 is not a leap year; 365 = the days from 20 December 2025 to 20 December 2026). BEECH was last updated at 01:00 UTC on 20 December 2025: 365 days by the calendar, not more than 365, so it is Conformant. That is 365 days and 8 hours before the scan, so code that counts hours gets it wrong. BIRCH was last updated at 10:00 UTC on 19 December 2025: 366 days, so it is Incompatible.

## 7. Usage

The usage items are Deliverable ID, Outcome ID, Pod, Risk Tier and the four Core Four seats: 8. A gap is `2 x filled < total`. With nothing to measure it is "not measured", never a gap.

The usual project (counts: Tech Deliverable 4, Epic 10, Story 60, Task 20, Bug 10 = 104 issues), everything filled:

| Item | Applies to | Total | Filled | 2 x filled | Gap |
|---|---|---|---|---|---|
| Deliverable ID | Epic | 10 | 10 | 20 | no |
| Outcome ID | Story, Task, Bug: 60 + 20 + 10 | 90 | 90 | 180 | no |
| Risk Tier | Tech Deliverable, Epic, Story, Task, Bug: 4 + 10 + 90 | 104 | 104 | 208 | no |
| Pod | Epic, Story, Task, Bug: 10 + 90 | 100 | 100 | 200 | no |
| each Core Four seat | Tech Deliverable | 4 | 4 | 8 | no |

The projects that differ:

| Project | Item | Filled of total | 2 x filled | Gap | Why it is there |
|---|---|---|---|---|---|
| FIR | Deliverable ID | 49 of 100 Epics | 98 < 100 | yes | E24, 49% |
| FIG | Deliverable ID | 50 of 100 Epics | 100, not < 100 | no | E24, 50% |
| LARCH | Pod | 0 of 100 | 0 < 100 | yes | a field nobody uses |
| LINDEN | Risk Lead seat | 1 of 4 | 2 < 4 | yes | one seat in four |
| OAK | Outcome ID | 44 of 90 (Story 30 + Task 10 + Bug 4) | 88 < 90 | yes | just under |
| OAK | Risk Tier | 52 of 104 (4 + 10 + 30 + 6 + 2) | 104, not < 104 | no | just enough |
| TEASEL | Risk Tier | 0 of 104 | 0 < 104 | yes | a gap in a Mappable project; the class stays Mappable |
| NETTLE | Pod | 0 of 100 | 0 < 100 | yes | a gap in a Remediable project; the class stays Remediable |
| ELM | Core Four, four seats | no Tech Deliverable issue | | not measured | one Epic, 5 Stories |
| SPRUCE | Core Four, four seats | no Tech Deliverable issue | | not measured | 20 Epics, 80 Stories |
| JASMINE, KALE, LOVAGE, YUCCA | Deliverable ID | field not present | | not measured | H, I, P (reading 5) |
| MINT, NETTLE | Deliverable ID | no context for Epic | | not measured | J (reading 6) |

ELM: Epic 1, Story 5: Deliverable ID 1 of 1, Outcome ID 5 of 5, Risk Tier 6 of 6, Pod 6 of 6, all filled. SPRUCE: Epic 20, Story 80: Deliverable ID 20 of 20, Outcome ID 80 of 80, Risk Tier 100 of 100, Pod 100 of 100.

Usage gaps in all: six projects with one gap each (FIR, LARCH, LINDEN, OAK, TEASEL, NETTLE), so 6. All six keep their class.

## 8. The fix backlog

One row for each thing to change, with the projects helped. Most projects helped first; rows that help as many are in letter order here, which no test may rely on. The locator is the key a test uses on `Site.locators` to find the scheme's or the context's id.

| Rank | Fix | Thing to change | Locator | Cfg | Helps |
|---|---|---|---|---|---|
| 1 | Add status In review to Delivery, with its transitions; remove the transition In progress to In test | workflow scheme | `ws:D:1` | D | YARROW, ZINNIA (2) |
| 2 | The same fix | workflow scheme | `ws:D:2` | D | ANISE, BASIL (2) |
| 3 | Move status In review to category in progress | workflow scheme | `ws:E:1` | E | CLOVER, DILL (2) |
| 4 | Associate a short-text field named Deliverable ID in place of the number field | field scheme | `fs:G:1` | G | HEATH, IRIS (2) |
| 5 | Associate a field named exactly Deliverable ID, in place of Deliverable IDs (or approve the map) | field scheme | `fs:H:1` | H | JASMINE, KALE (2) |
| 6 | Give Epic to the context of Deliverable ID these projects use, or add them to one that has it | field context | `context:deliverableId:Tech Deliverable` | J | MINT, NETTLE (2) |
| 7 | Put Governance Mode Advice on the edit screen of Tech Deliverable | screen | `screen:K:1:tech-deliverable:edit` | K | ORACH, PANSY (2) |
| 8 | Add the issue type Evidence, with its workflow, fields and screen | issue type scheme | `its:L:1` | L | QUINCE, RUE (2) |
| 9 | Remove the transition Reset from the PDLC workflow | workflow scheme | `ws:M:1` | M | SAGE, TARRAGON (2) |
| 10 | Add option T4 to the context of Risk Tier | field context | `context:riskTier:Any issue type without T4` | N | UMBEL, VERBENA (2) |
| 11 | Keep one field for Deliverable ID | field scheme | `fs:I:1` | I | LOVAGE (1) |
| 12 | Keep one field named exactly Deliverable ID | field scheme | `fs:P:1` | P | YUCCA (1) |

Rows 1 and 2 are case E28: one configuration, two workflow schemes, two backlog rows. Rows 1 to 10 each help 2 projects, ordered by letter (D, D, E, G, H, J, K, L, M, N); rows 11 and 12 help 1, ordered I, P. 12 rows: 10 + 2.

Every Remediable configuration has at least one row (D, E, G, H, I, J, K, L, M, N, P: 11 configurations, 12 rows because D has two). Each Remediable project of a configuration appears under exactly one row of it.

C and F need no Jira change: their differences are absorbed.

## 9. Suggested maps

| Cfg | Item | Template | Found | Match | Absorbed |
|---|---|---|---|---|---|
| C | status (workflow Delivery) | In review | Peer Review | alias | yes |
| F | field | Deliverable ID | deliverable-id | same words | yes |
| H | field | Deliverable ID | Deliverable IDs | similar | no, until approved (E08) |

I has two candidates and no suggestion: both are listed. The status map for C is suggested for each issue type on the Delivery workflow: Story, New Feature and Improvement.

**Site warning.** Three fields on the site are named exactly `Deliverable ID` (the right one, G's number field and P's second). The sync looks fields up by name across the site and refuses a duplicate, so the scan warns about it. It changes no class.

## 10. The cases

| Case | Shown as |
|---|---|
| E01 | ALDER |
| E02 | TANSY, THYME, TEASEL (configuration C) |
| E03 | YARROW, ZINNIA, ANISE, BASIL (D) |
| E04 | CLOVER, DILL (E) |
| E05 | ELDER, FENNEL, GORSE (F) |
| E06 | HEATH, IRIS (G) |
| E07 | JASMINE, KALE (H) |
| E08 | E07's projects with `E08_APPROVED_MAP` |
| E09 | LOVAGE (I) |
| E10 | MINT, NETTLE (J) |
| E11 | ORACH, PANSY (the gap), ALDER (an automation field on no screen, no gap) |
| E12 | WOAD (5 issues of the extra type), XERANTH (none) |
| E13 | ZEDOARY, ARNICA |
| E14 | HOLLY |
| E15 | BEECH (365 days), BIRCH (366) |
| E16 | CEDAR, CYPRESS, ELM |
| E17 | CALENDULA |
| E18 | DAISY |
| E19 | QUINCE, RUE (L) |
| E20 | SAGE, TARRAGON (M) |
| E21 | ASPEN (its own copies of every scheme) |
| E22 | QUILL, REED, SEDGE (B) |
| E23 | A value, not estate data: `E23_VECTOR` |
| E24 | FIR (49%), FIG (50%) |
| E25 | `E25_BUILD` (turn every list round, give every record another id); ASPEN is the same in one estate |
| E26 | `e26StatusCategory`, `e26TransitionRemoved`, `e26ContextChanged` |
| E27 | `e27UnrelatedField` |
| E28 | YARROW, ZINNIA against ANISE, BASIL |
| E29 | `e29FiftyOnOneScheme` |
| E30 | Cannot be data: a budget belongs to the crawler. The whole estate is the data. |
| E31 | `e31ProjectGone` (MAPLE), `e31ProjectReturns` |
| E32 | `e32EmptyProjectList` |
| E33 | Cannot be data: a database lock, no Jira reply. |
| E34 | HAZEL, named `=HYPERLINK("x")` |
| E35 | `E35_UNLISTED_REQUESTS`; the fake throws on each |
| E36 | `e36ConfigEdited`, with `E08_APPROVED_MAP` |
| E37 | The whole estate against `EXPECTED_*` in `expected.ts` |
| E38 | EDELWEISS |
| E39 | FOXGLOVE (no insight), GENTIAN (the Epic count is refused) |
| E40 | HELIOTROPE |
| E41 | `e41UnrelatedLinkType` |
| E42 | Cannot be data: an environment variable and a command line. |
| E43 | `PERSONAL_MARKERS` in the raw replies |
| E44 | Cannot be data: which scan is current is a database matter. The whole estate is the data. |
| E45 | YUCCA (P) |
| E46 | `e46FieldOnOneType` |

Four cases cannot be shown as data: E30, E33, E42, E44. E23 and E25 are values and builder options rather than projects, E08 is an approval on top of E07, and E35 is a list of requests for the fake to refuse.

## 11. Personal data (E43)

Ten invented people. Their names, emails (two keep theirs private) and avatar addresses appear in: every project's lead; the `archivedBy` of the three archived projects; the last modifier of every workflow scheme that has an id and the Default Workflow Scheme; and three boards that belong to a person, not a project. `PERSONAL_MARKERS` lists the strings: 10 display names, 8 emails, 10 avatar markers, 3 board names, 3 board-location markers, 34 in all. The account ids (`sample-account-01` to `10`) are not markers, because the packet keeps account ids.

## 12. Where the reply shapes came from

Read on 20 December 2026 from Atlassian's public API descriptions (`https://dac-static.atlassian.com/cloud/jira/platform/swagger-v3.v3.json` and `https://dac-static.atlassian.com/cloud/jira/software/swagger.v3.json`), and the reference pages for each endpoint. The list is `SOURCES` in `build.ts`. No Jira site was called and nothing about the user or the project was sent. The endpoints and what they were used for:

- Project search: pages (`isLast`, `nextPage`), `expand=insight,lead`, the experimental `status` filter and `archived`, `archivedBy`.
- Issue types (with a `scope` for those of one team-managed project), issue type schemes, their mapping and project association (ids in a list, 50 at a time).
- Workflow scheme association (not paged, mappings inline), a scheme by id, the Default Workflow Scheme inline without an id.
- Workflows search with `expand=values.transitions`, the statuses always included: workflows, status references, transitions of type INITIAL, DIRECTED and GLOBAL.
- Field search, several contexts for one field, their issue type mapping, project mapping (with global contexts) and options.
- Field schemes: the project association and the fields of a scheme, with the issue types a field is limited to (experimental; more than 100 a page is a 400).
- Issue type screen schemes with mapping (a `default` entry), screen schemes (some without create or edit), screen tabs and the fields of each tab.
- Link types. Boards (agile API), with project boards and boards that belong to a person.
- Approximate count (POST), with a JQL body that must be bounded by a project.

GENTIAN's 403 on a count is not a documented reply for that endpoint (200, 400 and 401 are). It stands for any refusal; HELIOTROPE, whose counts are 0, is what a real site is more likely to do.

The JQL the fake understands is: `project = KEY` (the key may be quoted, or be an id), joined by `AND` with `issuetype = "Name"` or `issuetype in ("A", "B")` (names or ids), and with `cf[ID] is not EMPTY` or `"Field name" is not EMPTY`. Anything else is refused. The name form is a 400 when two fields have that name (P), which is why a crawler should use `cf[ID]`.
