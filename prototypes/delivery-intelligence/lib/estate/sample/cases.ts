/**
 * The cases of packet 08 section 11, each as a named project, a named variation function, or a
 * reason it cannot be data. A later test asks for "E07" with `CASES.E07`.
 *
 * A variation takes an estate and returns a changed copy. It never edits its argument.
 */
import { LEGACY_FIELD } from './configs';
import { buildEstate } from './estate';
import type { BuildOptions, ConfigId, Estate, SampleProject } from './model';
import { SAMPLE_PROJECTS } from './projects';

export type Variation = (estate: Estate) => Estate;

export type CaseKind =
  /** Named projects in the sample estate. */
  | 'projects'
  /** A function that changes the estate, to be applied between or before scans. */
  | 'variation'
  /** Both named projects and a variation. */
  | 'projects+variation'
  /** A value a test needs, such as a score vector or the list of requests to refuse. */
  | 'value'
  /** Cannot be shown as data. `why` says so. */
  | 'not-data';

export interface CaseDef {
  id: string;
  title: string;
  kind: CaseKind;
  /** Keys of projects in the sample estate. */
  projects?: string[];
  variations?: Record<string, Variation>;
  /** Plain words: what the data is, or why it cannot be data. */
  note: string;
}

const edit = (fn: (e: Estate) => void): Variation => (estate) => {
  const copy = structuredClone(estate);
  fn(copy);
  return copy;
};

// ---------------------------------------------------------------------------
// variations

/** E25: every list in another order, other ids. Applied at build time, not to the estate. */
export const E25_BUILD: BuildOptions = { reverse: true, idSalt: 'other' };

/** E26: one status category changed in configuration A. */
export const e26StatusCategory: Variation = edit((e) => {
  const s = e.configs.A.workflows.delivery!.statuses.find((x) => x.name === 'In test')!;
  s.category = 'to-do';
});

/** E26: one transition removed from configuration A. */
export const e26TransitionRemoved: Variation = edit((e) => {
  const w = e.configs.A.workflows.delivery!;
  w.transitions = w.transitions.filter((t) => t.name !== 'Rework');
});

/** E26: one context changed in configuration A: Spike leaves the context of Outcome ID. */
export const e26ContextChanged: Variation = edit((e) => {
  const f = e.configs.A.fields.find((x) => x.field === 'outcomeId')!;
  for (const c of f.contexts) if (c.types !== 'any') c.types = c.types.filter((t) => t !== 'spike');
});

/** E27: an unrelated custom field in every project of configuration A. */
export const e27UnrelatedField: Variation = edit((e) => {
  e.fields.push(LEGACY_FIELD);
  e.configs.A.fields.push({ field: LEGACY_FIELD.key, contexts: [{ label: 'Any issue type', types: 'any', options: [], global: true }] });
});

/** E46: configuration A's field scheme gives Risk Tier to Epics only. */
export const e46FieldOnOneType: Variation = edit((e) => {
  e.configs.A.fields.find((x) => x.field === 'riskTier')!.onlyTypes = ['epic'];
});

/** E41: a link type unrelated to the template is added to the site. */
export const e41UnrelatedLinkType: Variation = edit((e) => {
  e.linkTypes.push({ name: 'Mentions', inward: 'is mentioned by', outward: 'mentions' });
});

/** A link type of the template removed: every configuration's links dimension drops. Not a case; a check on the links dimension. */
export const withoutLinkType =
  (name: string): Variation =>
  (estate) => {
    const copy = structuredClone(estate);
    copy.linkTypes = copy.linkTypes.filter((l) => l.name !== name);
    return copy;
  };

/** E29: fifty projects, one configuration, one workflow scheme. Replaces the whole project list. */
export const e29FiftyOnOneScheme: Variation = edit((e) => {
  const base = SAMPLE_PROJECTS.find((p) => p.key === 'ALDER')!;
  e.projects = Array.from({ length: 50 }, (_, i): SampleProject => {
    const n = String(i + 1).padStart(2, '0');
    return { ...structuredClone(base), key: `BULK${n}`, name: `Bulk project ${n}`, variants: { its: '1', ws: '1', fs: '1', itss: '1' } };
  });
  e.boards = [];
});

/** E31: a project is no longer listed (MAPLE). Apply to the estate to make it go; build the estate again to bring it back. */
export const removeProject =
  (key: string): Variation =>
  (estate) => {
    const copy = structuredClone(estate);
    copy.projects = copy.projects.filter((p) => p.key !== key);
    copy.boards = copy.boards.filter((b) => !('project' in b.owner) || b.owner.project !== key);
    return copy;
  };
export const e31ProjectGone = removeProject('MAPLE');
export const e31ProjectReturns: Variation = () => buildEstate();

/** E32: the project list is empty. */
export const e32EmptyProjectList: Variation = edit((e) => {
  e.projects = [];
  e.boards = [];
});

/** E36: configuration H is edited, so its fingerprint changes and an approved map must lapse. */
export const e36ConfigEdited: Variation = edit((e) => {
  const s = e.configs.H.workflows.delivery!.statuses.find((x) => x.name === 'In test')!;
  s.category = 'to-do';
});

/** Experimental fields missing from every reply: no `status` flag on projects, no insight. */
export const withoutExperimental: Variation = edit((e) => {
  e.experimental = { projectStatus: false, insight: false };
});

/** E44 and E30 need the whole estate unchanged; this is the estate itself. */
export const wholeEstate: Variation = () => buildEstate();

// ---------------------------------------------------------------------------
// values

/** E08: the map a person approved for configuration H. The fingerprint it belongs to is the one of H in the estate. */
export const E08_APPROVED_MAP = { config: 'H' as ConfigId, item: 'field' as const, template: 'Deliverable ID', found: 'Deliverable IDs', match: 'similar' as const };

/** E23: the scoring function, not the estate. */
export const E23_VECTOR = { matching: 199, items: 200, expectedScore: 99, wrongScore: 100 } as const;

/** E35: requests that must be refused before they are sent. The fake throws on each. */
export const E35_UNLISTED_REQUESTS: ReadonlyArray<{ method: 'GET' | 'POST' | 'PUT' | 'DELETE'; path: string; why: string }> = [
  { method: 'GET', path: '/rest/api/3/status', why: 'Statuses come from the workflows, not from /status' },
  { method: 'GET', path: '/rest/api/3/fieldconfiguration', why: 'Deprecated; the packet says not to use it' },
  { method: 'GET', path: '/rest/api/3/field', why: 'Only /field/search is allowed' },
  { method: 'GET', path: '/rest/api/3/project', why: 'Only /project/search is allowed' },
  { method: 'GET', path: '/rest/api/3/search', why: 'No issue search; only the approximate count' },
  { method: 'POST', path: '/rest/api/3/search/jql', why: 'Only POST /search/approximate-count may pass' },
  { method: 'PUT', path: '/rest/api/3/project/10001', why: 'Nothing here writes' },
  { method: 'DELETE', path: '/rest/api/3/issuetypescheme/10501', why: 'Nothing here writes' },
  { method: 'POST', path: '/rest/api/3/issuetypescheme', why: 'Only reads may use GET; this is the create call' },
  { method: 'GET', path: '/rest/api/3/workflow/search', why: 'The deprecated workflow search; /workflows/search is the one' },
];

// ---------------------------------------------------------------------------
// the cases

const CASE_LIST: CaseDef[] = [
      { id: 'E01', title: 'A project exactly as the template', kind: 'projects', projects: ['ALDER'], note: 'Configuration A. ALDER uses the default issue type scheme and default issue type screen scheme.' },
      { id: 'E02', title: 'In review is called Peer Review', kind: 'projects', projects: ['TANSY', 'THYME', 'TEASEL'], note: 'Configuration C.' },
      { id: 'E03', title: 'In review missing and nothing like it', kind: 'projects', projects: ['YARROW', 'ZINNIA', 'ANISE', 'BASIL'], note: 'Configuration D.' },
      { id: 'E04', title: 'In review in category done', kind: 'projects', projects: ['CLOVER', 'DILL'], note: 'Configuration E. The site holds two statuses named In review, which Jira itself would refuse; the sample does it so one estate holds every class.' },
      { id: 'E05', title: 'Field deliverable-id, short text', kind: 'projects', projects: ['ELDER', 'FENNEL', 'GORSE'], note: 'Configuration F.' },
      { id: 'E06', title: 'Field Deliverable ID, number', kind: 'projects', projects: ['HEATH', 'IRIS'], note: 'Configuration G. The site holds the right field and the number field; G is associated with the number one.' },
      { id: 'E07', title: 'Field Deliverable IDs and no exact one', kind: 'projects', projects: ['JASMINE', 'KALE'], note: 'Configuration H.' },
      { id: 'E08', title: 'E07 with that map approved', kind: 'value', projects: ['JASMINE', 'KALE'], note: 'The data is E07. The approved map is `E08_APPROVED_MAP`; with it the class is Mappable, fields 40.75 of 41, screens 29 of 29.' },
      { id: 'E09', title: 'deliverable-id and DELIVERABLE ID, no exact one', kind: 'projects', projects: ['LOVAGE'], note: 'Configuration I.' },
      { id: 'E10', title: 'The exact field, but no context for Epic', kind: 'projects', projects: ['MINT', 'NETTLE'], note: 'Configuration J.' },
      { id: 'E11', title: 'A people field on no screen; then an automation field on none', kind: 'projects', projects: ['ORACH', 'PANSY', 'ALDER'], note: 'Configuration K has the gap. Configuration A keeps Stage Gate Cleared (written by automation) on no create or edit screen, with no gap.' },
      { id: 'E12', title: 'One configuration, an extra type, five issues of it in one project', kind: 'projects', projects: ['WOAD', 'XERANTH'], note: 'Configuration O. WOAD has 5 Customer Request issues, XERANTH none.' },
      { id: 'E13', title: 'Team-managed, otherwise perfect', kind: 'projects', projects: ['ZEDOARY', 'ARNICA'], note: 'No configuration is read for a team-managed project.' },
      { id: 'E14', title: 'Archived, otherwise perfect', kind: 'projects', projects: ['HOLLY'], note: 'Configuration A, archived.' },
      { id: 'E15', title: 'Last updated 365 days before the scan, then 366', kind: 'projects', projects: ['BEECH', 'BIRCH'], note: 'The scan date is SCAN_AT, 20 December 2026. BEECH was last updated at 01:00 on 20 December 2025, more than 365 times 24 hours before but 365 calendar days. BIRCH was on 19 December 2025.' },
      { id: 'E16', title: 'No issues; issues but no Epic-level one; one Epic', kind: 'projects', projects: ['CEDAR', 'CYPRESS', 'ELM'], note: 'Configuration A.' },
      { id: 'E17', title: '403 on the workflow scheme', kind: 'projects', projects: ['CALENDULA'], note: 'A standing 403 on the project\'s own workflow scheme. Its other schemes are readable. It has no configuration letter.' },
      { id: 'E18', title: 'E17, and archived', kind: 'projects', projects: ['DAISY'], note: 'As E17, archived.' },
      { id: 'E19', title: 'The Evidence type is missing', kind: 'projects', projects: ['QUINCE', 'RUE'], note: 'Configuration L.' },
      { id: 'E20', title: 'The PDLC workflow with a transition from any status', kind: 'projects', projects: ['SAGE', 'TARRAGON'], note: 'Configuration M. The transition is Reset, type GLOBAL.' },
      { id: 'E21', title: 'The template\'s workflow under another name', kind: 'projects', projects: ['ASPEN'], note: 'ASPEN uses its own copies of every scheme: other names, ids and order, the same configuration as A.' },
      { id: 'E22', title: 'No Theme or Initiative level', kind: 'projects', projects: ['QUILL', 'REED', 'SEDGE'], note: 'Configuration B.' },
      { id: 'E23', title: 'The scoring function with 199 of 200 items matching', kind: 'value', note: 'Not estate data. `E23_VECTOR` gives the numbers for a unit test of the function: 99, never 100.' },
      { id: 'E24', title: 'Deliverable ID filled on 49%, then 50%, of Epics', kind: 'projects', projects: ['FIR', 'FIG'], note: 'FIR has 100 Epics, 49 filled. FIG has 100, 50 filled.' },
      { id: 'E25', title: 'Every list in another order, other ids', kind: 'value', note: 'Build the site twice, once with `E25_BUILD`, and compare fingerprints. ASPEN shows the same thing inside one estate.' },
      { id: 'E26', title: 'One status category, one transition, one context changed', kind: 'variation', variations: { e26StatusCategory, e26TransitionRemoved, e26ContextChanged }, note: 'Each changes configuration A. Compare ALDER\'s fingerprint with the unchanged one.' },
      { id: 'E27', title: 'An unrelated custom field', kind: 'variation', variations: { e27UnrelatedField }, note: 'Added to configuration A.' },
      { id: 'E28', title: 'Same configuration, two workflow schemes, one status missing', kind: 'projects', projects: ['YARROW', 'ZINNIA', 'ANISE', 'BASIL'], note: 'Configuration D on workflow schemes `ws:D:1` and `ws:D:2`: one configuration, two backlog rows. Its two gaps are on the same scheme, so they share a row.' },
      { id: 'E29', title: 'Fifty projects sharing one workflow scheme', kind: 'variation', variations: { e29FiftyOnOneScheme }, note: 'Fifty projects BULK01 to BULK50, replacing the list. The scheme must be fetched once.' },
      { id: 'E30', title: 'Budget reached half way', kind: 'not-data', note: 'The budget belongs to the crawler. The whole estate is the data: use `wholeEstate` and a small budget, then a second run.' },
      { id: 'E31', title: 'A project missing from a complete scan, then listed again', kind: 'variation', variations: { e31ProjectGone, e31ProjectReturns }, note: 'MAPLE leaves, then returns.' },
      { id: 'E32', title: 'An empty project list', kind: 'variation', variations: { e32EmptyProjectList }, note: 'The list endpoint answers with no projects.' },
      { id: 'E33', title: 'Two scans started together', kind: 'not-data', note: 'This is a database lock. No Jira reply is involved.' },
      { id: 'E34', title: 'A project named =HYPERLINK("x")', kind: 'projects', projects: ['HAZEL'], note: 'Key HAZEL, a Conformant project in configuration A.' },
      { id: 'E35', title: 'Any request not in section 2', kind: 'value', note: '`E35_UNLISTED_REQUESTS`. The fake throws on each, and records it as refused.' },
      { id: 'E36', title: 'An approved map, then the fingerprint changes', kind: 'variation', variations: { e36ConfigEdited }, note: 'Use `E08_APPROVED_MAP` on configuration H, then apply the variation.' },
      { id: 'E37', title: 'The whole sample estate', kind: 'value', note: 'Expected results are in `expected.ts`: 60 projects, 18 Conformant, 7 Mappable, 22 Remediable, 5 Not assessed, 8 Incompatible.' },
      { id: 'E38', title: 'A missing field and an unreadable workflow', kind: 'projects', projects: ['EDELWEISS'], note: 'Its field scheme lacks Deliverable ID and its workflow scheme answers 403.' },
      { id: 'E39', title: 'The issue count could not be read', kind: 'projects', projects: ['FOXGLOVE', 'GENTIAN'], note: 'FOXGLOVE has no insight in its reply. GENTIAN\'s counts all answer 403, so its Epic count is not read.' },
      { id: 'E40', title: 'Insight reports 40 issues and the count says 0', kind: 'projects', projects: ['HELIOTROPE'], note: 'Every count answers 0 for this project.' },
      { id: 'E41', title: 'A new unrelated link type', kind: 'variation', variations: { e41UnrelatedLinkType }, note: 'Added to the site. No fingerprint changes.' },
      { id: 'E42', title: 'JIRA_DISCOVERY_SCOPES missing, or with manage:jira-configuration', kind: 'not-data', note: 'An environment variable and a command line. No Jira reply is involved.' },
      { id: 'E43', title: 'Raw replies with names, emails and a user\'s board', kind: 'value', note: 'See `PERSONAL_MARKERS` in people.ts. The traps are in project leads, archived-by, the workflow scheme\'s last modifier, and three personal boards.' },
      { id: 'E44', title: 'A --project scan after a full one', kind: 'not-data', note: 'This is about which scan is current, a database matter. The estate is the whole estate.' },
      { id: 'E45', title: 'Two fields both named exactly Deliverable ID', kind: 'projects', projects: ['YUCCA'], note: 'Configuration P.' },
      { id: 'E46', title: 'The field scheme gives Risk Tier to Epics only', kind: 'variation', variations: { e46FieldOnOneType }, note: 'Applied to configuration A, whose contexts for Risk Tier still cover every issue type.' },
];

export const CASES: Readonly<Record<string, CaseDef>> = Object.fromEntries(CASE_LIST.map((c) => [c.id, c]));
