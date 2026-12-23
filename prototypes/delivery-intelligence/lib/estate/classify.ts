/**
 * Classes and their reasons (work packet 08, section 6). The first rule that fits wins. Pure.
 *
 * A configuration has the class of its setup (never Incompatible or Not assessed: those belong to a project). A project
 * has its own, which also weighs activity, Epics and what was read. Theme and Initiative are only noted.
 */
import { incompatibleReasons, type ProjectFacts } from './project-rules';
import type { Scored } from './score';
import type { ClassReason, ConfigDimension, EstateClass, EstateReason } from './types';
import { CONFIG_DIMENSIONS } from './types';

export type ConfigClassName = Extract<EstateClass, 'remediable' | 'mappable' | 'conformant'>;

export interface Classed<C extends EstateClass = EstateClass> {
  class: C;
  reasons: ClassReason[];
  /** Said beside the class, never changing it. */
  notes: string[];
}

/** Notes: `optional-types-absent`, `extra-type: <name>` and `may-be-the-same: <name>`. */
export function classifyConfiguration(scored: Scored): Classed<ConfigClassName> {
  const notes: string[] = [];
  if (scored.optionalAbsent) notes.push('optional-types-absent');
  for (const name of scored.extraTypes) notes.push(`extra-type: ${name}`);
  for (const m of scored.maybe) for (const name of m.candidates) notes.push(`may-be-the-same: ${name}`);
  if (scored.hasWrong) return { class: 'remediable', reasons: ['required-item-missing-or-wrong'], notes };
  if (scored.hasAbsorbed) return { class: 'mappable', reasons: ['differences-absorbed'], notes };
  return { class: 'conformant', reasons: ['all-match'], notes };
}

/**
 * A dimension that could not be read can hide others that depend on it: the types decide every other item, and the
 * screens are asked only about fields that are present.
 */
export function withDependents(dimensions: readonly ConfigDimension[]): ConfigDimension[] {
  const out = new Set(dimensions);
  if (out.has('issue-types') || out.has('hierarchy')) for (const d of ['issue-types', 'hierarchy', 'workflows', 'fields', 'screens'] as const) out.add(d);
  if (out.has('fields')) out.add('screens');
  return CONFIG_DIMENSIONS.filter((d) => out.has(d));
}

export interface ProjectInput {
  facts: ProjectFacts & { extraTypeCount: number | null };
  /** The date of the scan, as the clock gave it. */
  scanAt: string;
  /** Null when the project has no configuration. */
  config: Classed<ConfigClassName> | null;
  /** The dimensions a part of the project's configuration could not be read for. */
  notRead: readonly ConfigDimension[];
  /** What the count of issues said: `mismatch` when it was 0 against the insight's number. */
  count: 'ok' | 'mismatch' | 'not-read';
}

export function classifyProject(p: ProjectInput): Classed {
  const stale = incompatibleReasons(p.facts, p.scanAt);
  if (stale.length > 0) return { class: 'incompatible', reasons: stale, notes: [] };

  const reasons: ClassReason[] = withDependents(p.notRead).map((d) => `not-read:${d}` as const);
  const countsTried = !p.notRead.includes('issue-types');
  if (p.facts.issueCount === null) reasons.push('issue-count-not-read');
  else if (p.count === 'mismatch') reasons.push('count-mismatch');
  else if (countsTried && (p.facts.epicLevelCount === null || p.facts.extraTypeCount === null)) reasons.push('epic-count-not-read');
  if (reasons.length > 0) return { class: 'not-assessed', reasons, notes: [] };

  // Not read, nothing assessed and no configuration: the loader would have said so. Nothing fits, so nothing is claimed.
  if (!p.config) return { class: 'not-assessed', reasons: CONFIG_DIMENSIONS.map((d) => `not-read:${d}` as const), notes: [] };

  const notes = p.config.notes.filter((n) => n === 'optional-types-absent');
  const extra = (p.facts.extraTypeCount ?? 0) > 0;
  if (p.config.class === 'conformant') return extra ? { class: 'mappable', reasons: ['extra-type-issues'], notes } : { class: 'conformant', reasons: ['all-match'], notes };
  return { class: p.config.class, reasons: extra ? [...p.config.reasons, 'extra-type-issues'] : p.config.reasons, notes };
}

const REASON_TEXT: Record<ClassReason, string> = {
  'team-managed': 'The project is team-managed, so it has no configuration to compare.',
  archived: 'The project is archived.',
  'no-issues': 'The project has no issues.',
  stale: 'No issue changed in more than 365 days.',
  'no-epic-level-issues': 'The project has issues, but none of a type at hierarchy level 1.',
  'not-read:issue-types': 'The issue types could not be read.',
  'not-read:hierarchy': 'The hierarchy could not be read.',
  'not-read:fields': 'The fields could not be read.',
  'not-read:workflows': 'The workflows could not be read.',
  'not-read:links': 'The link types could not be read.',
  'not-read:screens': 'The screens could not be read.',
  'issue-count-not-read': 'The number of issues could not be read.',
  'epic-count-not-read': 'The number of Epic-level issues could not be read.',
  'count-mismatch': 'Jira reports issues but the count says 0. Check the account\'s Browse Projects permission.',
  'required-item-missing-or-wrong': 'At least one required item is missing or wrong, and no map absorbs it.',
  'differences-absorbed': 'Every difference is absorbed, and no Jira change is needed.',
  'extra-type-issues': 'The project has issues of a type the template does not have. The sync leaves them out.',
  'all-match': 'Every required item matches.',
};

/** What is stored in a `reasons` column: the class reasons, then the notes as `note:<note>`. */
export function reasonRows(c: Classed, why: ReadonlyMap<string, string> = new Map()): EstateReason[] {
  return [
    ...c.reasons.map((code) => ({ code, text: why.get(code) ?? REASON_TEXT[code] })),
    ...c.notes.map((note) => ({ code: `note:${note}`, text: noteText(note) })),
  ];
}

function noteText(note: string): string {
  if (note === 'optional-types-absent') return 'Theme and Initiative are not in this configuration. They are optional, so the class is unchanged.';
  if (note.startsWith('extra-type: ')) return `${note.slice('extra-type: '.length)} is an issue type the template does not have. It is not scored.`;
  if (note.startsWith('may-be-the-same: ')) return `${note.slice('may-be-the-same: '.length)} may be the same as a template item. It counts only once a person approves the map.`;
  return note;
}
