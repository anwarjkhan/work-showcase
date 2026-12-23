/**
 * What a scan stores of each reply in `estate.scheme.raw`, by scheme kind: the parts the comparison uses
 * and nothing else. Every value is picked by name, so a name, email or description Jira sends beside it
 * is never written.
 */
import type { SchemeKind } from './types';

export interface RawIssueType {
  id: string;
  name: string;
  level: number;
}
export interface RawField {
  id: string;
  name: string;
  /** The field type, such as `com.atlassian.jira.plugin.system.customfieldtypes:textfield`. Null when Jira names none. */
  custom: string | null;
  /** The number in `cf[...]`. */
  customId: number;
}
export interface RawContext {
  id: string;
  /** Counts only for a project that no other context of the field lists. See `contextsFor`. */
  global: boolean;
  issueTypeIds: string[] | 'any';
  projectIds: string[];
  /** Null when the field's type has no options. */
  options: string[] | null;
}
export interface RawStatus {
  name: string;
  /** `TODO`, `IN_PROGRESS` or `DONE`. */
  category: string;
}
export interface RawTransition {
  name: string;
  type: 'INITIAL' | 'GLOBAL' | 'DIRECTED';
  from: string[];
  /** Null for a transition that loops: back to the status it came from, or for a global one from any status back to itself. */
  to: string | null;
}

/** The rows of kind `site`, by external id. */
export interface RawSite {
  /** Types of the whole site. Those that belong to one team-managed project are left out. */
  'issue-types': RawIssueType[];
  'link-types': Array<{ name: string; inward: string; outward: string }>;
  /** Every custom field whose name could stand for a template field. */
  fields: RawField[];
}

export interface RawScheme {
  'issue-type-scheme': { issueTypeIds: string[] };
  /** Workflow names. An issue type with no entry in `workflowOf` uses the default. */
  'workflow-scheme': { defaultWorkflow: string; workflowOf: Record<string, string> };
  workflow: { statuses: RawStatus[]; transitions: RawTransition[] };
  /** `onlyTypes` holds issue type ids, and is empty when every issue type has the field. */
  'field-scheme': { fields: Array<{ id: string; onlyTypes: string[] }> };
  field: RawField & { contexts: RawContext[] };
  /** By issue type id. An issue type with no entry uses `default`. */
  'issue-type-screen-scheme': { screenSchemeOf: Record<string, string> };
  /** A missing create or edit screen uses the default. */
  'screen-scheme': { default: string | null; create: string | null; edit: string | null };
  screen: { fieldIds: string[] };
}
export type RawKind = Exclude<SchemeKind, 'site'>;

/** The kind of the scan units for site issue types in an odd shape. A scheme that names one cannot be read either. */
export const UNREAD_ISSUE_TYPE = 'issue-type';

/** The external id of the Default Workflow Scheme, which Jira gives no id. */
export const DEFAULT_WORKFLOW_SCHEME = 'default';

/** The contexts of a field that count for a project: those that list it, or else the global one. */
export function contextsFor(contexts: RawContext[], projectId: string): RawContext[] {
  const own = contexts.filter((c) => !c.global && c.projectIds.includes(projectId));
  return own.length > 0 ? own : contexts.filter((c) => c.global);
}
