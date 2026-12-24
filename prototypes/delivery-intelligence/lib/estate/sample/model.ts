/**
 * The sample estate's own model (work packet 08, section 9; task 08.3).
 *
 * This is test data. Nothing in the static app imports it, and nothing here reads or scores
 * anything: the expected results are written by hand in `expected.ts`. Every name is invented.
 *
 * An `Estate` says what the invented Jira site holds. `build.ts` turns it into raw replies in
 * the shapes Atlassian publishes, and `fake-fetch.ts` answers requests from them.
 */
import type { StatusCategory } from '@/lib/types';

/** The scan date every expected result is worked out against. */
export const SCAN_AT = '2026-12-20T09:00:00.000Z';

/** A reserved name that can never be a real site. */
export const SAMPLE_ORIGIN = 'https://sample-estate.invalid';

/** The sample site's cloud id. The fake also answers at the address the real clients call: the gateway and this id. */
export const SAMPLE_CLOUD_ID = '00000000-0000-4000-8000-00000000e57a';

export const CONFIG_IDS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P'] as const;
export type ConfigId = (typeof CONFIG_IDS)[number];

/** A silo is a project category. */
export const SILOS = [
  { id: 'harbour', name: 'Harbour silo', description: 'Invented silo one.' },
  { id: 'meadow', name: 'Meadow silo', description: 'Invented silo two.' },
  { id: 'granite', name: 'Granite silo', description: 'Invented silo three.' },
  { id: 'lantern', name: 'Lantern silo', description: 'Invented silo four.' },
] as const;
export type SiloId = (typeof SILOS)[number]['id'];

export interface TypeModel {
  /** The template's id, or `x-...` for a type outside the template. */
  id: string;
  name: string;
  level: number;
  subtask: boolean;
}

export interface StatusModel {
  name: string;
  category: StatusCategory;
}

export interface TransitionModel {
  name: string;
  /** Ignored when `global`. */
  from: string[];
  to: string;
  /** A transition from any status. */
  global?: boolean;
}

export interface WorkflowModel {
  /** The template workflow it stands for: `pdlc`, `delivery` and so on. */
  base: string;
  statuses: StatusModel[];
  transitions: TransitionModel[];
}

/** `any` means the context covers every issue type. */
export interface ContextModel {
  types: string[] | 'any';
  options: string[];
  /** Applies to every project, not only the listed ones. */
  global?: boolean;
  /** Used to tell contexts of one field apart. */
  label: string;
}

export interface ConfigField {
  /** Key of a `SiteField`. */
  field: string;
  contexts: ContextModel[];
  /** The only issue types the field scheme gives the field to. Every type when absent. */
  onlyTypes?: string[];
}

export interface ScreenFields {
  create: string[];
  edit: string[];
  view: string[];
}

/** What one project really has: the shared part of a configuration. */
export interface ConfigModel {
  id: ConfigId;
  title: string;
  types: TypeModel[];
  workflows: Record<string, WorkflowModel>;
  /** Issue type id to the base id of its workflow. */
  workflowOf: Record<string, string>;
  /** The fields associated with the project. A field not listed here is missing, whatever its context. */
  fields: ConfigField[];
  /** Issue type id to the site fields on its screens. A type not listed uses the default entry. */
  screens: Record<string, ScreenFields>;
}

export interface SiteField {
  key: string;
  name: string;
  /** The template field key it could stand for, or null for an unrelated field. */
  stands: string | null;
  schemaCustom: string;
  schemaType: string;
  schemaItems?: string;
}

export interface LinkTypeModel {
  name: string;
  inward: string;
  outward: string;
}

/** Counts for the usage reads. Missing types have no issues. */
export interface UsageModel {
  /** Issues by issue type name. */
  issues: Record<string, number>;
  /** Issues with the field filled, by template field key, then issue type name. Anything not listed is filled on every issue it applies to. */
  filled?: Record<string, Record<string, number>>;
  /** The count endpoint answers 0 for everything: the account cannot browse the project. */
  hidden?: boolean;
}

export type SampleSchemeKind = 'its' | 'ws' | 'fs' | 'itss';

export interface SamplePerson {
  accountId: string;
  displayName: string;
  emailAddress: string | null;
  /** A string that appears in the avatar address, so it can be found too. */
  avatarToken: string;
}

export interface SampleProject {
  key: string;
  name: string;
  silo: SiloId;
  /** The configuration the replies are built from. `null` for a team-managed project, which has none. */
  config: ConfigId | null;
  team?: boolean;
  archived?: boolean;
  /** The reply carries no insight: the experimental expand is missing. */
  noInsight?: boolean;
  /** UTC time of the last issue update. `null` when there are no issues. */
  lastUpdated: string | null;
  usage: UsageModel;
  /** The scheme variant, for each kind. `1` is the plain one, `default` the site's default scheme. Any other value is its own copy with other ids, names and order. */
  variants?: Partial<Record<SampleSchemeKind, string>>;
  /** What cannot be read, because the account is refused. `workflow-scheme`: a 403 on its workflow scheme. `counts`: a 403 on every count of its issues. */
  unreadable?: Array<'workflow-scheme' | 'counts'>;
  /** Template field keys taken out of the project's field association. */
  withoutFields?: string[];
  lead: string;
  /** Who archived it, for an archived project. */
  archivedBy?: string;
}

export interface BoardModel {
  name: string;
  type: 'scrum' | 'kanban';
  /** A project key, or a person for a board that belongs to a user. */
  owner: { project: string } | { person: string };
}

/** A request the fake answers with an error. `path` is the exact path. */
export interface FaultRule {
  method?: 'GET' | 'POST';
  path: string;
  /** Every listed query parameter must have the value among those sent. */
  query?: Record<string, string>;
  /** The request body must contain this text. */
  bodyIncludes?: string;
  status: 401 | 403 | 404 | 429 | 500 | 503;
  /** For 429: seconds the reply asks to wait. */
  retryAfter?: number;
  /** How many times it fires. Unlimited when absent. */
  times?: number;
}

export interface Experimental {
  /** The `status` filter of the project search. When false the search returns live projects only, and carries no `archived` flag. */
  projectStatus: boolean;
  /** `expand=insight`. When false no project carries insight. */
  insight: boolean;
}

export interface Estate {
  configs: Record<ConfigId, ConfigModel>;
  fields: SiteField[];
  linkTypes: LinkTypeModel[];
  projects: SampleProject[];
  people: Record<string, SamplePerson>;
  boards: BoardModel[];
  /** Faults that are always on, such as a scheme the account cannot read. */
  standingFaults: FaultRule[];
  experimental: Experimental;
}

export interface BuildOptions {
  /** Every list in the other order. */
  reverse?: boolean;
  /** Any text. Another text gives every record another id, in another order. */
  idSalt?: string;
}

export const SAMPLE_SCHEME_KINDS: readonly SampleSchemeKind[] = ['its', 'ws', 'fs', 'itss'];
