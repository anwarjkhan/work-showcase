/**
 * The sixty invented projects. Keys are tree and plant names; nothing here is a real project.
 * Each line is one project: key, name, configuration letter, then what is special about it.
 * The expected result of each is in `expected.ts`.
 */
import { PERSON_IDS } from './people';
import { SILOS, type ConfigId, type SampleProject, type SampleSchemeKind, type UsageModel } from './model';

const RECENT = '2026-12-14T10:00:00.000Z';

/** Four to six working issue types, all filled in: the usual project. */
const STD: UsageModel = { issues: { 'Tech Deliverable': 4, Epic: 10, Story: 60, Task: 20, Bug: 10 } };

interface Extra {
  usage?: UsageModel;
  lastUpdated?: string | null;
  variants?: Partial<Record<SampleSchemeKind, string>>;
  archived?: boolean;
  team?: boolean;
  noInsight?: boolean;
  unreadable?: SampleProject['unreadable'];
  withoutFields?: string[];
}

const projects: SampleProject[] = [];

function add(key: string, name: string, config: ConfigId | null, extra: Extra = {}): void {
  const i = projects.length;
  projects.push({
    key,
    name,
    silo: SILOS[i % SILOS.length]!.id,
    config,
    lastUpdated: extra.lastUpdated === undefined ? RECENT : extra.lastUpdated,
    usage: extra.usage ?? STD,
    lead: PERSON_IDS[i % PERSON_IDS.length]!,
    ...(extra.variants ? { variants: extra.variants } : {}),
    ...(extra.archived ? { archived: true, archivedBy: PERSON_IDS[(i + 3) % PERSON_IDS.length]! } : {}),
    ...(extra.team ? { team: true } : {}),
    ...(extra.noInsight ? { noInsight: true } : {}),
    ...(extra.unreadable ? { unreadable: extra.unreadable } : {}),
    ...(extra.withoutFields ? { withoutFields: extra.withoutFields } : {}),
  });
}

const EPICS_100: Record<string, number> = { 'Tech Deliverable': 4, Epic: 100, Story: 60, Task: 20, Bug: 10 };
const ALL = ['Tech Deliverable', 'Epic', 'Story', 'Task', 'Bug'];
const zero = (...types: string[]) => Object.fromEntries(types.map((t) => [t, 0]));

// A: the template exactly. 21 projects.
add('ALDER', 'Alder Ledger', 'A', { variants: { its: 'default', itss: 'default' } }); // E01
add('ASPEN', 'Aspen Intake', 'A', { variants: { its: '2', ws: '2', fs: '2', itss: '2' } }); // E21, E25 as data
add('BEECH', 'Beech Archive', 'A', { lastUpdated: '2025-12-20T01:00:00.000Z' }); // E15, 365 days by the calendar, though more than 365 x 24 hours
add('BIRCH', 'Birch Records', 'A', { lastUpdated: '2025-12-19T10:00:00.000Z' }); // E15, 366 days
add('CEDAR', 'Cedar Pilot', 'A', { usage: { issues: {} }, lastUpdated: null }); // E16, no issues
add('CYPRESS', 'Cypress Support', 'A', { usage: { issues: { Story: 30 } } }); // E16, no Epic-level issue
add('ELM', 'Elm Starter', 'A', { usage: { issues: { Epic: 1, Story: 5 } } }); // E16, one Epic
add('FIR', 'Fir Metrics', 'A', { usage: { issues: EPICS_100, filled: { deliverableId: { Epic: 49 } } } }); // E24, 49%
add('FIG', 'Fig Forecast', 'A', { usage: { issues: EPICS_100, filled: { deliverableId: { Epic: 50 } } } }); // E24, 50%
add('HOLLY', 'Holly Hold', 'A', { archived: true, lastUpdated: '2026-06-01T10:00:00.000Z' }); // E14
add('HAZEL', '=HYPERLINK("x")', 'A'); // E34
add('IVY', 'Ivy Gateway', 'A', { variants: { its: 'default', itss: 'default' } });
add('JUNIPER', 'Juniper Desk', 'A');
add('LARCH', 'Larch Net', 'A', { usage: { ...STD, filled: { pod: zero('Epic', 'Story', 'Task', 'Bug') } } }); // Pod unused
add('LINDEN', 'Linden Flow', 'A', { usage: { ...STD, filled: { 'core.risk-lead': { 'Tech Deliverable': 1 } } } }); // one seat in four
add('MAPLE', 'Maple Core', 'A', { variants: { ws: '2' } }); // E31 leaves and returns
add('OAK', 'Oak Bridge', 'A', {
  usage: { ...STD, filled: { outcomeId: { Story: 30, Task: 10, Bug: 4 }, riskTier: { 'Tech Deliverable': 4, Epic: 10, Story: 30, Task: 6, Bug: 2 } } },
}); // Outcome ID 44 of 90 is a gap; Risk Tier 52 of 104 is not
add('SPRUCE', 'Spruce Lab', 'A', { usage: { issues: { Epic: 20, Story: 80 } } }); // no Tech Deliverable issues
add('FOXGLOVE', 'Foxglove Dock', 'A', { noInsight: true }); // E39, the issue count is not there
add('GENTIAN', 'Gentian Yard', 'A', { unreadable: ['counts'] }); // E39, the Epic count is refused
add('HELIOTROPE', 'Heliotrope Quay', 'A', { usage: { issues: { Epic: 4, Story: 36 }, hidden: true } }); // E40

// B: no Theme or Initiative. 3 projects.
add('QUILL', 'Quill Court', 'B'); // E22
add('REED', 'Reed Mill', 'B');
add('SEDGE', 'Sedge Row', 'B');

// C: Peer Review for In review. 4 projects.
add('TANSY', 'Tansy Lane', 'C'); // E02
add('THYME', 'Thyme Walk', 'C');
add('TEASEL', 'Teasel Green', 'C', { usage: { ...STD, filled: { riskTier: zero(...ALL) } } });
add('VETCH', 'Vetch Field', 'C', { archived: true, lastUpdated: '2026-03-02T10:00:00.000Z' });

// D: no In review. Two workflow schemes, one configuration. 4 projects.
add('YARROW', 'Yarrow Hall', 'D', { variants: { ws: '1' } }); // E03, E28
add('ZINNIA', 'Zinnia Wharf', 'D', { variants: { ws: '1' } });
add('ANISE', 'Anise Court', 'D', { variants: { ws: '2' } }); // E28
add('BASIL', 'Basil Gate', 'D', { variants: { ws: '2' } });

// E: In review in category done. 2 projects.
add('CLOVER', 'Clover Heights', 'E'); // E04
add('DILL', 'Dill Point', 'E');

// F: deliverable-id. 3 projects.
add('ELDER', 'Elder Cross', 'F'); // E05
add('FENNEL', 'Fennel Rise', 'F');
add('GORSE', 'Gorse Bank', 'F');

// G: Deliverable ID is a number. 2 projects.
add('HEATH', 'Heath Rest', 'G'); // E06
add('IRIS', 'Iris Bend', 'G');

// H: Deliverable IDs. 2 projects.
add('JASMINE', 'Jasmine Cove', 'H'); // E07, E08, E36
add('KALE', 'Kale Dene', 'H');

// I: two same-words fields. 1 project.
add('LOVAGE', 'Lovage Stair', 'I'); // E09

// J: no Epic context. 2 projects.
add('MINT', 'Mint Yard', 'J'); // E10
add('NETTLE', 'Nettle Hythe', 'J', { usage: { ...STD, filled: { pod: zero('Epic', 'Story', 'Task', 'Bug') } } });

// K: a people field on no screen. 2 projects.
add('ORACH', 'Orach Close', 'K'); // E11
add('PANSY', 'Pansy Row', 'K');

// L: no Evidence type. 2 projects.
add('QUINCE', 'Quince Orchard', 'L'); // E19
add('RUE', 'Rue Mews', 'L');

// M: a global transition in the PDLC workflow. 2 projects.
add('SAGE', 'Sage Terrace', 'M'); // E20
add('TARRAGON', 'Tarragon Pier', 'M');

// N: no T4 option. 2 projects. VERBENA is on the Default Workflow Scheme, which has no id.
add('UMBEL', 'Umbel Reach', 'N');
add('VERBENA', 'Verbena Spur', 'N', { variants: { ws: 'default' } });

// O: an issue type outside the template. 2 projects.
add('WOAD', 'Woad Lock', 'O', { usage: { issues: { ...STD.issues, 'Customer Request': 5 } } }); // E12, five issues of it
add('XERANTH', 'Xeranth Weir', 'O'); // E12, none

// P: two fields named exactly Deliverable ID. 1 project.
add('YUCCA', 'Yucca Steps', 'P'); // E45

// Team-managed, with no configuration to read. 2 projects.
add('ZEDOARY', 'Zedoary Isle', null, { team: true }); // E13
add('ARNICA', 'Arnica Bay', null, { team: true });

// Configuration that cannot be read. 3 projects, each with a scheme of its own so the refusal reaches no other project.
add('CALENDULA', 'Calendula Dell', 'A', { variants: { ws: 'e17' }, unreadable: ['workflow-scheme'] }); // E17
add('DAISY', 'Daisy Ford', 'A', { variants: { ws: 'e18' }, unreadable: ['workflow-scheme'], archived: true, lastUpdated: '2026-02-11T10:00:00.000Z' }); // E18
add('EDELWEISS', 'Edelweiss Peak', 'A', { variants: { ws: 'e38', fs: 'e38' }, unreadable: ['workflow-scheme'], withoutFields: ['deliverableId'] }); // E38

export const SAMPLE_PROJECTS: readonly SampleProject[] = projects;
