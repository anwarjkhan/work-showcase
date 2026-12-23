/**
 * The two exports of the estate scan (work packet 08, section 10): `gaps.csv`, one row for each configuration and gap,
 * and `fix-backlog.csv`, one row for each thing to change, with every fix it needs and the projects it helps, most
 * first. Pure functions over plain data, so the static app can build them in the browser with no server and no
 * database. `export-load.ts` reads the same data from the scan's tables.
 *
 * A project is set aside when its class is Incompatible or Not assessed. A row helps the projects that use the thing
 * and are not set aside.
 */
import type { ChangeKind, Dimension, EstateClass, GapKind } from './types';

export interface ExportProject {
  /** Jira's id for it. */
  id: string;
  key: string;
  /** Comes from outside the app: it can start with `=`. Every cell is guarded. */
  name: string;
  class: EstateClass;
  /** The fingerprint of its configuration. Null for a team-managed project, or one that could not be read. */
  fingerprint: string | null;
}

export interface ExportConfiguration {
  fingerprint: string;
  /** `cfg-` and the shortest prefix of the fingerprint that is unique in the scan. */
  shortId: string;
  class: EstateClass;
}

/** A row of the `gap` table. A usage gap has a project and no fingerprint; any other has a fingerprint. */
export interface ExportGap {
  /** Where the scan put it. Gaps keep this order within a configuration. */
  position: number;
  fingerprint: string | null;
  projectId: string | null;
  dimension: Dimension;
  kind: GapKind;
  item: string;
  issueTypes: string[];
  found: string[];
  action: string;
}

/** A row of the `gap_target` table: a thing to change for a gap, and a project that uses it. */
export interface ExportTarget {
  position: number;
  kind: ChangeKind;
  /** Jira's id for it, `default` for the Default Workflow Scheme, `site` for the site. */
  externalId: string;
  projectId: string;
}

/** What the exports need of a scan. Plain data: it can be stored, sent and read back as JSON. */
export interface ExportAssessment {
  projects: ExportProject[];
  configurations: ExportConfiguration[];
  gaps: ExportGap[];
  targets: ExportTarget[];
  /** The scan's site warnings. They belong to the site, not to a configuration. */
  warnings: Array<{ code: string; text: string }>;
}

export const GAPS_FILE = 'gaps.csv';
export const FIX_BACKLOG_FILE = 'fix-backlog.csv';
/** Excel reads a file as UTF-8 only when it starts with this mark. */
export const CSV_BOM = '\uFEFF';

const SET_ASIDE: ReadonlySet<EstateClass> = new Set<EstateClass>(['incompatible', 'not-assessed']);
export const isSetAside = (cls: EstateClass) => SET_ASIDE.has(cls);

// ---------------------------------------------------------------------------
// CSV

/** A cell that starts with one of these is run as a formula by a spreadsheet. */
const FORMULA_START = /^[=+\-@\t\r]/;

/** Makes text safe for a spreadsheet: a leading apostrophe on anything that could be a formula. */
export function guardCell(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** Guarded, then quoted, with a quote inside doubled. Every cell is quoted. */
export function csvCell(text: string): string {
  return `"${guardCell(text).replace(/"/g, '""')}"`;
}

/** A UTF-8 file with a byte order mark, every cell quoted, rows ended by CRLF. */
export function toCsv(header: readonly string[], rows: ReadonlyArray<readonly string[]>): string {
  return CSV_BOM + [header, ...rows].map((r) => r.map(csvCell).join(',') + '\r\n').join('');
}

// ---------------------------------------------------------------------------
// what both exports share

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const LAST = '\uffff';
const join = (parts: readonly string[]) => parts.join('; ');

class Index {
  readonly projectOf: Map<string, ExportProject>;
  readonly configOf: Map<string, ExportConfiguration>;
  readonly targetsOf = new Map<number, ExportTarget[]>();
  constructor(a: ExportAssessment) {
    this.projectOf = new Map(a.projects.map((p) => [p.id, p]));
    this.configOf = new Map(a.configurations.map((c) => [c.fingerprint, c]));
    for (const t of a.targets) this.targetsOf.set(t.position, [...(this.targetsOf.get(t.position) ?? []), t]);
  }
  /** The projects that use the thing, of those not set aside. A target that names an unknown project helps nobody. */
  helped(targets: readonly ExportTarget[]): ExportProject[] {
    const seen = new Map<string, ExportProject>();
    for (const t of targets) {
      const p = this.projectOf.get(t.projectId);
      if (p && !isSetAside(p.class)) seen.set(p.id, p);
    }
    return sortedProjects([...seen.values()]);
  }
}
const sortedProjects = (ps: readonly ExportProject[]) => [...ps].sort((x, y) => byText(x.key, y.key) || byText(x.id, y.id));
const firstKey = (ps: readonly ExportProject[]) => ps[0]?.key ?? LAST;
const thingLabel = (t: { kind: ChangeKind; externalId: string }) => `${t.kind} ${t.externalId}`;

// ---------------------------------------------------------------------------
// gaps.csv

export const GAPS_HEADER = [
  'Configuration',
  'Configuration class',
  'Dimension',
  'Kind',
  'Item',
  'Issue types',
  'Found',
  'What to change',
  'Things to change',
  'Projects',
  'Project keys',
  'Project names',
] as const;

/**
 * The rows of the gap report, in this order:
 * 1. site warnings, as they are shown above the results;
 * 2. the gaps of each configuration, configurations with the most projects not set aside first, then by the first of
 *    their project keys; a configuration's gaps keep the scan's order (dimension, then as found);
 * 3. usage gaps, which belong to one project each, by project key.
 * `Projects` counts the keys beside it. A gap with things to change names the projects that use them; one that a map
 * settles (no thing) names the projects of its configuration; both leave out those set aside.
 */
export function gapRows(a: ExportAssessment): string[][] {
  const ix = new Index(a);
  const rows: string[][] = [];

  for (const w of a.warnings) rows.push(['', '', 'site', 'warning', w.code, '', '', w.text, thingLabel({ kind: 'site', externalId: 'site' }), '', '', '']);

  const live = (cfg: ExportConfiguration) => sortedProjects(a.projects.filter((p) => p.fingerprint === cfg.fingerprint && !isSetAside(p.class)));
  const order = a.configurations
    .map((cfg) => ({ cfg, projects: live(cfg) }))
    .sort((x, y) => y.projects.length - x.projects.length || byText(firstKey(x.projects), firstKey(y.projects)) || byText(x.cfg.shortId, y.cfg.shortId));
  const gaps = [...a.gaps].sort((x, y) => x.position - y.position);
  for (const { cfg, projects } of order) {
    for (const g of gaps.filter((x) => x.fingerprint === cfg.fingerprint)) {
      const targets = ix.targetsOf.get(g.position) ?? [];
      const helped = targets.length > 0 ? ix.helped(targets) : projects;
      // The things, each with the projects of this gap that use it, ordered by the first of those.
      const things = new Map<string, { kind: ChangeKind; externalId: string; first: string }>();
      for (const t of targets) {
        const p = ix.projectOf.get(t.projectId);
        if (!p || isSetAside(p.class)) continue;
        const key = thingLabel(t);
        const known = things.get(key);
        things.set(key, { kind: t.kind, externalId: t.externalId, first: known && known.first < p.key ? known.first : p.key });
      }
      const ordered = [...things.values()].sort((x, y) => byText(x.first, y.first) || byText(x.kind, y.kind) || byText(x.externalId, y.externalId));
      rows.push(row(cfg, g, ordered.map(thingLabel), helped));
    }
  }

  const usage = gaps.filter((g) => g.fingerprint === null && g.projectId !== null).map((g) => ({ g, p: ix.projectOf.get(g.projectId!) })).filter((x): x is { g: ExportGap; p: ExportProject } => x.p !== undefined);
  usage.sort((x, y) => byText(x.p.key, y.p.key) || x.g.position - y.g.position);
  for (const { g, p } of usage) rows.push(row(p.fingerprint === null ? undefined : ix.configOf.get(p.fingerprint), g, [], [p]));
  return rows;
}

function row(cfg: ExportConfiguration | undefined, g: ExportGap, things: readonly string[], projects: readonly ExportProject[]): string[] {
  return [
    cfg?.shortId ?? '',
    cfg?.class ?? '',
    g.dimension,
    g.kind,
    g.item,
    join(g.issueTypes),
    join(g.found),
    g.action,
    join(things),
    String(projects.length),
    join(projects.map((p) => p.key)),
    join(projects.map((p) => p.name)),
  ];
}

export const gapsCsv = (a: ExportAssessment): string => toCsv(GAPS_HEADER, gapRows(a));

// ---------------------------------------------------------------------------
// fix-backlog.csv

export const BACKLOG_HEADER = ['Rank', 'Thing kind', 'Thing id', 'Configurations', 'Fixes', 'What to change', 'Projects helped', 'Project keys', 'Project names'] as const;

export interface BacklogRow {
  /** 1 is first. Rows that help as many projects are ordered by the first of their project keys, then by thing. */
  rank: number;
  kind: ChangeKind;
  externalId: string;
  /** Short ids of the configurations whose gaps need this thing changed. */
  configurations: string[];
  /** Each fix once, in the scan's order. */
  fixes: string[];
  projects: Array<{ key: string; name: string }>;
}

/**
 * One row for each thing to change: every gap that names it, as a fix, and the projects that use it and are not set
 * aside, most first. A thing that only set-aside projects use has no row. A gap that a map settles, and a usage gap,
 * name no thing and are not in it.
 */
export function backlogRows(a: ExportAssessment): BacklogRow[] {
  const ix = new Index(a);
  const gapOf = new Map(a.gaps.map((g) => [g.position, g]));
  const things = new Map<string, { kind: ChangeKind; externalId: string; projects: Map<string, ExportProject>; fixes: Map<number, ExportGap>; configs: Set<string> }>();
  for (const t of a.targets) {
    const p = ix.projectOf.get(t.projectId);
    const g = gapOf.get(t.position);
    if (!p || isSetAside(p.class) || !g) continue;
    const key = thingLabel(t);
    const thing = things.get(key) ?? { kind: t.kind, externalId: t.externalId, projects: new Map(), fixes: new Map(), configs: new Set() };
    thing.projects.set(p.id, p);
    thing.fixes.set(g.position, g);
    const cfg = g.fingerprint === null ? undefined : ix.configOf.get(g.fingerprint);
    if (cfg) thing.configs.add(cfg.shortId);
    things.set(key, thing);
  }
  const sorted = [...things.values()]
    .map((t) => ({ ...t, list: sortedProjects([...t.projects.values()]) }))
    .sort((x, y) => y.list.length - x.list.length || byText(firstKey(x.list), firstKey(y.list)) || byText(x.kind, y.kind) || byText(x.externalId, y.externalId));
  return sorted.map((t, i) => ({
    rank: i + 1,
    kind: t.kind,
    externalId: t.externalId,
    configurations: [...t.configs].sort(byText),
    fixes: [...new Set([...t.fixes.values()].sort((x, y) => x.position - y.position).map((g) => g.action))],
    projects: t.list.map((p) => ({ key: p.key, name: p.name })),
  }));
}

export const fixBacklogCsv = (a: ExportAssessment): string =>
  toCsv(
    BACKLOG_HEADER,
    backlogRows(a).map((r) => [String(r.rank), r.kind, r.externalId, join(r.configurations), String(r.fixes.length), r.fixes.join(' | '), String(r.projects.length), join(r.projects.map((p) => p.key)), join(r.projects.map((p) => p.name))]),
  );

/** Both files, as the screen's "Export gap report" button saves them. No server is needed. */
export function exportFiles(a: ExportAssessment): Array<{ name: string; content: string; type: string }> {
  return [
    { name: GAPS_FILE, content: gapsCsv(a), type: 'text/csv;charset=utf-8' },
    { name: FIX_BACKLOG_FILE, content: fixBacklogCsv(a), type: 'text/csv;charset=utf-8' },
  ];
}

