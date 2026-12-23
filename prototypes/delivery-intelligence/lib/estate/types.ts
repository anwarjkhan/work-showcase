/**
 * The words the estate scan shares between its tables, crawler, scoring and screen
 * (work packet 08). The database checks are built from these arrays, so the two cannot drift.
 */

export const SCAN_KINDS = ['full', 'delta', 'project'] as const;
export type ScanKind = (typeof SCAN_KINDS)[number];

export const SCAN_STATUSES = ['running', 'complete', 'partial', 'failed'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/** `not-read`: Jira refused or left it out. The scan goes on without it. */
export const UNIT_STATES = ['pending', 'done', 'not-read'] as const;
export type UnitState = (typeof UNIT_STATES)[number];

export const PROJECT_STYLES = ['company', 'team'] as const;
export type ProjectStyle = (typeof PROJECT_STYLES)[number];

/** Configuration that projects share. Each is fetched once in a scan. `site` holds what belongs to the whole site. */
export const SCHEME_KINDS = [
  'issue-type-scheme',
  'workflow-scheme',
  'workflow',
  'field-scheme',
  'field',
  'issue-type-screen-scheme',
  'screen-scheme',
  'screen',
  'site',
] as const;
export type SchemeKind = (typeof SCHEME_KINDS)[number];

/** What an admin can change to close a gap. A field's contexts belong to no scheme. */
export const CHANGE_KINDS = [...SCHEME_KINDS, 'field-context'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

/** In rule order: the first that fits wins. */
export const ESTATE_CLASSES = ['incompatible', 'not-assessed', 'remediable', 'mappable', 'conformant'] as const;
export type EstateClass = (typeof ESTATE_CLASSES)[number];

/** Scored for a configuration. */
export const CONFIG_DIMENSIONS = ['issue-types', 'hierarchy', 'fields', 'workflows', 'links', 'screens'] as const;
export type ConfigDimension = (typeof CONFIG_DIMENSIONS)[number];
/** Usage belongs to a project, and never changes its class. */
export const DIMENSIONS = [...CONFIG_DIMENSIONS, 'usage'] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** `absorbed`: a map covers it. `ambiguous`: several could stand for it, so none does. */
export const GAP_KINDS = ['missing', 'wrong', 'absorbed', 'ambiguous', 'low-usage'] as const;
export type GapKind = (typeof GAP_KINDS)[number];

export const MAP_ITEMS = ['issue-type', 'field', 'status', 'link-type'] as const;
export type MapItem = (typeof MAP_ITEMS)[number];

/** `similar` is never absorbed until a person approves it. */
export const MAP_MATCHES = ['same-words', 'alias', 'similar'] as const;
export type MapMatch = (typeof MAP_MATCHES)[number];

/** Why a project has its class (packet 08, section 6). */
export const CLASS_REASONS = [
  'team-managed',
  'archived',
  'no-issues',
  'stale',
  'no-epic-level-issues',
  'not-read:issue-types',
  'not-read:hierarchy',
  'not-read:fields',
  'not-read:workflows',
  'not-read:links',
  'not-read:screens',
  'issue-count-not-read',
  'epic-count-not-read',
  'count-mismatch',
  'required-item-missing-or-wrong',
  'differences-absorbed',
  'extra-type-issues',
  'all-match',
] as const;
export type ClassReason = (typeof CLASS_REASONS)[number];

/** Why a project or configuration has its class, or why something was not read. `code` is stable; `text` is for people. */
export interface EstateReason {
  code: string;
  text: string;
}
