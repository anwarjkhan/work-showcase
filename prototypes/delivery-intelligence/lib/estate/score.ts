/**
 * Scores one configuration against the template (work packet 08, sections 4 and 5). Pure: no database, network or
 * clock. It is a function of the resolved configuration, the template, the maps a person approved for this
 * configuration, and what could not be read.
 *
 * Each item scores 1 when it matches, 0.75 when a map absorbs the difference, and 0 when it is missing or wrong.
 * Totals are kept in quarters, so no sum is ever a rounded float. Every item that is not a 1 leaves a finding, which
 * `gaps.ts` turns into gaps, and a suggestion where a map could help.
 */
import {
  CUSTOM_FIELDS,
  FIELD_KIND_LABEL,
  FIELD_KIND_SCHEMA,
  ISSUE_TYPES,
  LINK_TYPES,
  WORKFLOWS,
  type FieldDefinition,
  type IssueTypeDefinition,
  type IssueTypeId,
  type WorkflowDefinition,
} from '@/lib/jira/template';
import { matchName } from './match';
import type { ResolvedConfig, ResolvedField } from './resolve';
import { CONFIG_DIMENSIONS, type ConfigDimension, type GapKind, type MapItem, type MapMatch } from './types';

/** Theme and Initiative need Premium, so they are never scored (section 4). */
export const OPTIONAL_TYPES: readonly IssueTypeId[] = ['theme', 'initiative'];
export const REQUIRED_TYPES: readonly IssueTypeDefinition[] = ISSUE_TYPES.filter((t) => !OPTIONAL_TYPES.includes(t.id));

/** A map a person approved for this configuration. A status map belongs to one issue type, by the template's name for it. */
export interface ApprovedChoice {
  itemKind: MapItem;
  issueType: string;
  templateItem: string;
  candidate: string;
}

export interface DimensionScore {
  /** Null when the dimension was not read. */
  total: number | null;
  /** Null when not read. 0 means there was nothing to score. */
  items: number | null;
}

/** 100 x total / items, rounded down, so 100 always means everything matches. Null with no items or no read. */
export function percent(total: number | null, items: number | null): number | null {
  if (total === null || items === null || items === 0) return null;
  // Totals are multiples of a quarter: whole quarters keep the division exact.
  return Math.floor((100 * Math.round(total * 4)) / (4 * items));
}

// ---------------------------------------------------------------------------
// matching a template name to the names on the site

export interface Named<T> {
  name: string;
  ref: T;
}
export type NameMatch<T> =
  | { state: 'exact'; item: T }
  /** `match` is what the name is to the template's: a person can approve a `similar` one. */
  | { state: 'absorbed'; item: T; how: 'same-words' | 'alias' | 'approved'; match: MapMatch }
  /** Several could stand for it, so none does. */
  | { state: 'ambiguous'; items: T[] }
  /** Two with the exact name. The sync refuses that. */
  | { state: 'duplicate'; items: T[] }
  /** Nothing stands for it. `similar` are only "may be the same". */
  | { state: 'missing'; similar: T[] };

/**
 * An exact name beats every other. With none, a same-words or alias name (or the one a person approved) stands for it,
 * unless several could, and then nothing does. A similar name never does. One site name can stand for only one
 * template item: an exact name is kept for its own, and a name once absorbed is not offered again.
 */
export function matchNames<T>(kind: MapItem, templates: readonly string[], candidates: readonly Named<T>[], approved: (template: string) => string | undefined = () => undefined, similarOk: (template: string, ref: T) => boolean = () => true, onIgnored: (template: string, candidate: string) => void = () => undefined): Map<string, NameMatch<T>> {
  const out = new Map<string, NameMatch<T>>();
  const claimed = new Set<Named<T>>();
  for (const template of templates) {
    const exact = candidates.filter((c) => c.name === template);
    if (exact.length === 1) out.set(template, { state: 'exact', item: exact[0]!.ref });
    else if (exact.length > 1) out.set(template, { state: 'duplicate', items: exact.map((c) => c.ref) });
    for (const c of exact) claimed.add(c);
  }
  for (const template of templates) {
    if (out.has(template)) continue;
    const pool = candidates.filter((c) => !claimed.has(c));
    const wanted = approved(template);
    const named = wanted === undefined ? [] : pool.filter((c) => c.name === wanted);
    // Only a name that was suggested for it can be approved. Another, from a person or a bad write, applies to nothing.
    const chosen = named.filter((c) => {
      const m = matchName(kind, template, c.name);
      return m !== null && (m !== 'similar' || similarOk(template, c.ref));
    });
    if (named.length > 0 && chosen.length === 0) onIgnored(template, wanted!);
    if (chosen.length === 1) {
      claimed.add(chosen[0]!);
      const m = matchName(kind, template, chosen[0]!.name);
      out.set(template, { state: 'absorbed', item: chosen[0]!.ref, how: 'approved', match: m === 'same-words' || m === 'alias' ? m : 'similar' });
      continue;
    }
    const hits = pool.map((c) => ({ c, m: matchName(kind, template, c.name) })).map((h) => (h.m === 'similar' && !similarOk(template, h.c.ref) ? { ...h, m: null } : h));
    const absorbable = hits.filter((h) => h.m === 'same-words' || h.m === 'alias');
    if (chosen.length > 1) out.set(template, { state: 'ambiguous', items: chosen.map((c) => c.ref) });
    else if (absorbable.length > 1) out.set(template, { state: 'ambiguous', items: absorbable.map((h) => h.c.ref) });
    else if (absorbable.length === 1) {
      claimed.add(absorbable[0]!.c);
      out.set(template, { state: 'absorbed', item: absorbable[0]!.c.ref, how: absorbable[0]!.m as 'same-words' | 'alias', match: absorbable[0]!.m as 'same-words' | 'alias' });
    } else out.set(template, { state: 'missing', similar: hits.filter((h) => h.m === 'similar').map((h) => h.c.ref) });
  }
  return out;
}

const found = <T>(m: NameMatch<T>): T | null => (m.state === 'exact' || m.state === 'absorbed' ? m.item : null);

// ---------------------------------------------------------------------------
// what scoring leaves behind

/** What an admin changes to close a gap. `gaps.ts` finds the thing for each project. */
export type Fix =
  | { change: 'none' | 'issue-type-scheme' | 'workflow-scheme' | 'field-scheme' | 'site' }
  /** The context a project uses for the field at this index of the resolved fields, or the field when it has none. */
  | { change: 'field-context'; field: number }
  /** The edit screen of each of these issue types, by the site's name for them. */
  | { change: 'screen'; siteTypes: string[] };

/** One thing that is not a plain match. `problem` tells two problems of one item apart: one problem is one gap, however many issue types share it. */
export interface Finding {
  dimension: ConfigDimension;
  kind: Exclude<GapKind, 'low-usage'>;
  /** The template's name, or for a transition the template lacks, `from > to`. */
  item: string;
  problem: string;
  /** The template's names for the issue types it touches, in the template's order. */
  types: string[];
  /** What the site has instead, every candidate when there are several. */
  found: string[];
  action: string;
  fix: Fix;
}

export interface Suggestion {
  itemKind: MapItem;
  /** The template's name for the issue type of a status; empty for any other item. */
  issueType: string;
  templateItem: string;
  candidate: string;
  match: MapMatch;
  /** True when a person approved it for this configuration. */
  approved: boolean;
}

export interface Scored {
  dimensions: Record<ConfigDimension, DimensionScore>;
  findings: Finding[];
  suggestions: Suggestion[];
  /** Whether the configuration has anything not a plain 1 that a map cannot absorb (a 0), or only absorbed items (a 0.75). */
  hasWrong: boolean;
  hasAbsorbed: boolean;
  /** Template issue types that a site type stands for, with the site's name and level. */
  types: Map<IssueTypeId, { name: string; level: number }>;
  /** Template field name to the index in `config.fields` of the one that stands for it. */
  fields: Map<string, number>;
  /** Site issue types that stand for no template type, and optional types absent. */
  extraTypes: string[];
  optionalAbsent: boolean;
  /** Template names with a missing item and some name that may be the same. */
  maybe: Array<{ item: string; candidates: string[] }>;
  /** Approvals that apply to nothing, because their candidate was never suggested for the item. They change no score. */
  ignoredApprovals: ApprovedChoice[];
}

class Tally {
  quarters = 0;
  items = 0;
  zero = false;
  partial = false;
  add(score: 0 | 0.75 | 1) {
    this.items += 1;
    this.quarters += score * 4;
    if (score === 0) this.zero = true;
    if (score === 0.75) this.partial = true;
  }
  result(): DimensionScore {
    return { total: this.quarters / 4, items: this.items };
  }
}

const list = (names: readonly string[]) => names.join(', ');
const quote = (names: readonly string[]) => names.map((n) => `"${n}"`).join(', ');
const kindOk = (template: FieldDefinition, f: ResolvedField) => f.kind !== null && FIELD_KIND_SCHEMA[template.kind].includes(f.kind);

/**
 * Scores `config` against template 0.3.0. `notRead` names the dimensions nobody could read: they get no score and
 * no gaps. Pass the maps approved for this configuration only (those of another fingerprint have lapsed).
 */
export function scoreConfiguration(config: ResolvedConfig, approved: readonly ApprovedChoice[] = [], notRead: ReadonlySet<ConfigDimension> = new Set()): Scored {
  const findings: Finding[] = [];
  const suggestions: Suggestion[] = [];
  const maybe: Scored['maybe'] = [];
  const ignoredApprovals: ApprovedChoice[] = [];
  const ignoring = (itemKind: MapItem, issueType: string) => (templateItem: string, candidate: string) => {
    if (!ignoredApprovals.some((a) => a.itemKind === itemKind && a.issueType === issueType && a.templateItem === templateItem && a.candidate === candidate)) ignoredApprovals.push({ itemKind, issueType, templateItem, candidate });
  };
  const tallies = Object.fromEntries(CONFIG_DIMENSIONS.map((d) => [d, new Tally()])) as Record<ConfigDimension, Tally>;
  const approvedFor = (itemKind: MapItem, issueType: string) => (template: string) => approved.find((a) => a.itemKind === itemKind && a.issueType === issueType && a.templateItem === template)?.candidate;
  const find = (f: Omit<Finding, 'problem'> & { problem?: string }) => findings.push({ problem: '', ...f });
  const suggest = (itemKind: MapItem, issueType: string, templateItem: string, candidate: string, match: MapMatch, isApproved: boolean) =>
    suggestions.push({ itemKind, issueType, templateItem, candidate, match, approved: isApproved });
  /** Suggestions and notes from one match. Ambiguous matches suggest nothing: several could stand for it. */
  const record = <T>(itemKind: MapItem, issueType: string, template: string, m: NameMatch<T>, nameOf: (x: T) => string) => {
    if (m.state === 'absorbed') suggest(itemKind, issueType, template, nameOf(m.item), m.match, m.how === 'approved');
    if (m.state === 'missing' && m.similar.length > 0) {
      for (const x of m.similar) suggest(itemKind, issueType, template, nameOf(x), 'similar', false);
      maybe.push({ item: template, candidates: m.similar.map(nameOf) });
    }
  };

  // ---- issue types and hierarchy
  const typeMatches = matchNames('issue-type', REQUIRED_TYPES.map((t) => t.name), config.issueTypes.map((x, i) => ({ name: x.name, ref: i })), approvedFor('issue-type', ''), undefined, ignoring('issue-type', ''));
  const present = new Map<IssueTypeId, { name: string; level: number }>();
  const usedTypes = new Set<number>();
  for (const def of REQUIRED_TYPES) {
    const m = typeMatches.get(def.name)!;
    const index = found(m);
    if (index !== null) {
      const t = config.issueTypes[index]!;
      present.set(def.id, { name: t.name, level: t.level });
      usedTypes.add(index);
    }
    record('issue-type', '', def.name, m, (i) => config.issueTypes[i]!.name);
    const tally = tallies['issue-types'];
    const base = { dimension: 'issue-types' as const, item: def.name, types: [def.name], fix: { change: 'issue-type-scheme' } as Fix };
    if (m.state === 'exact') tally.add(1);
    else if (m.state === 'absorbed') {
      tally.add(0.75);
      find({ ...base, kind: 'absorbed', found: [config.issueTypes[m.item]!.name], action: `No Jira change is needed: ${config.issueTypes[m.item]!.name} stands for ${def.name}. Rename it, or keep the map.`, fix: { change: 'none' } });
    } else {
      tally.add(0);
      if (m.state === 'ambiguous') find({ ...base, kind: 'ambiguous', found: m.items.map((i) => config.issueTypes[i]!.name), action: `Keep one issue type for ${def.name}: ${quote(m.items.map((i) => config.issueTypes[i]!.name))} could each stand for it.` });
      else if (m.state === 'duplicate') find({ ...base, kind: 'wrong', found: m.items.map((i) => config.issueTypes[i]!.name), action: `Keep one issue type named exactly ${def.name}.` });
      else {
        const similar = m.similar.map((i) => config.issueTypes[i]!.name);
        find({ ...base, kind: 'missing', found: similar, action: `Add the issue type ${def.name} to the project's issue type scheme, with its workflow, fields and screen${similar.length > 0 ? ` (${quote(similar)} may be the same: approve the map)` : ''}.` });
      }
    }
  }
  for (const def of REQUIRED_TYPES) {
    const p = present.get(def.id);
    if (!p) continue; // An absent type is one gap, and is skipped everywhere else.
    if (p.level === def.level) tallies.hierarchy.add(1);
    else {
      tallies.hierarchy.add(0);
      find({ dimension: 'hierarchy', kind: 'wrong', item: def.name, types: [def.name], found: [`level ${p.level}`], action: `Put ${def.name} at hierarchy level ${def.level}, as the template has it. It is level ${p.level} now.`, fix: { change: 'site' } });
    }
  }
  const optionalAbsent = OPTIONAL_TYPES.some((id) => {
    const def = ISSUE_TYPES.find((t) => t.id === id)!;
    const m = matchNames('issue-type', [def.name], config.issueTypes.map((x, i) => ({ name: x.name, ref: i })), approvedFor('issue-type', ''), undefined, ignoring('issue-type', '')).get(def.name)!;
    const index = found(m);
    if (index !== null) usedTypes.add(index);
    return index === null;
  });
  const extraTypes = config.issueTypes.filter((_, i) => !usedTypes.has(i)).map((x) => x.name);

  /** The present required types of a template field, in the template's order. */
  const typesOf = (f: FieldDefinition) => REQUIRED_TYPES.filter((t) => f.on.includes(t.id) && present.has(t.id));

  // ---- fields
  const fieldMatches = matchNames('field', CUSTOM_FIELDS.map((f) => f.name), config.fields.map((f, i) => ({ name: f.name, ref: i })), approvedFor('field', ''), (name, i) => kindOk(CUSTOM_FIELDS.find((d) => d.name === name)!, config.fields[i]!), ignoring('field', ''));
  const presentFields = new Map<string, number>();
  for (const def of CUSTOM_FIELDS) {
    const types = typesOf(def);
    if (types.length === 0) continue;
    const m = fieldMatches.get(def.name)!;
    record('field', '', def.name, m, (i) => config.fields[i]!.name);
    const tally = tallies.fields;
    const all = types.map((t) => t.name);
    const base = { dimension: 'fields' as const, item: def.name, types: all };
    const index = found(m);
    if (index === null) {
      tally.add(0);
      const candidates = m.state === 'ambiguous' || m.state === 'duplicate' ? m.items : m.state === 'missing' ? m.similar : [];
      const names = candidates.map((i) => config.fields[i]!.name);
      if (m.state === 'ambiguous') find({ ...base, kind: 'ambiguous', problem: 'name', found: names, action: `Keep one field for ${def.name}: ${quote(names)} could each stand for it. Remove or rename the others.`, fix: { change: 'field-scheme' } });
      else if (m.state === 'duplicate') find({ ...base, kind: 'wrong', problem: 'name', found: names, action: `Keep one field named exactly ${def.name}: rename or remove the others. The sync refuses a name that two fields share.`, fix: { change: 'field-scheme' } });
      else find({ ...base, kind: 'missing', problem: 'name', found: names, action: `Associate a ${FIELD_KIND_LABEL[def.kind].toLowerCase()} field named exactly ${def.name} with the project${names.length > 0 ? `, in place of ${quote(names)} (or approve the map)` : ''}.`, fix: { change: 'field-scheme' } });
      continue;
    }
    presentFields.set(def.name, index);
    const f = config.fields[index]!;
    let score: 0 | 0.75 | 1 = m.state === 'exact' ? 1 : 0.75;
    if (m.state === 'absorbed') find({ ...base, kind: 'absorbed', problem: 'name', found: [f.name], action: `No Jira change is needed: ${f.name} stands for ${def.name}. Rename it, or keep the map.`, fix: { change: 'none' } });
    const ok = kindOk(def, f);
    if (!ok) {
      score = 0;
      find({ ...base, kind: 'wrong', problem: 'kind', found: [f.name], action: f.name === def.name ? `Associate a ${FIELD_KIND_LABEL[def.kind].toLowerCase()} field named ${def.name}. The one the project has under that name is of another type.` : `Associate a ${FIELD_KIND_LABEL[def.kind].toLowerCase()} field named ${def.name}, in place of ${f.name}, which has another type.`, fix: { change: 'field-scheme' } });
    }
    const limited = types.filter((t) => f.schemeTypes !== null && !f.schemeTypes.includes(present.get(t.id)!.name));
    if (limited.length > 0) {
      score = 0;
      find({ dimension: 'fields', item: def.name, kind: 'missing', problem: 'association', types: limited.map((t) => t.name), found: [], action: `Give ${def.name} to ${list(limited.map((t) => t.name))} in the project's field scheme. It is limited to other issue types.`, fix: { change: 'field-scheme' } });
    }
    const noContext = types.filter((t) => !f.contexts.some((c) => c.issueType === present.get(t.id)!.name));
    if (noContext.length > 0) {
      score = 0;
      find({ dimension: 'fields', item: def.name, kind: 'missing', problem: 'context', types: noContext.map((t) => t.name), found: [], action: `Give ${list(noContext.map((t) => t.name))} to the context of ${def.name} that these projects use, or add the project to one that has them.`, fix: { change: 'field-context', field: index } });
    }
    // Options: only where the kind is right. A field of another kind has none of its own to compare.
    if (ok && def.options && def.options.length > 0) {
      const lacking = new Map<string, string[]>();
      for (const t of types) {
        if (noContext.includes(t)) continue;
        const have = new Set(f.contexts.filter((c) => c.issueType === present.get(t.id)!.name).flatMap((c) => c.options ?? []));
        const missingOptions = def.options.filter((o) => !have.has(o));
        if (missingOptions.length > 0) lacking.set(t.name, missingOptions);
      }
      if (lacking.size > 0) {
        score = 0;
        const options = [...new Set([...lacking.values()].flat())];
        find({ dimension: 'fields', item: def.name, kind: 'missing', problem: 'options', types: [...lacking.keys()], found: [], action: `Add the option ${list(options)} to the context of ${def.name} that these projects use.`, fix: { change: 'field-context', field: index } });
      }
    }
    tally.add(score);
  }

  // ---- workflows
  const workflowTally = tallies.workflows;
  for (const def of REQUIRED_TYPES) {
    const p = present.get(def.id);
    if (!p) continue;
    const template = WORKFLOWS.find((w) => w.issueTypes.includes(def.id))!;
    const site = config.workflows.find((w) => w.issueType === p.name);
    if (!site) throw new Error(`The resolved configuration has no workflow for ${p.name}.`);
    scoreWorkflow(template, def, site, workflowTally, approvedFor('status', def.name), find, record, ignoring('status', def.name));
  }

  // ---- links
  const linkMatches = matchNames('link-type', LINK_TYPES.map((l) => l.name), config.linkTypes.map((l, i) => ({ name: l.name, ref: i })), approvedFor('link-type', ''), undefined, ignoring('link-type', ''));
  for (const def of LINK_TYPES) {
    const m = linkMatches.get(def.name)!;
    record('link-type', '', def.name, m, (i) => config.linkTypes[i]!.name);
    const base = { dimension: 'links' as const, item: def.name, types: [] as string[], fix: { change: 'site' } as Fix };
    const index = found(m);
    if (index === null) {
      tallies.links.add(0);
      const candidates = m.state === 'ambiguous' || m.state === 'duplicate' ? m.items : m.state === 'missing' ? m.similar : [];
      const names = candidates.map((i) => config.linkTypes[i]!.name);
      const kind = m.state === 'ambiguous' ? 'ambiguous' : m.state === 'duplicate' ? 'wrong' : 'missing';
      find({ ...base, kind, found: names, action: kind === 'missing' ? `Add the link type ${def.name}, with the words "${def.outward}" and "${def.inward}"${names.length > 0 ? ` (${quote(names)} may be the same: approve the map)` : ''}.` : `Keep one link type for ${def.name}: ${quote(names)}.` });
      continue;
    }
    const l = config.linkTypes[index]!;
    if (l.inward !== def.inward || l.outward !== def.outward) {
      tallies.links.add(0);
      find({ ...base, kind: 'wrong', found: [`${l.name}: "${l.outward}" and "${l.inward}"`], action: `Change the words of the link type ${l.name} to "${def.outward}" and "${def.inward}", as the template has them.` });
    } else if (m.state === 'exact') tallies.links.add(1);
    else {
      tallies.links.add(0.75);
      find({ ...base, kind: 'absorbed', found: [l.name], action: `No Jira change is needed: ${l.name} stands for ${def.name}. Rename it, or keep the map.`, fix: { change: 'none' } });
    }
  }

  // ---- screens: one item for each present field that people write
  for (const def of CUSTOM_FIELDS) {
    const index = presentFields.get(def.name);
    if (index === undefined || def.writer !== 'people') continue;
    const f = config.fields[index]!;
    const types = typesOf(def);
    const lacking = types.filter((t) => !f.screenTypes.includes(present.get(t.id)!.name));
    if (lacking.length === 0) tallies.screens.add(1);
    else {
      tallies.screens.add(0);
      find({
        dimension: 'screens',
        kind: 'missing',
        item: def.name,
        problem: 'screen',
        types: lacking.map((t) => t.name),
        found: [],
        action: `Put ${def.name} on the create or edit screen of ${list(lacking.map((t) => t.name))}.`,
        fix: { change: 'screen', siteTypes: lacking.map((t) => present.get(t.id)!.name) },
      });
    }
  }

  const dimensions = {} as Record<ConfigDimension, DimensionScore>;
  for (const d of CONFIG_DIMENSIONS) dimensions[d] = notRead.has(d) ? { total: null, items: null } : tallies[d].result();
  const read = (d: ConfigDimension) => !notRead.has(d);
  const live = CONFIG_DIMENSIONS.filter(read);
  return {
    dimensions,
    findings: findings.filter((f) => read(f.dimension)),
    suggestions,
    hasWrong: live.some((d) => tallies[d].zero),
    hasAbsorbed: live.some((d) => tallies[d].partial),
    types: present,
    fields: presentFields,
    extraTypes,
    optionalAbsent,
    maybe,
    ignoredApprovals,
  };
}

/** One issue type's workflow, compared by shape and not by name (section 6). */
function scoreWorkflow(
  template: WorkflowDefinition,
  def: IssueTypeDefinition,
  site: ResolvedConfigWorkflow,
  tally: Tally,
  approvedStatus: (template: string) => string | undefined,
  find: (f: Omit<Finding, 'problem'> & { problem?: string }) => void,
  record: <T>(itemKind: MapItem, issueType: string, template: string, m: NameMatch<T>, nameOf: (x: T) => string) => void,
  onIgnored: (template: string, candidate: string) => void,
) {
  const base = { dimension: 'workflows' as const, types: [def.name], fix: { change: 'workflow-scheme' } as Fix };
  const statusMatches = matchNames('status', template.statuses.map((s) => s.name), site.statuses.map((s, i) => ({ name: s.name, ref: i })), approvedStatus, undefined, onIgnored);
  /** The site's name for each template status that was found. */
  const siteName = new Map<string, string>();
  const matchedSite = new Set<number>();
  const loose = new Set<number>();
  for (const s of template.statuses) {
    const m = statusMatches.get(s.name)!;
    record('status', def.name, s.name, m, (i) => site.statuses[i]!.name);
    const index = found(m);
    if (m.state === 'ambiguous' || m.state === 'duplicate') for (const i of m.items) loose.add(i);
    if (m.state === 'missing') for (const i of m.similar) loose.add(i);
    if (index === null) {
      tally.add(0);
      if (m.state === 'ambiguous') find({ ...base, kind: 'ambiguous', item: s.name, found: m.items.map((i) => site.statuses[i]!.name), action: `Keep one status for ${s.name} in the ${template.name} workflow: ${quote(m.items.map((i) => site.statuses[i]!.name))} could each stand for it.` });
      else if (m.state === 'duplicate') find({ ...base, kind: 'wrong', item: s.name, found: m.items.map((i) => site.statuses[i]!.name), action: `Keep one status named exactly ${s.name} in the ${template.name} workflow.` });
      else {
        const similar = m.state === 'missing' ? m.similar.map((i) => site.statuses[i]!.name) : [];
        find({ ...base, kind: 'missing', item: s.name, found: similar, action: `Add the status ${s.name} to the ${template.name} workflow, with its transitions${similar.length > 0 ? ` (${quote(similar)} may be the same: approve the map)` : ''}.` });
      }
      continue;
    }
    siteName.set(s.name, site.statuses[index]!.name);
    matchedSite.add(index);
    if (site.statuses[index]!.category !== s.category) {
      tally.add(0);
      find({ ...base, kind: 'wrong', item: s.name, found: [site.statuses[index]!.name], action: `Move the status ${site.statuses[index]!.name} to category ${s.category.replace('-', ' ')} in the ${template.name} workflow. It is in ${site.statuses[index]!.category.replace('-', ' ')}.` });
    } else if (m.state === 'exact') tally.add(1);
    else {
      tally.add(0.75);
      find({ ...base, kind: 'absorbed', item: s.name, found: [site.statuses[index]!.name], action: `No Jira change is needed: ${site.statuses[index]!.name} stands for ${s.name}. Rename it, or keep the map.`, fix: { change: 'none' } });
    }
  }

  const directed = new Set(site.transitions.filter((t) => !t.global && t.from !== null).map((t) => `${t.from}\u0000${t.to}`));
  const globalTo = new Set(site.transitions.filter((t) => t.global).map((t) => t.to));
  const expected = new Set<string>();
  for (const t of template.transitions) {
    const from = siteName.get(t.from);
    const to = siteName.get(t.to);
    if (from === undefined || to === undefined) continue; // A transition that touches a missing status is skipped.
    expected.add(`${from}\u0000${to}`);
    if (directed.has(`${from}\u0000${to}`) || (!template.noGlobalTransitions && globalTo.has(to))) tally.add(1);
    else {
      tally.add(0);
      find({ ...base, kind: 'missing', item: `${t.from} > ${t.to}`, found: [], action: `Add a transition from ${t.from} to ${t.to} to the ${template.name} workflow.` });
    }
  }

  const templateNameOf = new Map([...siteName].map(([templateName, name]) => [name, templateName]));
  const label = (name: string | null) => (name === null ? 'any status' : (templateNameOf.get(name) ?? name));
  if (template.noGlobalTransitions) {
    // An extra transition, or one from any status, gets round a gate.
    const seen = new Set<string>();
    const looseNames = new Set([...loose].map((i) => site.statuses[i]!.name));
    for (const t of site.transitions) {
      // A transition at a status that may stand for a template one is explained by that status's gap.
      if (looseNames.has(t.from ?? '') || looseNames.has(t.to ?? '')) continue;
      if (!t.global && expected.has(`${t.from}\u0000${t.to}`)) continue;
      const item = `${label(t.global ? null : t.from)} > ${t.to === null ? 'itself' : label(t.to)}`;
      if (seen.has(item)) continue;
      seen.add(item);
      tally.add(0);
      find({
        ...base,
        kind: 'wrong',
        item,
        found: [item],
        action: t.global
          ? `Remove the transition to ${t.to === null ? 'itself' : label(t.to)} that can be made from any status in the ${template.name} workflow. It gets round a gate.`
          : `Remove the transition from ${label(t.from)} to ${label(t.to)} in the ${template.name} workflow. The template has none, and it gets round a gate.`,
      });
    }
  } else {
    // Where global transitions are allowed, an extra status is tolerated, at a small cost.
    site.statuses.forEach((s, i) => {
      if (matchedSite.has(i) || loose.has(i)) return;
      tally.add(0.75);
      find({ ...base, kind: 'absorbed', item: s.name, problem: 'extra-status', found: [s.name], action: `No Jira change is needed: ${s.name} is a status the template does not have. The workflow allows it.`, fix: { change: 'none' } });
    });
  }
}

type ResolvedConfigWorkflow = ResolvedConfig['workflows'][number];
