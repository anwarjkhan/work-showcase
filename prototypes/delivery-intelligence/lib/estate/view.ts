/**
 * What the estate discovery screen shows, and how it works the figures out (work packet 08, sections 4, 6 and 10; task 08.8).
 *
 * `EstateView` is plain data: it can be stored as JSON and read back. The static app has no database, so it reads the
 * sample's view from `stored-view.ts`; `view-load.ts` builds the same shape from a scan's tables (command line and
 * tests). This file imports only types and `export.ts`, so it is safe in the browser: no pg, no Drizzle.
 *
 * Percentages are rounded by the largest remainder, so the rounded shares beside a set of counts always add up to 100.
 */
import type { ExportAssessment, ExportConfiguration, ExportGap, ExportProject, ExportTarget } from './export';
import { isSetAside } from './export';
import { CONFIG_DIMENSIONS, type ChangeKind, type ConfigDimension, type Dimension, type EstateClass, type EstateReason, type MapItem, type MapMatch, type ScanKind } from './types';

/** One project as the screen shows it. */
export interface ViewProject extends ExportProject {
  /** The project category in Jira, or null when it has none. */
  silo: string | null;
  reasons: EstateReason[];
}

/** The sums behind one score. Both are null when the dimension was not read; 0 items means nothing to score. */
export interface ViewScore {
  total: number | null;
  items: number | null;
}

export interface ViewConfiguration extends ExportConfiguration {
  reasons: EstateReason[];
  dimensions: Record<ConfigDimension, ViewScore>;
}

/** A name the scan suggested for a template item. It applies only once a named person approves it. */
export interface ViewSuggestion {
  fingerprint: string;
  itemKind: MapItem;
  /** The template's name for the issue type, for a status; empty for anything else. */
  issueType: string;
  templateItem: string;
  candidate: string;
  match: MapMatch;
  state: 'suggested' | 'approved';
  /** The live approval, when there is one. */
  approvalId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}

/** What the scan counted for one project and field (a `usage_count` row). A field with no row was not measured. */
export interface ViewUsageCount {
  projectId: string;
  field: string;
  /** Both null when not read; `total` 0 means nothing to measure. */
  filled: number | null;
  total: number | null;
}

export interface ViewScan {
  kind: ScanKind;
  startedAt: string;
  finishedAt: string | null;
  templateVersion: string;
}

export interface EstateView extends ExportAssessment {
  /** The scan shown. Null for the sample, which is not a stored scan. An approval names it, and is refused for any other. */
  runId: string | null;
  scan: ViewScan;
  projects: ViewProject[];
  configurations: ViewConfiguration[];
  suggestions: ViewSuggestion[];
  /** The counts behind usage. Without a count a field is "not measured", never "no gap" (packet 08, section 4). */
  usage: ViewUsageCount[];
  /** The template's usage fields, in its order: what a project could be measured on. */
  usageFields: string[];
}

// ---------------------------------------------------------------------------
// Words

/** The classes in the order the screen lists them. */
export const CLASS_ORDER: readonly EstateClass[] = ['conformant', 'mappable', 'remediable', 'incompatible', 'not-assessed'];

export const CLASS_LABEL: Record<EstateClass, string> = {
  conformant: 'Conformant',
  mappable: 'Mappable',
  remediable: 'Remediable',
  incompatible: 'Incompatible',
  'not-assessed': 'Not assessed',
};

export const CLASS_MEANING: Record<EstateClass, string> = {
  conformant: 'Every required item matches the template.',
  mappable: 'Every difference is absorbed by a map or by the workflow, so no Jira change is needed.',
  remediable: 'At least one required item is missing or wrong, and no map absorbs it.',
  incompatible: 'Set aside: team-managed, archived, empty, stale, or without an Epic-level issue.',
  'not-assessed': 'Something could not be read, so no class is guessed.',
};

export const DIMENSION_LABEL: Record<Dimension, string> = {
  'issue-types': 'Issue types',
  hierarchy: 'Hierarchy',
  fields: 'Fields',
  workflows: 'Workflows',
  links: 'Links',
  screens: 'Screens',
  usage: 'Usage',
};

/** The five dimensions the table shows; the detail panel shows all seven. */
export const TABLE_DIMENSIONS = ['issue-types', 'fields', 'workflows', 'links', 'screens'] as const satisfies readonly ConfigDimension[];

export const THING_LABEL: Record<ChangeKind, string> = {
  'issue-type-scheme': 'issue type scheme',
  'workflow-scheme': 'workflow scheme',
  workflow: 'workflow',
  'field-scheme': 'field scheme',
  field: 'field',
  'issue-type-screen-scheme': 'issue type screen scheme',
  'screen-scheme': 'screen scheme',
  screen: 'screen',
  site: 'site',
  'field-context': 'field context',
};

export const MATCH_LABEL: Record<MapMatch, string> = {
  'same-words': 'Same words',
  alias: 'Alias',
  similar: 'May be the same',
};

export const ITEM_LABEL: Record<MapItem, string> = {
  'issue-type': 'issue type',
  field: 'field',
  status: 'status',
  'link-type': 'link type',
};

/** The code of the site warning that says a usage field has not been counted (review of 08.6, item b5). */
export const USAGE_NOT_MEASURED_CODE = 'usage-not-measured';

// ---------------------------------------------------------------------------
// Rounding

/** 100 x total / items, rounded down, so 100 always means everything matches. Null with no items, or when not read. */
export function scorePercent(s: ViewScore): number | null {
  if (s.total === null || s.items === null || s.items === 0) return null;
  // Totals are multiples of a quarter: whole quarters keep the division exact.
  return Math.floor((100 * Math.round(s.total * 4)) / (4 * s.items));
}

/**
 * The share of each count in their sum, as whole percentages that add up to exactly 100 (largest remainder; a tie goes
 * to the earlier count). All zeros when the counts sum to 0.
 */
export function sharesOf(counts: readonly number[]): number[] {
  const sum = counts.reduce((a, b) => a + b, 0);
  if (sum <= 0) return counts.map(() => 0);
  const exact = counts.map((c) => (100 * c) / sum);
  const out = exact.map((x) => Math.floor(x));
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    out[i]! += 1;
    left -= 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Classes

const emptyClassCounts = (): Record<EstateClass, number> => ({ conformant: 0, mappable: 0, remediable: 0, incompatible: 0, 'not-assessed': 0 });

/** Projects of each class (the project's own class, which adds up to the projects scanned). */
export function projectClassCounts(view: Pick<EstateView, 'projects'>): Record<EstateClass, number> {
  const out = emptyClassCounts();
  for (const p of view.projects) out[p.class] += 1;
  return out;
}

/**
 * The class a configuration is listed under. A configuration has the class of its setup, never Incompatible: those rules
 * belong to the project. One whose projects are all set aside as Incompatible is listed as Incompatible, and shows its
 * projects only. An empty one keeps its own class.
 */
export function displayClass(config: ViewConfiguration, projects: readonly ViewProject[]): EstateClass {
  return projects.length > 0 && projects.every((p) => p.class === 'incompatible') ? 'incompatible' : config.class;
}

/** The projects of each configuration, by fingerprint, in key order. */
export function projectsByConfiguration(view: Pick<EstateView, 'projects'>): Map<string, ViewProject[]> {
  const out = new Map<string, ViewProject[]>();
  for (const p of [...view.projects].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    if (p.fingerprint === null) continue;
    out.set(p.fingerprint, [...(out.get(p.fingerprint) ?? []), p]);
  }
  return out;
}

export interface ClassSummary {
  class: EstateClass;
  projects: number;
  /** Configurations listed under this class. Projects with no configuration (team-managed, not read) add none. */
  configurations: number;
  /** Rounded share of all projects scanned. The five shares add up to 100. */
  share: number;
  /** Not rounded, for drawing the bar. */
  exactShare: number;
}

export interface Headline {
  projectsScanned: number;
  configurations: number;
  /** Conformant or mappable: no Jira change needed. */
  readyProjects: number;
  readyShare: number;
  /** Projects set aside or not assessed. */
  setAsideProjects: number;
  classes: ClassSummary[];
}

export function headlineOf(view: Pick<EstateView, 'projects' | 'configurations'>): Headline {
  const counts = projectClassCounts(view);
  const byConfig = projectsByConfiguration(view);
  const configs = emptyClassCounts();
  for (const c of view.configurations) configs[displayClass(c, byConfig.get(c.fingerprint) ?? [])] += 1;
  const total = view.projects.length;
  const shares = sharesOf(CLASS_ORDER.map((k) => counts[k]));
  const classes = CLASS_ORDER.map((k, i): ClassSummary => ({ class: k, projects: counts[k], configurations: configs[k], share: shares[i]!, exactShare: total === 0 ? 0 : (100 * counts[k]) / total }));
  const ready = counts.conformant + counts.mappable;
  return {
    projectsScanned: total,
    configurations: view.configurations.length,
    readyProjects: ready,
    // The sum of the two rounded class shares, so the tile always agrees with the legend beside it.
    readyShare: classes.filter((c) => c.class === 'conformant' || c.class === 'mappable').reduce((n, c) => n + c.share, 0),
    setAsideProjects: counts.incompatible + counts['not-assessed'],
    classes,
  };
}

// ---------------------------------------------------------------------------
// Silos

export interface SiloRow {
  silo: string;
  projects: number;
  counts: Record<EstateClass, number>;
  /** Rounded shares of this silo's projects. They add up to 100 (all 0 for a silo with no projects). */
  shares: Record<EstateClass, number>;
}

export const NO_SILO = 'No category';

/** The projects of each silo (project category) by class. Largest silo first, then by name. */
export function siloRows(view: Pick<EstateView, 'projects'>): SiloRow[] {
  const groups = new Map<string, ViewProject[]>();
  for (const p of view.projects) groups.set(p.silo ?? NO_SILO, [...(groups.get(p.silo ?? NO_SILO) ?? []), p]);
  return [...groups]
    .map(([silo, ps]): SiloRow => {
      const counts = emptyClassCounts();
      for (const p of ps) counts[p.class] += 1;
      const shares = sharesOf(CLASS_ORDER.map((k) => counts[k]));
      return { silo, projects: ps.length, counts, shares: Object.fromEntries(CLASS_ORDER.map((k, i) => [k, shares[i]!])) as Record<EstateClass, number> };
    })
    .sort((a, b) => b.projects - a.projects || (a.silo < b.silo ? -1 : a.silo > b.silo ? 1 : 0));
}

// ---------------------------------------------------------------------------
// Configurations

/** A score as the screen shows it: a whole percentage, nothing to score, or not read. */
export type ScoreShown = { kind: 'percent'; value: number } | { kind: 'none' } | { kind: 'not-read' };

export function scoreShown(s: ViewScore): ScoreShown {
  if (s.total === null || s.items === null) return { kind: 'not-read' };
  const value = scorePercent(s);
  return value === null ? { kind: 'none' } : { kind: 'percent', value };
}

/** green from 90, amber from 60, red below. */
export function scoreTone(value: number): 'green' | 'amber' | 'red' {
  return value >= 90 ? 'green' : value >= 60 ? 'amber' : 'red';
}

export interface UsageSummary {
  /** Counts actually taken for projects of the configuration that are not set aside: a project and a field, with issues to measure. 0 means not measured. */
  counted: number;
  /** Usage fields counted for at least one project of the configuration that is not set aside. */
  measuredFields: string[];
  /** The other usage fields: absent, without issues to count, not read, or only made present by an approved map. They are "not measured", never "no gap". */
  notMeasured: string[];
  /** Of the projects, those with a field filled on fewer than half of the issues it applies to. */
  lowProjects: number;
  gaps: ExportGap[];
}

export interface ConfigRow {
  config: ViewConfiguration;
  fingerprint: string;
  shortId: string;
  /** The class of its setup. */
  class: EstateClass;
  /** The class it is listed under: Incompatible when every project in it is set aside as Incompatible. */
  listedAs: EstateClass;
  projects: ViewProject[];
  /** Projects not set aside. */
  live: number;
  /** Projects set aside (Incompatible) or not assessed. */
  setAside: number;
  scores: Record<ConfigDimension, ScoreShown>;
  gaps: ExportGap[];
  biggestGap: ExportGap | null;
  nextStep: string;
  suggestions: ViewSuggestion[];
  usage: UsageSummary;
}

/** `“Peer Review” stands for “In review”` for an absorbed gap; the dimension and the item for any other. */
export function gapSummary(g: Pick<ExportGap, 'dimension' | 'kind' | 'item' | 'found'>): string {
  if (g.kind === 'absorbed' && g.found[0] && g.found[0] !== g.item) return `“${g.found[0]}” stands for “${g.item}”`;
  if (g.kind === 'absorbed') return `${g.item}: allowed, no change needed`;
  const how = g.kind === 'missing' ? 'missing' : g.kind === 'ambiguous' ? 'several could stand for it' : g.kind === 'low-usage' ? 'little used' : 'wrong';
  return `${DIMENSION_LABEL[g.dimension]}: ${g.item} (${how})`;
}

/** The gap to show first: the first gap that needs a Jira change in the lowest-scoring dimension, else the first absorbed one. */
export function biggestGapOf(gaps: readonly ExportGap[], scores: Record<ConfigDimension, ScoreShown>): ExportGap | null {
  const rank = (d: Dimension) => {
    const s = d === 'usage' ? undefined : scores[d];
    return s?.kind === 'percent' ? s.value : 101;
  };
  const real = gaps.filter((g) => g.kind !== 'absorbed' && g.dimension !== 'usage');
  const pool = real.length > 0 ? real : gaps.filter((g) => g.dimension !== 'usage');
  const sorted = [...pool].sort((a, b) => rank(a.dimension) - rank(b.dimension) || a.position - b.position);
  return sorted[0] ?? null;
}

/** What to do next, in a few words. */
export function nextStepOf(listedAs: EstateClass, own: EstateClass, biggest: ExportGap | null, suggestions: readonly ViewSuggestion[]): string {
  if (listedAs === 'incompatible') return 'Case by case: see its projects';
  if (own === 'not-assessed') return 'Read what was missing, then scan again';
  if (own === 'remediable') return biggest ? biggest.action : 'Change the configuration in Jira';
  if (own === 'mappable') {
    const open = suggestions.filter((s) => s.state === 'suggested' && s.match !== 'similar');
    const kinds = [...new Set(open.map((s) => ITEM_LABEL[s.itemKind]))];
    return kinds.length > 0 ? `Approve the ${kinds.join(' and ')} ${kinds.length === 1 && open.length === 1 ? 'map' : 'maps'}` : 'No Jira change needed';
  }
  return 'None: it matches the template';
}

/** The rows of the configuration table, largest first (most projects, then by short id). */
export function configRows(view: EstateView): ConfigRow[] {
  const byConfig = projectsByConfiguration(view);
  const gapsOf = new Map<string, ExportGap[]>();
  for (const g of [...view.gaps].sort((a, b) => a.position - b.position)) if (g.fingerprint !== null) gapsOf.set(g.fingerprint, [...(gapsOf.get(g.fingerprint) ?? []), g]);
  const counts = view.usage.filter((u) => u.filled !== null && u.total !== null && u.total > 0);
  const usageGaps = view.gaps.filter((g) => g.dimension === 'usage' && g.projectId !== null);
  const rows = view.configurations.map((config): ConfigRow => {
    const projects = byConfig.get(config.fingerprint) ?? [];
    const scores = Object.fromEntries(CONFIG_DIMENSIONS.map((d) => [d, scoreShown(config.dimensions[d])])) as Record<ConfigDimension, ScoreShown>;
    const gaps = gapsOf.get(config.fingerprint) ?? [];
    const biggestGap = biggestGapOf(gaps, scores);
    const suggestions = view.suggestions.filter((s) => s.fingerprint === config.fingerprint);
    const listedAs = displayClass(config, projects);
    const live = projects.filter((p) => !isSetAside(p.class));
    const ids = new Set(projects.map((p) => p.id));
    const mine = usageGaps.filter((g) => ids.has(g.projectId!));
    const liveIds = new Set(live.map((p) => p.id));
    const mineCounts = counts.filter((u) => liveIds.has(u.projectId));
    const measuredFields = view.usageFields.filter((f) => mineCounts.some((u) => u.field === f));
    return {
      config,
      fingerprint: config.fingerprint,
      shortId: config.shortId,
      class: config.class,
      listedAs,
      projects,
      live: live.length,
      setAside: projects.length - live.length,
      scores,
      gaps,
      biggestGap,
      nextStep: nextStepOf(listedAs, config.class, biggestGap, suggestions),
      suggestions,
      usage: { counted: mineCounts.length, measuredFields, notMeasured: view.usageFields.filter((f) => !measuredFields.includes(f)), lowProjects: new Set(mine.map((g) => g.projectId)).size, gaps: mine },
    };
  });
  return rows.sort((a, b) => b.projects.length - a.projects.length || (a.shortId < b.shortId ? -1 : a.shortId > b.shortId ? 1 : 0));
}

/** The things to change for one gap, as `workflow scheme`, with how many projects use each. */
export function thingsOfGap(view: Pick<EstateView, 'targets'>, g: Pick<ExportGap, 'position'>): Array<{ kind: ChangeKind; externalId: string; label: string; projects: number }> {
  const seen = new Map<string, { kind: ChangeKind; externalId: string; ids: Set<string> }>();
  for (const t of view.targets) {
    if (t.position !== g.position) continue;
    const key = `${t.kind}\u0000${t.externalId}`;
    const e = seen.get(key) ?? { kind: t.kind, externalId: t.externalId, ids: new Set<string>() };
    e.ids.add(t.projectId);
    seen.set(key, e);
  }
  return [...seen.values()].map((e) => ({ kind: e.kind, externalId: e.externalId, label: e.kind === 'site' ? 'the site' : `${THING_LABEL[e.kind]} ${e.externalId}`, projects: e.ids.size }));
}

/** Site warnings, the usage-not-measured ones last. They belong to the site, not to a configuration. */
export function warningsOf(view: Pick<EstateView, 'warnings'>): Array<{ code: string; text: string; usageNotMeasured: boolean }> {
  const all = view.warnings.map((w) => ({ ...w, usageNotMeasured: w.code === USAGE_NOT_MEASURED_CODE }));
  return [...all.filter((w) => !w.usageNotMeasured), ...all.filter((w) => w.usageNotMeasured)];
}

export interface SetAsideRow {
  class: EstateClass;
  reason: string;
  projects: ViewProject[];
}

/** Projects with no comparable configuration, or set aside, grouped by class and the first reason given. */
export function setAsideRows(view: Pick<EstateView, 'projects'>): SetAsideRow[] {
  const groups = new Map<string, SetAsideRow>();
  for (const p of view.projects) {
    if (!isSetAside(p.class)) continue;
    const reason = p.reasons[0]?.text ?? 'No reason was stored.';
    const key = `${p.class}\u0000${reason}`;
    const g = groups.get(key) ?? { class: p.class, reason, projects: [] };
    g.projects.push(p);
    groups.set(key, g);
  }
  const order = (c: EstateClass) => CLASS_ORDER.indexOf(c);
  return [...groups.values()]
    .map((g) => ({ ...g, projects: [...g.projects].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) }))
    .sort((a, b) => order(a.class) - order(b.class) || b.projects.length - a.projects.length || (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
}

/** True for the message `approveMap` and `withdrawMap` give when a newer scan has finished: the screen reloads. */
export function isNotTheScanShown(message: string): boolean {
  return /not the scan shown/i.test(message);
}

export type { ExportAssessment, ExportTarget };

/** A time from the scan, as `20 December 2026, 09:00 UTC`. Accepts the database form (`2026-12-20 09:00:02+00`). */
export function scanTime(value: string | null): string {
  if (value === null) return 'not finished';
  const iso = value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00');
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return value;
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(ms);
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).format(ms);
  return `${date}, ${time} UTC`;
}
