/**
 * The hand-worked expected results for the sample estate (packet 08 section 9, case E37).
 *
 * Every figure here was worked out by hand from the packet's rules and shown in
 * `delivery/stage-2/sample-estate.md`. No program scored this estate. If the code and this file
 * disagree, work out which is right from the packet before changing either.
 *
 * Section 6 of the working file lists each reason code and the rule it stands for.
 */
import type { ChangeKind, ClassReason, ConfigDimension, EstateClass, GapKind, MapItem, MapMatch } from '../types';
import type { ConfigId } from './model';

export interface ExpectedUsage {
  /** Template field keys with a gap: 2 x filled is less than the total. */
  gaps: Array<{ field: string; filled: number; total: number }>;
  /** Template field keys with nothing to measure: no issue they apply to, or the field is not present. */
  notMeasured: string[];
}

export interface ExpectedProject {
  key: string;
  class: EstateClass;
  /** `null` when the project has no configuration: team-managed, or its configuration could not be read. */
  config: ConfigId | null;
  reasons: ClassReason[];
  /** Notes that do not change the class. */
  notes: string[];
  /** Only for a project whose counts are read. */
  usage: ExpectedUsage | null;
}

export interface ExpectedDimension {
  total: number;
  items: number;
  /** 100 x total / items, rounded down. */
  score: number;
  /** How the total is made. Empty when every item matches. */
  note: string;
}

export interface ExpectedGap {
  dimension: ConfigDimension;
  kind: GapKind;
  /** As the `gap` table holds it: the template's name, or for a transition the template lacks, `from > to`. */
  item: string;
  /** Every required issue type the problem touches, in the template's order. */
  issueTypes: string[];
  /** For people. No test compares it. */
  note: string;
}

export interface ExpectedConfig {
  id: ConfigId;
  class: EstateClass;
  projects: string[];
  dimensions: Record<ConfigDimension, ExpectedDimension>;
  gaps: ExpectedGap[];
  /** Projects of the configuration that are set aside, by the reason that sets them aside. */
  setAside: Record<string, number>;
  notes: string[];
}

export interface ExpectedBacklogRow {
  /** 1 is first. Most projects helped first. The order of rows that help as many is only this file's: compare those as a set. */
  rank: number;
  fix: string;
  /** What an admin changes. `locator` is a key of `Site.locators`, so a test can find the id the scan will see. */
  thing: { kind: ChangeKind; locator: string };
  config: ConfigId;
  /** Projects that would be helped: the configuration's projects on that thing that are not set aside. */
  helps: string[];
}

export interface ExpectedMap {
  config: ConfigId;
  item: MapItem;
  /** For a status: the issue types it is suggested for, one row each in `suggested_map`. Empty for anything else. */
  issueTypes: string[];
  /** The template's name. */
  template: string;
  /** The name found. */
  found: string;
  match: MapMatch;
  /** `similar` is only a suggestion until a person approves it. */
  absorbed: boolean;
}

const FULL = { 'issue-types': [18, 18], hierarchy: [18, 18], fields: [41, 41], workflows: [144, 144], links: [4, 4], screens: [29, 29] } as const;

type Triple = readonly [total: number, items: number, score: number, note?: string];

function dims(over: Partial<Record<ConfigDimension, Triple>> = {}): Record<ConfigDimension, ExpectedDimension> {
  const out = {} as Record<ConfigDimension, ExpectedDimension>;
  for (const d of Object.keys(FULL) as ConfigDimension[]) {
    const t = over[d];
    out[d] = t ? { total: t[0], items: t[1], score: t[2], note: t[3] ?? '' } : { total: FULL[d][0], items: FULL[d][1], score: 100, note: '' };
  }
  return out;
}

const CONFORMANT = 'all-match';
const MAPPABLE = 'differences-absorbed';
const REMEDIABLE = 'required-item-missing-or-wrong';

const usage = (gaps: ExpectedUsage['gaps'] = [], notMeasured: string[] = []): ExpectedUsage => ({ gaps, notMeasured });
const CORE_FOUR = ['core.product-manager', 'core.tech-lead', 'core.risk-lead', 'core.ux-lead'];

function project(key: string, cls: EstateClass, config: ConfigId | null, reasons: ClassReason[], extra: { notes?: string[]; usage?: ExpectedUsage | null } = {}): ExpectedProject {
  return { key, class: cls, config, reasons, notes: extra.notes ?? [], usage: extra.usage === undefined ? usage() : extra.usage };
}

const ok = (key: string, config: ConfigId, extra: { notes?: string[]; usage?: ExpectedUsage } = {}) => project(key, 'conformant', config, [CONFORMANT], extra);
const mappable = (key: string, config: ConfigId, extra: { usage?: ExpectedUsage } = {}) => project(key, 'mappable', config, [MAPPABLE], extra);
const remediable = (key: string, config: ConfigId, extra: { usage?: ExpectedUsage } = {}) => project(key, 'remediable', config, [REMEDIABLE], extra);
const set = (key: string, cls: EstateClass, config: ConfigId | null, reason: ClassReason) => project(key, cls, config, [reason], { usage: null });

const NO_DELIVERABLE_ID = ['deliverableId'];
const DELIVERY = ['Story', 'New Feature', 'Improvement'];
const DELIVERABLE_TYPES = ['Tech Deliverable', 'Epic'];
const RISK_TIER_TYPES = ['Tech Deliverable', 'Epic', 'Story', 'New Feature', 'Task', 'Bug', 'Improvement', 'Spike', 'Production Issue'];

export const EXPECTED_PROJECTS: readonly ExpectedProject[] = [
  // A
  ok('ALDER', 'A'),
  ok('ASPEN', 'A'),
  ok('BEECH', 'A'),
  set('BIRCH', 'incompatible', 'A', 'stale'),
  set('CEDAR', 'incompatible', 'A', 'no-issues'),
  set('CYPRESS', 'incompatible', 'A', 'no-epic-level-issues'),
  ok('ELM', 'A', { usage: usage([], CORE_FOUR) }),
  ok('FIR', 'A', { usage: usage([{ field: 'deliverableId', filled: 49, total: 100 }]) }),
  ok('FIG', 'A'),
  set('HOLLY', 'incompatible', 'A', 'archived'),
  ok('HAZEL', 'A'),
  ok('IVY', 'A'),
  ok('JUNIPER', 'A'),
  ok('LARCH', 'A', { usage: usage([{ field: 'pod', filled: 0, total: 100 }]) }),
  ok('LINDEN', 'A', { usage: usage([{ field: 'core.risk-lead', filled: 1, total: 4 }]) }),
  ok('MAPLE', 'A'),
  ok('OAK', 'A', { usage: usage([{ field: 'outcomeId', filled: 44, total: 90 }]) }),
  ok('SPRUCE', 'A', { usage: usage([], CORE_FOUR) }),
  set('FOXGLOVE', 'not-assessed', 'A', 'issue-count-not-read'),
  set('GENTIAN', 'not-assessed', 'A', 'epic-count-not-read'),
  set('HELIOTROPE', 'not-assessed', 'A', 'count-mismatch'),
  // B
  ok('QUILL', 'B', { notes: ['optional-types-absent'] }),
  ok('REED', 'B', { notes: ['optional-types-absent'] }),
  ok('SEDGE', 'B', { notes: ['optional-types-absent'] }),
  // C
  mappable('TANSY', 'C'),
  mappable('THYME', 'C'),
  mappable('TEASEL', 'C', { usage: usage([{ field: 'riskTier', filled: 0, total: 104 }]) }),
  set('VETCH', 'incompatible', 'C', 'archived'),
  // D
  remediable('YARROW', 'D'),
  remediable('ZINNIA', 'D'),
  remediable('ANISE', 'D'),
  remediable('BASIL', 'D'),
  // E
  remediable('CLOVER', 'E'),
  remediable('DILL', 'E'),
  // F
  mappable('ELDER', 'F'),
  mappable('FENNEL', 'F'),
  mappable('GORSE', 'F'),
  // G
  remediable('HEATH', 'G'),
  remediable('IRIS', 'G'),
  // H
  remediable('JASMINE', 'H', { usage: usage([], NO_DELIVERABLE_ID) }),
  remediable('KALE', 'H', { usage: usage([], NO_DELIVERABLE_ID) }),
  // I
  remediable('LOVAGE', 'I', { usage: usage([], NO_DELIVERABLE_ID) }),
  // J
  remediable('MINT', 'J', { usage: usage([], NO_DELIVERABLE_ID) }),
  remediable('NETTLE', 'J', { usage: usage([{ field: 'pod', filled: 0, total: 100 }], NO_DELIVERABLE_ID) }),
  // K
  remediable('ORACH', 'K'),
  remediable('PANSY', 'K'),
  // L
  remediable('QUINCE', 'L'),
  remediable('RUE', 'L'),
  // M
  remediable('SAGE', 'M'),
  remediable('TARRAGON', 'M'),
  // N
  remediable('UMBEL', 'N'),
  remediable('VERBENA', 'N'),
  // O
  project('WOAD', 'mappable', 'O', ['extra-type-issues']),
  ok('XERANTH', 'O'),
  // P
  remediable('YUCCA', 'P', { usage: usage([], NO_DELIVERABLE_ID) }),
  // no configuration
  set('ZEDOARY', 'incompatible', null, 'team-managed'),
  set('ARNICA', 'incompatible', null, 'team-managed'),
  set('CALENDULA', 'not-assessed', null, 'not-read:workflows'),
  set('DAISY', 'incompatible', null, 'archived'),
  set('EDELWEISS', 'not-assessed', null, 'not-read:workflows'),
];

export const EXPECTED_CONFIGS: Record<ConfigId, ExpectedConfig> = {
  A: {
    id: 'A',
    class: 'conformant',
    projects: ['ALDER', 'ASPEN', 'BEECH', 'BIRCH', 'CEDAR', 'CYPRESS', 'ELM', 'FIR', 'FIG', 'HOLLY', 'HAZEL', 'IVY', 'JUNIPER', 'LARCH', 'LINDEN', 'MAPLE', 'OAK', 'SPRUCE', 'FOXGLOVE', 'GENTIAN', 'HELIOTROPE'],
    dimensions: dims(),
    gaps: [],
    setAside: { stale: 1, 'no-issues': 1, 'no-epic-level-issues': 1, archived: 1, 'issue-count-not-read': 1, 'epic-count-not-read': 1, 'count-mismatch': 1 },
    notes: [],
  },
  B: { id: 'B', class: 'conformant', projects: ['QUILL', 'REED', 'SEDGE'], dimensions: dims(), gaps: [], setAside: {}, notes: ['optional-types-absent'] },
  C: {
    id: 'C',
    class: 'mappable',
    projects: ['TANSY', 'THYME', 'TEASEL', 'VETCH'],
    dimensions: dims({ workflows: [143.25, 144, 99, 'In review is worth 0.75 on each of 3 types: 144 - 3 x 0.25 = 143.25'] }),
    gaps: [{ dimension: 'workflows', kind: 'absorbed', item: 'In review', issueTypes: DELIVERY, note: 'Peer Review stands for it' }],
    setAside: { archived: 1 },
    notes: [],
  },
  D: {
    id: 'D',
    class: 'remediable',
    projects: ['YARROW', 'ZINNIA', 'ANISE', 'BASIL'],
    dimensions: dims({ workflows: [132, 138, 95, 'per type: 9 items (5 statuses, 3 transitions with both ends found, 1 extra), 7 total; 3 types: 144 - 33 + 27 = 138 items, 144 - 33 + 21 = 132 total'] }),
    gaps: [
      { dimension: 'workflows', kind: 'missing', item: 'In review', issueTypes: DELIVERY, note: 'no such status in the Delivery workflow' },
      { dimension: 'workflows', kind: 'wrong', item: 'In progress > In test', issueTypes: DELIVERY, note: 'an extra transition in the Delivery workflow' },
    ],
    setAside: {},
    notes: [],
  },
  E: {
    id: 'E',
    class: 'remediable',
    projects: ['CLOVER', 'DILL'],
    dimensions: dims({ workflows: [141, 144, 97, '3 types x 1 for the status at 0 = 144 - 3'] }),
    gaps: [{ dimension: 'workflows', kind: 'wrong', item: 'In review', issueTypes: DELIVERY, note: 'in category done' }],
    setAside: {},
    notes: [],
  },
  F: {
    id: 'F',
    class: 'mappable',
    projects: ['ELDER', 'FENNEL', 'GORSE'],
    dimensions: dims({ fields: [40.75, 41, 99, '40 fields at 1 + Deliverable ID at 0.75'] }),
    gaps: [{ dimension: 'fields', kind: 'absorbed', item: 'Deliverable ID', issueTypes: DELIVERABLE_TYPES, note: 'deliverable-id stands for it' }],
    setAside: {},
    notes: [],
  },
  G: {
    id: 'G',
    class: 'remediable',
    projects: ['HEATH', 'IRIS'],
    dimensions: dims({ fields: [40, 41, 97, '40 fields at 1 + Deliverable ID at 0 (wrong kind)'] }),
    gaps: [{ dimension: 'fields', kind: 'wrong', item: 'Deliverable ID', issueTypes: DELIVERABLE_TYPES, note: 'a number field' }],
    setAside: {},
    notes: [],
  },
  H: {
    id: 'H',
    class: 'remediable',
    projects: ['JASMINE', 'KALE'],
    dimensions: dims({
      fields: [40, 41, 97, '40 fields at 1 + Deliverable ID at 0 (Deliverable IDs is only similar)'],
      screens: [28, 28, 100, 'Deliverable ID is not present, so it has no screen item: 29 - 1 = 28'],
    }),
    gaps: [{ dimension: 'fields', kind: 'missing', item: 'Deliverable ID', issueTypes: DELIVERABLE_TYPES, note: 'may be Deliverable IDs' }],
    setAside: {},
    notes: ['may-be-the-same: Deliverable IDs'],
  },
  I: {
    id: 'I',
    class: 'remediable',
    projects: ['LOVAGE'],
    dimensions: dims({
      fields: [40, 41, 97, '40 fields at 1 + Deliverable ID at 0 (two same-words fields, none chosen)'],
      screens: [28, 28, 100, 'Deliverable ID is not present: 29 - 1 = 28'],
    }),
    gaps: [{ dimension: 'fields', kind: 'ambiguous', item: 'Deliverable ID', issueTypes: DELIVERABLE_TYPES, note: 'deliverable-id and DELIVERABLE ID' }],
    setAside: {},
    notes: [],
  },
  J: {
    id: 'J',
    class: 'remediable',
    projects: ['MINT', 'NETTLE'],
    dimensions: dims({ fields: [40, 41, 97, '40 fields at 1 + Deliverable ID at 0 (no context for Epic)'] }),
    gaps: [{ dimension: 'fields', kind: 'missing', item: 'Deliverable ID', issueTypes: ['Epic'], note: 'no context for Epic' }],
    setAside: {},
    notes: [],
  },
  K: {
    id: 'K',
    class: 'remediable',
    projects: ['ORACH', 'PANSY'],
    dimensions: dims({ screens: [28, 29, 96, '28 fields on a screen at 1 + Governance Mode Advice at 0'] }),
    gaps: [{ dimension: 'screens', kind: 'missing', item: 'Governance Mode Advice', issueTypes: ['Tech Deliverable'], note: 'on no create or edit screen' }],
    setAside: {},
    notes: [],
  },
  L: {
    id: 'L',
    class: 'remediable',
    projects: ['QUINCE', 'RUE'],
    dimensions: dims({
      'issue-types': [17, 18, 94, '17 types at 1 + Evidence at 0'],
      hierarchy: [17, 17, 100, '17 required types present, all at their level'],
      fields: [35, 35, 100, '41 - 6 fields only on Evidence = 35'],
      workflows: [143, 143, 100, '144 - 1 for the Evidence workflow (not scored again)'],
      screens: [28, 28, 100, '29 - 1 for Evidence Conditions (not scored again)'],
    }),
    gaps: [{ dimension: 'issue-types', kind: 'missing', item: 'Evidence', issueTypes: ['Evidence'], note: 'no such issue type' }],
    setAside: {},
    notes: [],
  },
  M: {
    id: 'M',
    class: 'remediable',
    projects: ['SAGE', 'TARRAGON'],
    dimensions: dims({ workflows: [144, 145, 99, '144 template items at 1 + 1 extra transition at 0'] }),
    gaps: [{ dimension: 'workflows', kind: 'wrong', item: 'any status > Ideation & Requirements', issueTypes: ['Tech Deliverable'], note: 'the transition Reset in the PDLC workflow' }],
    setAside: {},
    notes: [],
  },
  N: {
    id: 'N',
    class: 'remediable',
    projects: ['UMBEL', 'VERBENA'],
    dimensions: dims({ fields: [40, 41, 97, '40 fields at 1 + Risk Tier at 0 (no option T4)'] }),
    gaps: [{ dimension: 'fields', kind: 'missing', item: 'Risk Tier', issueTypes: RISK_TIER_TYPES, note: 'no option T4' }],
    setAside: {},
    notes: [],
  },
  O: { id: 'O', class: 'conformant', projects: ['WOAD', 'XERANTH'], dimensions: dims(), gaps: [], setAside: { 'extra-type-issues': 1 }, notes: ['extra-type: Customer Request'] },
  P: {
    id: 'P',
    class: 'remediable',
    projects: ['YUCCA'],
    dimensions: dims({
      fields: [40, 41, 97, '40 fields at 1 + Deliverable ID at 0 (two fields named exactly that)'],
      screens: [28, 28, 100, 'Deliverable ID is not present: 29 - 1 = 28'],
    }),
    gaps: [{ dimension: 'fields', kind: 'wrong', item: 'Deliverable ID', issueTypes: DELIVERABLE_TYPES, note: 'two fields with that exact name' }],
    setAside: {},
    notes: [],
  },
};

export const EXPECTED_CLASS_COUNTS: Record<EstateClass, number> = {
  incompatible: 8,
  'not-assessed': 5,
  remediable: 22,
  mappable: 7,
  conformant: 18,
};

export const EXPECTED_PROJECTS_SCANNED = 60;
export const EXPECTED_SILO_COUNTS = { 'harbour': 15, 'meadow': 15, 'granite': 15, 'lantern': 15 } as const;

/** One row for each thing to change, with every fix it needs. Most projects helped first. */
export const EXPECTED_BACKLOG: readonly ExpectedBacklogRow[] = [
  { rank: 1, fix: 'Add the status In review to the Delivery workflow, with its transitions, and remove the transition In progress to In test', thing: { kind: 'workflow-scheme', locator: 'ws:D:1' }, config: 'D', helps: ['YARROW', 'ZINNIA'] },
  { rank: 2, fix: 'Add the status In review to the Delivery workflow, with its transitions, and remove the transition In progress to In test', thing: { kind: 'workflow-scheme', locator: 'ws:D:2' }, config: 'D', helps: ['ANISE', 'BASIL'] },
  { rank: 3, fix: 'Move the status In review to category in progress', thing: { kind: 'workflow-scheme', locator: 'ws:E:1' }, config: 'E', helps: ['CLOVER', 'DILL'] },
  { rank: 4, fix: 'Associate a short-text field named Deliverable ID, in place of the number field', thing: { kind: 'field-scheme', locator: 'fs:G:1' }, config: 'G', helps: ['HEATH', 'IRIS'] },
  { rank: 5, fix: 'Associate a field named exactly Deliverable ID, in place of Deliverable IDs (or approve the map)', thing: { kind: 'field-scheme', locator: 'fs:H:1' }, config: 'H', helps: ['JASMINE', 'KALE'] },
  { rank: 6, fix: 'Give Epic to the context of Deliverable ID these projects use (or add them to one that has it)', thing: { kind: 'field-context', locator: 'context:deliverableId:Tech Deliverable' }, config: 'J', helps: ['MINT', 'NETTLE'] },
  { rank: 7, fix: 'Put Governance Mode Advice on the create or edit screen of Tech Deliverable', thing: { kind: 'screen', locator: 'screen:K:1:tech-deliverable:edit' }, config: 'K', helps: ['ORACH', 'PANSY'] },
  { rank: 8, fix: 'Add the issue type Evidence, with its workflow, fields and screen', thing: { kind: 'issue-type-scheme', locator: 'its:L:1' }, config: 'L', helps: ['QUINCE', 'RUE'] },
  { rank: 9, fix: 'Remove the transition Reset (from any status) from the PDLC workflow', thing: { kind: 'workflow-scheme', locator: 'ws:M:1' }, config: 'M', helps: ['SAGE', 'TARRAGON'] },
  { rank: 10, fix: 'Add the option T4 to the context of Risk Tier', thing: { kind: 'field-context', locator: 'context:riskTier:Any issue type without T4' }, config: 'N', helps: ['UMBEL', 'VERBENA'] },
  { rank: 11, fix: 'Keep one field for Deliverable ID: remove or rename deliverable-id and DELIVERABLE ID', thing: { kind: 'field-scheme', locator: 'fs:I:1' }, config: 'I', helps: ['LOVAGE'] },
  { rank: 12, fix: 'Keep one field named exactly Deliverable ID: rename or remove the second', thing: { kind: 'field-scheme', locator: 'fs:P:1' }, config: 'P', helps: ['YUCCA'] },
];

/** The maps the scan suggests. Only `similar` is not absorbed. */
export const EXPECTED_MAPS: readonly ExpectedMap[] = [
  { config: 'C', item: 'status', issueTypes: DELIVERY, template: 'In review', found: 'Peer Review', match: 'alias', absorbed: true },
  { config: 'F', item: 'field', issueTypes: [], template: 'Deliverable ID', found: 'deliverable-id', match: 'same-words', absorbed: true },
  { config: 'H', item: 'field', issueTypes: [], template: 'Deliverable ID', found: 'Deliverable IDs', match: 'similar', absorbed: false },
];

/**
 * About the whole site. The sync looks fields up by name across the site and refuses a duplicate, so it
 * would refuse every project here until this is put right, Conformant ones included.
 */
export const EXPECTED_SITE_WARNINGS = [{ code: 'duplicate-field-name', item: 'Deliverable ID', fields: 3 }] as const;

/** Every reason code the expected projects use. */
export const REASON_CODES: readonly ClassReason[] = [
  'team-managed',
  'archived',
  'no-issues',
  'stale',
  'no-epic-level-issues',
  'not-read:workflows',
  'issue-count-not-read',
  'epic-count-not-read',
  'count-mismatch',
  'required-item-missing-or-wrong',
  'differences-absorbed',
  'extra-type-issues',
  'all-match',
];

/** Notes that never change a class. */
export const NOTE_CODES = ['optional-types-absent'] as const;

/** How many items the template gives, worked out by counting its lists (see sample-estate.md section 1). */
export const TEMPLATE_ITEMS = { 'issue-types': 18, hierarchy: 18, fields: 41, workflows: 144, links: 4, screens: 29 } as const;
