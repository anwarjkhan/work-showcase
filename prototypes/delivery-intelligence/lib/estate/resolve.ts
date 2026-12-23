/**
 * Turns what a scan stored into one comparable configuration for one company-managed project
 * (work packet 08, section 3). Pure: no database, network or clock.
 *
 * `resolved` holds names and never ids, so two projects with the same setup have the same value
 * whatever their ids. `sources` holds the ids behind it, outside the fingerprint, so a gap can name
 * what an admin must change. A piece that was not read makes the whole project not read: half a
 * configuration would look like a different one.
 */
import { canonicalJson } from './canonical';
import { matchName } from './match';
import { contextsFor, type RawIssueType, type RawKind, type RawScheme, type RawSite } from './raw';
import type { ConfigDimension, ProjectStyle } from './types';
import { CUSTOM_FIELDS, FIELD_KIND_SCHEMA, ISSUE_TYPES, LINK_TYPES } from '@/lib/jira/template';

export interface ResolvedStatus {
  name: string;
  /** `to-do`, `in-progress` or `done`, as the template says it. Any other word is kept as Jira sent it. */
  category: string;
}
/**
 * One from-and-to pair. A transition from several statuses is several pairs, and two transitions with the same ends
 * are one pair: they are compared by their ends, not their names. The initial transition is not compared, so it is left out.
 */
export interface ResolvedTransition {
  /** Null for a transition from any status. */
  from: string | null;
  /** Null only for a global transition that loops: from any status back to itself. */
  to: string | null;
  global: boolean;
}
export interface ResolvedWorkflow {
  issueType: string;
  statuses: ResolvedStatus[];
  transitions: ResolvedTransition[];
}
export interface ResolvedField {
  name: string;
  /** The raw Jira type, such as `...customfieldtypes:textfield`. Null when Jira names none. */
  kind: string | null;
  /**
   * One entry for each issue type of the project that a context covers, with that context's options. Several
   * contexts can apply to one project for different types and different options, so options belong to the type.
   * Null options: the field's type has no options.
   */
  contexts: Array<{ issueType: string; options: string[] | null }>;
  /** The issue types the field scheme limits it to. Null: every compared type has it, whether the scheme says so by naming none or by naming them all. */
  schemeTypes: string[] | null;
  /** The issue types whose create or edit screen shows it. */
  screenTypes: string[];
}
export interface ResolvedConfig {
  style: ProjectStyle;
  /** Every type of the project's scheme, those outside the template too (packet 08, section 3). */
  issueTypes: Array<{ name: string; level: number }>;
  /** Only for types that could stand for a template type. */
  workflows: ResolvedWorkflow[];
  /** Only fields that could stand for a template field, and that the project's field scheme has. */
  fields: ResolvedField[];
  /** Only link types that could stand for a template one. */
  linkTypes: Array<{ name: string; inward: string; outward: string }>;
}

export interface ConfigSources {
  /** The scheme ids the project uses. */
  schemes: Record<'issue-type-scheme' | 'workflow-scheme' | 'field-scheme' | 'issue-type-screen-scheme', string>;
  /** Every issue type of the project. The rest is null for a type that is not compared. */
  issueTypes: Array<{
    name: string;
    id: string;
    workflowId: string | null;
    screenSchemeId: string | null;
    createScreenId: string | null;
    editScreenId: string | null;
  }>;
  /** In the order of `resolved.fields`. A name can appear twice: two fields can have one name. */
  fields: Array<{ name: string; fieldId: string; contextIds: string[] }>;
}

/** A part a scan could not read. `dimensions` are the ones it feeds directly, so 08.6 can word `not-read:<dimension>`. */
export interface NotReadPart {
  kind: RawKind | 'site';
  /** Null when the project has no such scheme on record. */
  id: string | null;
  dimensions: ConfigDimension[];
  reason: string;
}

export type Resolution = { resolved: ResolvedConfig; sources: ConfigSources } | { notRead: NotReadPart[] };

/** A stored scheme. `raw` is null when it was not read, and `why` says why when the scan said. */
export interface SchemeEntry<T> {
  name: string | null;
  raw: T | null;
  why?: string | null;
}
export type Schemes = { [K in RawKind]: ReadonlyMap<string, SchemeEntry<RawScheme[K]>> };
/** Null: that row was not read. `unreadIssueTypes`: site issue types in an odd shape, by id, with why. */
export type SiteRows = { [K in keyof RawSite]: RawSite[K] | null } & { unreadIssueTypes?: ReadonlyMap<string, string> };
export type ProjectUses = Partial<Record<'issue-type-scheme' | 'workflow-scheme' | 'field-scheme' | 'issue-type-screen-scheme', string>>;

const CATEGORY: Record<string, string> = { TODO: 'to-do', IN_PROGRESS: 'in-progress', DONE: 'done' };
/** By code unit, so the order is the same on every machine. */
const byValue = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sortedText = (list: readonly string[]) => [...list].sort(byValue);
const sortedBy = <T>(list: readonly T[], key: (x: T) => string) => [...list].sort((a, b) => byValue(key(a), key(b)));
const text = (x: unknown) => canonicalJson(x);

const couldBeTemplateType = (name: string) => ISSUE_TYPES.some((d) => matchName('issue-type', d.name, name) !== null);
/** A similar name counts only with the template field's kind (packet 08, section 5). Same words and an alias count whatever the kind, because a wrong kind is a gap. */
const couldBeTemplateField = (name: string, kind: string | null) =>
  CUSTOM_FIELDS.some((d) => {
    const match = matchName('field', d.name, name);
    return match !== null && (match !== 'similar' || (kind !== null && FIELD_KIND_SCHEMA[d.kind].includes(kind)));
  });
const couldBeTemplateLink = (name: string) => LINK_TYPES.some((d) => matchName('link-type', d.name, name) !== null);

function sortField(f: ResolvedField): ResolvedField {
  return {
    ...f,
    contexts: sortedBy(
      f.contexts.map((c) => ({ ...c, options: c.options ? sortedText(c.options) : null })),
      text,
    ),
    schemeTypes: f.schemeTypes ? sortedText(f.schemeTypes) : null,
    screenTypes: sortedText(f.screenTypes),
  };
}

/** Every list in a configuration sorted by value. The order it came in never counts. */
export function sortConfig(c: ResolvedConfig): ResolvedConfig {
  return {
    style: c.style,
    issueTypes: sortedBy(c.issueTypes, text),
    workflows: sortedBy(
      c.workflows.map((w) => ({ issueType: w.issueType, statuses: sortedBy(w.statuses, text), transitions: sortedBy(w.transitions, text) })),
      text,
    ),
    fields: sortedBy(c.fields.map(sortField), text),
    linkTypes: sortedBy(c.linkTypes, text),
  };
}

/** Name index of the workflows, built once for each stored map. */
const workflowIndexes = new WeakMap<object, Map<string, { id: string; entry: SchemeEntry<RawScheme['workflow']> }>>();
function workflowByName(workflows: Schemes['workflow'], name: string) {
  let index = workflowIndexes.get(workflows);
  if (!index) {
    index = new Map();
    for (const [id, entry] of workflows) if (entry.name !== null && !index.has(entry.name)) index.set(entry.name, { id, entry });
    workflowIndexes.set(workflows, index);
  }
  return index.get(name);
}

export function resolveProject(site: SiteRows, schemes: Schemes, project: { id: string; style: ProjectStyle; uses: ProjectUses }): Resolution {
  const missing: NotReadPart[] = [];
  const seen = new Set<string>();
  const note = (kind: NotReadPart['kind'], id: string | null, dimensions: ConfigDimension[], reason: string) => {
    const key = `${kind}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    missing.push({ kind, id, dimensions, reason });
  };

  /** A scheme the project uses, or null with the reason noted. */
  const scheme = <K extends keyof ProjectUses & RawKind>(kind: K, dimensions: ConfigDimension[]): { id: string; raw: RawScheme[K] } | null => {
    const id = project.uses[kind];
    if (id === undefined) {
      note(kind, null, dimensions, `No ${kind} was read for the project.`);
      return null;
    }
    const entry = schemes[kind].get(id);
    if (!entry || entry.raw === null) {
      note(kind, id, dimensions, entry?.why ?? `The ${kind} was not read.`);
      return null;
    }
    return { id, raw: entry.raw };
  };
  /** A piece of shared configuration by id, or null with the reason noted. */
  const piece = <K extends RawKind>(kind: K, id: string, dimensions: ConfigDimension[]): RawScheme[K] | null => {
    const entry = schemes[kind].get(id);
    if (!entry || entry.raw === null) {
      note(kind, id, dimensions, entry?.why ?? `The ${kind} ${id} was not read.`);
      return null;
    }
    return entry.raw;
  };

  const siteTypes = site['issue-types'];
  if (siteTypes === null) note('site', 'issue-types', ['issue-types', 'hierarchy'], 'The issue types of the site were not read.');
  const siteLinks = site['link-types'];
  if (siteLinks === null) note('site', 'link-types', ['links'], 'The link types of the site were not read.');
  const siteFields = site.fields;
  if (siteFields === null) note('site', 'fields', ['fields'], 'The custom fields of the site were not read.');

  const typeScheme = scheme('issue-type-scheme', ['issue-types', 'hierarchy']);
  const workflowScheme = scheme('workflow-scheme', ['workflows']);
  const fieldScheme = scheme('field-scheme', ['fields']);
  const screenScheme = scheme('issue-type-screen-scheme', ['screens']);

  // The project's types. Without them nothing else can be told apart.
  let types: RawIssueType[] | null = null;
  if (typeScheme && siteTypes) {
    const byId = new Map(siteTypes.map((x) => [x.id, x]));
    const found = typeScheme.raw.issueTypeIds.map((id) => byId.get(id));
    const unknown = typeScheme.raw.issueTypeIds.filter((_, i) => found[i] === undefined);
    const odd = unknown.filter((id) => site.unreadIssueTypes?.has(id));
    if (odd.length > 0) note('site', 'issue-types', ['issue-types', 'hierarchy'], odd.map((id) => `Issue type ${id}: ${site.unreadIssueTypes!.get(id)}`).join(' '));
    if (unknown.length > odd.length) note('issue-type-scheme', typeScheme.id, ['issue-types', 'hierarchy'], `The scheme names issue types the site list does not have: ${unknown.filter((id) => !odd.includes(id)).join(', ')}.`);
    if (unknown.length === 0) types = found as RawIssueType[];
  }
  if (!types) return { notRead: missing };
  const relevant = types.filter((x) => couldBeTemplateType(x.name));

  // Workflows.
  const workflows: ResolvedWorkflow[] = [];
  const workflowIdOf = new Map<string, string>();
  if (workflowScheme) {
    for (const type of relevant) {
      const name = workflowScheme.raw.workflowOf[type.id] ?? workflowScheme.raw.defaultWorkflow;
      const found = workflowByName(schemes.workflow, name);
      if (!found || found.entry.raw === null) {
        note('workflow', found?.id ?? `name:${name}`, ['workflows'], found?.entry.why ?? `The workflow ${name} was not read.`);
        continue;
      }
      const ends = new Map<string, ResolvedTransition>();
      const add = (pair: ResolvedTransition) => ends.set(text(pair), pair);
      let odd = false;
      for (const t of found.entry.raw.transitions) {
        if (t.type === 'INITIAL') continue;
        // A transition with no end loops back to where it came from.
        if (t.type === 'GLOBAL') add({ from: null, to: t.to, global: true });
        else if (t.type === 'DIRECTED' && t.from.length > 0) for (const from of t.from) add({ from, to: t.to ?? from, global: false });
        else odd = true;
      }
      const transitions = [...ends.values()];
      if (odd) {
        note('workflow', found.id, ['workflows'], `The workflow ${name} has a transition that could not be read.`);
        continue;
      }
      workflowIdOf.set(type.id, found.id);
      workflows.push({
        issueType: type.name,
        statuses: found.entry.raw.statuses.map((s) => ({ name: s.name, category: CATEGORY[s.category] ?? s.category })),
        transitions,
      });
    }
  }

  // Screens: which fields each issue type shows when it is created or edited.
  const shown = new Map<string, Set<string>>();
  const screenIds = new Map<string, { screenSchemeId: string; create: string; edit: string }>();
  if (screenScheme) {
    for (const type of relevant) {
      const screenSchemeId = screenScheme.raw.screenSchemeOf[type.id] ?? screenScheme.raw.screenSchemeOf.default;
      if (screenSchemeId === undefined) {
        note('issue-type-screen-scheme', screenScheme.id, ['screens'], `The scheme has no screen scheme for ${type.name} and no default.`);
        continue;
      }
      const ss = piece('screen-scheme', screenSchemeId, ['screens']);
      if (!ss) continue;
      const create = ss.create ?? ss.default;
      const edit = ss.edit ?? ss.default;
      if (create === null || edit === null) {
        note('screen-scheme', screenSchemeId, ['screens'], 'The screen scheme names no create or edit screen and no default.');
        continue;
      }
      const create_ = piece('screen', create, ['screens']);
      const edit_ = piece('screen', edit, ['screens']);
      if (!create_ || !edit_) continue;
      shown.set(type.id, new Set([...create_.fieldIds, ...edit_.fieldIds]));
      screenIds.set(type.id, { screenSchemeId, create, edit });
    }
  }

  // Fields. A field the project's scheme lacks is missing, whatever its context, so it is not read at all.
  const pairs: Array<{ field: ResolvedField; source: ConfigSources['fields'][number] }> = [];
  if (siteFields && fieldScheme) {
    const inScheme = new Map(fieldScheme.raw.fields.map((f) => [f.id, f]));
    const onSite = new Set(siteFields.map((f) => f.id));
    // A field of the scheme that the site list gave in an odd shape has a row with nothing read.
    for (const f of fieldScheme.raw.fields) if (!onSite.has(f.id) && schemes.field.has(f.id)) piece('field', f.id, ['fields']);
    for (const f of siteFields) {
      if (!couldBeTemplateField(f.name, f.custom)) continue;
      const entry = inScheme.get(f.id);
      if (!entry) continue;
      const raw = piece('field', f.id, ['fields']);
      if (!raw) continue;
      const used = contextsFor(raw.contexts, project.id);
      const contexts = used.flatMap((c) =>
        (c.issueTypeIds === 'any' ? relevant : relevant.filter((x) => (c.issueTypeIds as string[]).includes(x.id))).map((x) => ({ issueType: x.name, options: c.options })),
      );
      const limitedTo = relevant.filter((x) => entry.onlyTypes.includes(x.id));
      pairs.push({
        field: sortField({
          name: f.name,
          kind: f.custom,
          contexts,
          schemeTypes: entry.onlyTypes.length === 0 || limitedTo.length === relevant.length ? null : limitedTo.map((x) => x.name),
          screenTypes: relevant.filter((x) => shown.get(x.id)?.has(f.id)).map((x) => x.name),
        }),
        source: { name: f.name, fieldId: f.id, contextIds: used.map((c) => c.id).sort(byValue) },
      });
    }
  }

  if (missing.length > 0) return { notRead: missing };

  pairs.sort((a, b) => byValue(text(a.field), text(b.field)) || byValue(a.source.fieldId, b.source.fieldId));
  const resolved = sortConfig({
    style: project.style,
    issueTypes: types.map((x) => ({ name: x.name, level: x.level })),
    workflows,
    fields: pairs.map((p) => p.field),
    linkTypes: siteLinks!.filter((l) => couldBeTemplateLink(l.name)).map((l) => ({ name: l.name, inward: l.inward, outward: l.outward })),
  });
  const sources: ConfigSources = {
    schemes: {
      'issue-type-scheme': typeScheme!.id,
      'workflow-scheme': workflowScheme!.id,
      'field-scheme': fieldScheme!.id,
      'issue-type-screen-scheme': screenScheme!.id,
    },
    issueTypes: sortedBy(
      types.map((x) => ({
        name: x.name,
        id: x.id,
        workflowId: workflowIdOf.get(x.id) ?? null,
        screenSchemeId: screenIds.get(x.id)?.screenSchemeId ?? null,
        createScreenId: screenIds.get(x.id)?.create ?? null,
        editScreenId: screenIds.get(x.id)?.edit ?? null,
      })),
      (x) => `${x.name}\u0000${x.id}`,
    ),
    fields: pairs.map((p) => p.source),
  };
  return { resolved, sources };
}
