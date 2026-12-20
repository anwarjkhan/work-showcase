/**
 * Turns an `Estate` into the raw Jira-shaped records the fake answers from. Reply shapes follow
 * Atlassian's published API descriptions (see `SOURCES`). The builder is a pure function: the
 * same estate and options always give the same output, byte for byte.
 */
import type { StatusCategory } from '@/lib/types';
import { baseConfig } from './configs';
import { avatarUrl, personalBoardLocation } from './people';
import {
  SAMPLE_ORIGIN,
  type BuildOptions,
  type ConfigId,
  type ConfigModel,
  type Estate,
  type FaultRule,
  type SampleProject,
  type SampleSchemeKind,
  type SiteField,
  type UsageModel,
} from './model';
import { SILOS } from './model';

/** The public pages the reply shapes were taken from. Read on 20 December 2026. No Jira site was called. */
export const SOURCES: readonly string[] = [
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-projects/#api-rest-api-3-project-search-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-types/#api-rest-api-3-issuetype-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-type-schemes/#api-rest-api-3-issuetypescheme-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-type-schemes/#api-rest-api-3-issuetypescheme-mapping-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-type-schemes/#api-rest-api-3-issuetypescheme-project-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflow-scheme-project-associations/#api-rest-api-3-workflowscheme-project-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflow-schemes/#api-rest-api-3-workflowscheme-id-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-workflows/#api-rest-api-3-workflows-search-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-fields/#api-rest-api-3-field-search-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-custom-field-contexts/#api-rest-api-3-field-fieldid-context-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-custom-field-contexts/#api-rest-api-3-field-fieldid-context-issuetypemapping-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-custom-field-contexts/#api-rest-api-3-field-fieldid-context-projectmapping-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-custom-field-options/#api-rest-api-3-field-fieldid-context-contextid-option-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-field-schemes/#api-rest-api-3-config-fieldschemes-projects-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-field-schemes/#api-rest-api-3-config-fieldschemes-id-fields-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-type-screen-schemes/#api-rest-api-3-issuetypescreenscheme-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-type-screen-schemes/#api-rest-api-3-issuetypescreenscheme-mapping-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-type-screen-schemes/#api-rest-api-3-issuetypescreenscheme-project-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-screen-schemes/#api-rest-api-3-screenscheme-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-screen-tabs/#api-rest-api-3-screens-screenid-tabs-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-screen-tab-fields/#api-rest-api-3-screens-screenid-tabs-tabid-fields-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-link-types/#api-rest-api-3-issuelinktype-get',
  'https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/#api-rest-api-3-search-approximate-count-post',
  'https://developer.atlassian.com/cloud/jira/software/rest/api-group-board/#api-rest-agile-1-0-board-get',
];

export type Json = Record<string, unknown>;

export const SYSTEM_FIELDS = [
  { id: 'summary', name: 'Summary' },
  { id: 'description', name: 'Description' },
  { id: 'assignee', name: 'Assignee' },
] as const;

export interface ProjectRow {
  id: string;
  project: SampleProject;
  config: ConfigModel | null;
  /** Scheme keys by kind. Absent for a team-managed project. */
  schemes: Partial<Record<SampleSchemeKind, string>>;
}

export interface ContextRow {
  id: string;
  fieldId: string;
  name: string;
  description: string;
  isGlobalContext: boolean;
  isAnyIssueType: boolean;
  issueTypeIds: string[];
  projectIds: string[];
  options: Array<{ id: string; value: string }>;
}

export interface ItsRow {
  raw: Json;
  issueTypeIds: string[];
  projectIds: string[];
}

export interface WsRow {
  /** `null` for the Default Workflow Scheme, which has no id. */
  id: string | null;
  /** What `GET /workflowscheme/{id}` returns. */
  full: Json;
  /** What the project association carries: the same mappings, without who changed the scheme last. */
  inline: Json;
  projectIds: string[];
}

export interface FsRow {
  id: string;
  /** `onlyTypes`: Jira ids of the only issue types that have the field. Empty for every type. */
  fields: Array<{ id: string; onlyTypes: string[] }>;
  projectIds: string[];
}

export interface ScreenRow {
  id: string;
  name: string;
  tabs: Array<{ id: string; name: string; fields: Array<{ id: string; name: string }> }>;
}

export interface ItssRow {
  raw: Json;
  mappings: Json[];
  projectIds: string[];
}

export interface Site {
  estate: Estate;
  options: BuildOptions;
  origin: string;
  projects: ProjectRow[];
  issueTypes: Json[];
  issueTypeSchemes: ItsRow[];
  workflowSchemes: WsRow[];
  workflows: Json[];
  statuses: Json[];
  fields: Json[];
  contexts: ContextRow[];
  fieldSchemes: FsRow[];
  issueTypeScreenSchemes: ItssRow[];
  screenSchemes: Json[];
  screens: ScreenRow[];
  linkTypes: Json[];
  boards: Json[];
  standingFaults: FaultRule[];
  /** Issue type name to template id, per project key, for the count answers. */
  usage: Map<string, { model: UsageModel; typeNames: Map<string, string> }>;
  siteFieldByCustomId: Map<number, SiteField>;
  fieldIdByKey: Map<string, string>;
  /** Where to find things by name in tests: scheme keys, contexts, screens. See `locators` in build.ts. */
  locators: Map<string, string>;
  projectIdOf: Map<string, string>;
  categoryIds: Map<string, string>;
}

const hex = (n: number, width: number) => n.toString(16).padStart(width, '0');
export const uuid = (n: number) => `00000000-0000-4000-8000-${hex(n, 12)}`;

const CREATED = '2024-03-04T09:00:00.000+0000';

/** Jira writes times as `2026-12-14T10:00:00.000+0000`. */
export function jiraTime(iso: string): string {
  return iso.replace('Z', '+0000');
}

const ID_KINDS = ['project', 'category', 'type', 'field', 'context', 'option', 'its', 'ws', 'fs', 'itss', 'ss', 'screen', 'tab', 'status', 'workflow', 'workflow-version', 'link', 'board'] as const;
type IdKind = (typeof ID_KINDS)[number];
const ID_RANGE = 10_000_000;

/** FNV-1a, 32 bits. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h;
}

/**
 * An id is made from what the record is, never from its place in a list. So when one project or
 * workflow goes, every other record keeps its id, as on a real site.
 */
class Ids {
  private readonly owners = new Map<number, string>();
  private readonly salt: string;
  constructor(salt: string) {
    this.salt = salt;
  }
  of(kind: IdKind, what: string): number {
    const id = (ID_KINDS.indexOf(kind) + 1) * ID_RANGE + (hash(`${this.salt}|${kind}|${what}`) % ID_RANGE);
    const owner = this.owners.get(id);
    if (owner !== undefined && owner !== what) throw new Error(`Two ${kind} records share the id ${id}: ${owner} and ${what}`);
    this.owners.set(id, what);
    return id;
  }
}

const isPlain = (variant: string) => variant === '1' || variant === 'default';

function stableJson(v: unknown): string {
  return JSON.stringify(v);
}

export function schemeKey(kind: SampleSchemeKind, config: ConfigId, variant: string): string {
  return variant === 'default' ? `${kind}:default` : `${kind}:${config}:${variant}`;
}

export function buildSite(estate: Estate, options: BuildOptions = {}): Site {
  const ids = new Ids(options.idSalt ?? '');
  const origin = SAMPLE_ORIGIN;
  const api = `${origin}/rest/api/3`;
  const flipAll = options.reverse === true;
  /** A list in the order this scheme variant shows it. */
  const ord = <T>(list: readonly T[], variant = '1'): T[] => {
    const flip = flipAll !== !isPlain(variant);
    return flip ? [...list].reverse() : [...list];
  };

  // ----- issue types, site wide
  const typeNumber = new Map<string, string>(); // template id -> Jira id
  const typeDef = new Map<string, { name: string; level: number; subtask: boolean }>();
  for (const cfg of Object.values(estate.configs)) {
    for (const t of cfg.types) {
      if (!typeNumber.has(t.id)) {
        typeNumber.set(t.id, String(ids.of('type', t.id)));
        typeDef.set(t.id, { name: t.name, level: t.level, subtask: t.subtask });
      }
    }
  }
  const issueTypeRaw = (templateId: string): Json => {
    const d = typeDef.get(templateId)!;
    const id = typeNumber.get(templateId)!;
    return {
      self: `${api}/issuetype/${id}`,
      id,
      description: `${d.name} (invented).`,
      iconUrl: `${origin}/images/icons/issuetypes/${id}.png`,
      name: d.name,
      subtask: d.subtask,
      avatarId: Number(id),
      hierarchyLevel: d.level,
    };
  };
  // A team-managed project has types of its own, with the same names. Matching by name alone would find these.
  const scopedTypes = estate.projects
    .filter((p) => p.team)
    .flatMap((p) =>
      [
        { name: 'Epic', level: 1 },
        { name: 'Story', level: 0 },
      ].map((t): Json => {
        const id = String(ids.of('type', `${p.key}:${t.name}`));
        return {
          self: `${api}/issuetype/${id}`,
          id,
          description: `${t.name} of one project (invented).`,
          iconUrl: `${origin}/images/icons/issuetypes/${id}.png`,
          name: t.name,
          subtask: false,
          avatarId: Number(id),
          entityId: uuid(Number(id)),
          hierarchyLevel: t.level,
          scope: { type: 'PROJECT', project: { id: String(ids.of('project', p.key)) } },
        };
      }),
    );
  const issueTypes = ord([...scopedTypes, ...[...typeNumber.keys()].map(issueTypeRaw)]);

  // ----- fields, site wide
  const fieldIdByKey = new Map<string, string>();
  const siteFieldByCustomId = new Map<number, SiteField>();
  const fieldRaw: Json[] = [];
  for (const f of estate.fields) {
    const n = ids.of('field', f.key);
    fieldIdByKey.set(f.key, `customfield_${n}`);
    siteFieldByCustomId.set(n, f);
  }

  // ----- project rows
  const categoryIds = new Map(SILOS.map((s) => [s.id, String(ids.of('category', s.id))]));
  const projects: ProjectRow[] = estate.projects.map((p) => {
    const config = p.config ? estate.configs[p.config] : null;
    const schemes: ProjectRow['schemes'] = {};
    if (config && !p.team) {
      for (const kind of ['its', 'ws', 'fs', 'itss'] as const) schemes[kind] = schemeKey(kind, config.id, p.variants?.[kind] ?? '1');
    }
    return { id: String(ids.of('project', p.key)), project: p, config: p.team ? null : config, schemes };
  });
  const projectIdOf = new Map(projects.map((r) => [r.project.key, r.id]));

  // ----- scheme specs: one entry per distinct scheme key
  interface Spec {
    kind: SampleSchemeKind;
    key: string;
    config: ConfigModel;
    variant: string;
    withoutFields: string[];
    projectIds: string[];
  }
  const specs = new Map<string, Spec>();
  for (const row of projects) {
    if (!row.config) continue;
    for (const kind of ['its', 'ws', 'fs', 'itss'] as const) {
      const key = row.schemes[kind]!;
      const variant = row.project.variants?.[kind] ?? '1';
      const withoutFields = kind === 'fs' ? [...(row.project.withoutFields ?? [])].sort() : [];
      const known = specs.get(key);
      if (known) {
        if (stableJson(known.withoutFields) !== stableJson(withoutFields)) throw new Error(`Scheme ${key} is shared by projects that disagree about its fields`);
        if (variant === 'default' && known.config.id !== row.config.id) throw new Error(`The default ${kind} scheme is used by two configurations`);
        known.projectIds.push(row.id);
      } else {
        specs.set(key, { kind, key, config: row.config, variant, withoutFields, projectIds: [row.id] });
      }
    }
  }
  const specsOf = (kind: SampleSchemeKind) => [...specs.values()].filter((s) => s.kind === kind);
  const suffix = (variant: string) => (isPlain(variant) ? '' : ` (copy ${variant})`);

  // ----- statuses and workflows
  const statusIds = new Map<string, string>();
  const statusRaw: Json[] = [];
  const statusRef = (name: string, category: StatusCategory): string => {
    const k = `${name}|${category}`;
    let id = statusIds.get(k);
    if (!id) {
      id = String(ids.of('status', k));
      statusIds.set(k, id);
      statusRaw.push({
        id,
        name,
        description: '',
        statusCategory: category === 'to-do' ? 'TODO' : category === 'in-progress' ? 'IN_PROGRESS' : 'DONE',
        statusReference: uuid(Number(id)),
        scope: { type: 'GLOBAL' },
      });
    }
    return uuid(Number(id));
  };
  const baseWorkflows = baseConfig().workflows;
  const workflowNames: Record<string, string> = {
    pdlc: 'PDLC',
    outcome: 'Outcome',
    criterion: 'Criterion',
    delivery: 'Delivery',
    task: 'Task',
    defect: 'Defect',
    risk: 'Risk',
    dependency: 'Dependency',
    milestone: 'Milestone',
    evidence: 'Evidence',
    review: 'Review',
    'work-product': 'Work Product',
  };
  const workflowByName = new Map<string, Json>();
  const workflowNameFor = (cfg: ConfigModel, base: string, variant: string): string => {
    const changed = stableJson(cfg.workflows[base]) !== stableJson(baseWorkflows[base]);
    return `${workflowNames[base] ?? base}${changed ? ` (config ${cfg.id})` : ''}${suffix(variant)}`;
  };
  const ensureWorkflow = (cfg: ConfigModel, base: string, variant: string): string => {
    const name = workflowNameFor(cfg, base, variant);
    const model = cfg.workflows[base]!;
    const existing = workflowByName.get(name);
    const content = stableJson(model);
    if (existing) {
      if ((existing as { _content?: string })._content !== content) throw new Error(`Workflow ${name} is built from two different definitions`);
      return name;
    }
    const n = ids.of('workflow', name);
    const refs = new Map(model.statuses.map((s) => [s.name, statusRef(s.name, s.category)]));
    const ref = (name2: string) => refs.get(name2)!;
    const transitions: Json[] = [
      {
        id: '1',
        name: 'Create',
        description: '',
        type: 'INITIAL',
        toStatusReference: ref(model.statuses[0]!.name),
        links: [],
        properties: {},
      },
    ];
    model.transitions.forEach((t, i) => {
      transitions.push({
        id: String(i + 11),
        name: t.name,
        description: '',
        type: t.global ? 'GLOBAL' : 'DIRECTED',
        toStatusReference: ref(t.to),
        links: t.global ? [] : t.from.map((f) => ({ fromStatusReference: ref(f), fromPort: 3, toPort: 7 })),
        properties: {},
      });
    });
    const raw: Json = {
      id: uuid(n),
      name,
      description: `${workflowNames[base] ?? base} workflow (invented).`,
      version: { id: uuid(ids.of('workflow-version', `${name}|${content}`)), versionNumber: 1 },
      scope: { type: 'GLOBAL' },
      created: CREATED,
      updated: CREATED,
      isEditable: true,
      statuses: ord(model.statuses, variant).map((s) => ({ statusReference: ref(s.name), properties: {} })),
      transitions: ord(transitions, variant),
    };
    Object.defineProperty(raw, '_content', { value: content, enumerable: false });
    workflowByName.set(name, raw);
    return name;
  };

  const locators = new Map<string, string>();
  // ----- issue type schemes
  const issueTypeSchemes: ItsRow[] = [];
  for (const s of specsOf('its')) {
    const isDefault = s.variant === 'default';
    const id = String(ids.of('its', s.key));
    locators.set(s.key, id);
    const typeIds = ord(s.config.types, s.variant).map((t) => typeNumber.get(t.id)!);
    issueTypeSchemes.push({
      raw: {
        id,
        name: isDefault ? 'Default Issue Type Scheme' : `Issue types ${s.config.id}${suffix(s.variant)}`,
        description: isDefault ? 'Default issue type scheme is the list of global issue types.' : 'Invented scheme.',
        defaultIssueTypeId: typeNumber.get('story')!,
        ...(isDefault ? { isDefault: true } : {}),
      },
      issueTypeIds: typeIds,
      projectIds: s.projectIds,
    });
  }

  // ----- workflow schemes
  const workflowSchemes: WsRow[] = [];
  const people = estate.people;
  const personIds = Object.keys(people).sort();
  for (const s of specsOf('ws')) {
    const isDefault = s.variant === 'default';
    const defaultName = ensureWorkflow(s.config, 'task', s.variant);
    const mappings: Record<string, string> = {};
    for (const t of s.config.types) {
      const base = s.config.workflowOf[t.id];
      if (base && base !== 'task') mappings[typeNumber.get(t.id)!] = ensureWorkflow(s.config, base, s.variant);
    }
    const id = isDefault ? null : String(ids.of('ws', s.key));
    if (id) locators.set(s.key, id);
    const modifier = people[personIds[hash(s.key) % personIds.length]!]!;
    const name = isDefault ? 'Default Workflow Scheme' : `Workflows ${s.config.id}${suffix(s.variant)}`;
    const common = {
      name,
      description: isDefault ? 'The default workflow scheme.' : 'Invented scheme.',
      draft: false,
    };
    const issueTypes: Record<string, Json> = {};
    for (const k of Object.keys(mappings)) issueTypes[k] = issueTypeRaw([...typeNumber.entries()].find(([, v]) => v === k)![0]);
    const full: Json = {
      ...(id ? { id: Number(id), self: `${api}/workflowscheme/${id}` } : { self: `${api}/workflowscheme/default` }),
      ...common,
      defaultWorkflow: defaultName,
      issueTypeMappings: mappings,
      issueTypes,
      lastModified: 'Tue Mar 05 09:00:00 UTC 2024',
      lastModifiedUser: userObject(modifier, api, origin),
      originalDefaultWorkflow: defaultName,
      originalIssueTypeMappings: mappings,
      updateDraftIfNeeded: false,
    };
    const inline: Json = isDefault ? full : { id: Number(id), self: `${api}/workflowscheme/${id}`, ...common, defaultWorkflow: defaultName, issueTypeMappings: mappings };
    workflowSchemes.push({ id, full, inline, projectIds: s.projectIds });
  }

  // ----- contexts, shared between configurations when identical
  const contexts: ContextRow[] = [];
  const contextBySig = new Map<string, ContextRow>();
  const projectsOfConfig = new Map<ConfigId, string[]>();
  for (const row of projects) {
    if (row.config) projectsOfConfig.set(row.config.id, [...(projectsOfConfig.get(row.config.id) ?? []), row.id]);
  }
  const fieldOrder = new Map(estate.fields.map((f, i) => [f.key, i]));
  const wanted: Array<{ fieldKey: string; sig: string; label: string; types: string[] | 'any'; options: string[]; global: boolean; configId: ConfigId }> = [];
  for (const cfg of Object.values(estate.configs)) {
    if (!projectsOfConfig.has(cfg.id)) continue;
    for (const f of cfg.fields) {
      for (const c of f.contexts) {
        wanted.push({
          fieldKey: f.field,
          sig: stableJson([f.field, c.label, c.types, c.options, c.global === true]),
          label: c.label,
          types: c.types,
          options: c.options,
          global: c.global === true,
          configId: cfg.id,
        });
      }
    }
  }
  wanted.sort((a, b) => (fieldOrder.get(a.fieldKey) ?? 0) - (fieldOrder.get(b.fieldKey) ?? 0));
  for (const w of wanted) {
    let row = contextBySig.get(w.sig);
    if (!row) {
      const field = estate.fields.find((f) => f.key === w.fieldKey)!;
      row = {
        id: String(ids.of('context', w.sig)),
        fieldId: fieldIdByKey.get(w.fieldKey)!,
        name: `${field.name}: ${w.label}`,
        description: 'Invented context.',
        isGlobalContext: w.global,
        isAnyIssueType: w.types === 'any',
        issueTypeIds: w.types === 'any' ? [] : ord(w.types.map((t) => typeNumber.get(t)!).filter(Boolean)),
        projectIds: [],
        options: ord(w.options.map((value) => ({ id: String(ids.of('option', `${w.sig}|${value}`)), value }))),
      };
      contextBySig.set(w.sig, row);
      locators.set(`context:${w.fieldKey}:${w.label}`, row.id);
      contexts.push(row);
    }
    if (!w.global) for (const id of projectsOfConfig.get(w.configId)!) if (!row.projectIds.includes(id)) row.projectIds.push(id);
  }
  for (const c of contexts) c.projectIds.sort();
  const contextCount = new Map<string, number>();
  for (const c of contexts) contextCount.set(c.fieldId, (contextCount.get(c.fieldId) ?? 0) + 1);
  for (const f of estate.fields) {
    const id = fieldIdByKey.get(f.key)!;
    fieldRaw.push({
      id,
      key: id,
      name: f.name,
      schema: { type: f.schemaType, ...(f.schemaItems ? { items: f.schemaItems } : {}), custom: f.schemaCustom, customId: Number(id.replace('customfield_', '')) },
      description: 'Invented field.',
      isLocked: false,
      searcherKey: 'com.atlassian.jira.plugin.system.customfieldtypes:textsearcher',
      screensCount: 0,
      contextsCount: contextCount.get(id) ?? 0,
      projectsCount: 0,
      lastUsed: { type: 'NO_INFORMATION' },
    });
  }

  // ----- field schemes
  const fieldSchemes: FsRow[] = specsOf('fs').map((s) => {
    const custom = s.config.fields
      .filter((f) => !s.withoutFields.includes(f.field))
      .map((f) => ({ id: fieldIdByKey.get(f.field)!, onlyTypes: ord((f.onlyTypes ?? []).map((t) => typeNumber.get(t)!)) }));
    const fsId = String(ids.of('fs', s.key));
    locators.set(s.key, fsId);
    return {
      id: fsId,
      fields: [...SYSTEM_FIELDS.map((f) => ({ id: f.id as string, onlyTypes: [] })), ...ord(custom, s.variant)],
      projectIds: s.projectIds,
    };
  });

  // ----- screens, screen schemes and issue type screen schemes
  const screens: ScreenRow[] = [];
  const screenSchemes: Json[] = [];
  const screenName = (id: string) => (id === 'summary' || id === 'description' || id === 'assignee' ? SYSTEM_FIELDS.find((f) => f.id === id)!.name : (estate.fields.find((f) => fieldIdByKey.get(f.key) === id)?.name ?? id));
  const screenBySig = new Map<string, string>();
  const makeScreen = (name: string, fieldIdsOnScreen: string[], variant: string): string => {
    const sig = stableJson([fieldIdsOnScreen, flipAll !== !isPlain(variant)]);
    const known = screenBySig.get(sig);
    if (known) return known;
    const id = String(ids.of('screen', sig));
    screenBySig.set(sig, id);
    const all = [...SYSTEM_FIELDS.slice(0, 2).map((f) => f.id as string), ...fieldIdsOnScreen];
    const chunks: string[][] = [];
    for (let i = 0; i < all.length; i += 8) chunks.push(all.slice(i, i + 8));
    screens.push({
      id,
      name,
      tabs: ord(chunks, variant).map((c, i) => ({
        id: String(ids.of('tab', `${sig}|${i}`)),
        name: i === 0 ? 'Field Tab' : `Details ${i + 1}`,
        fields: ord(c, variant).map((fid) => ({ id: fid, name: screenName(fid) })),
      })),
    });
    return id;
  };
  const screenSchemeBySig = new Map<string, string>();
  const makeScreenScheme = (name: string, description: string, screensObj: Record<string, number>): string => {
    const sig = stableJson(screensObj);
    const known = screenSchemeBySig.get(sig);
    if (known) return known;
    const id = String(ids.of('ss', sig));
    screenSchemeBySig.set(sig, id);
    screenSchemes.push({ id: Number(id), name, description, screens: screensObj });
    return id;
  };
  const issueTypeScreenSchemes: ItssRow[] = [];
  for (const s of specsOf('itss')) {
    const isDefault = s.variant === 'default';
    const tag = `${s.config.id}${suffix(s.variant)}`;
    const itssId = String(ids.of('itss', s.key));
    locators.set(s.key, itssId);
    const fallbackScreen = makeScreen(`Fallback screen ${tag}`, [], s.variant);
    const fallbackScheme = makeScreenScheme(`Fallback screens ${tag}`, 'Used by every issue type with no entry of its own.', { default: Number(fallbackScreen) });
    const mappings: Json[] = [];
    for (const t of s.config.types) {
      const sc = s.config.screens[t.id];
      if (!sc) continue;
      const toIds = (keys: string[]) => keys.map((k) => fieldIdByKey.get(k)!);
      const same = stableJson(sc.create) === stableJson(sc.edit);
      const screensObj: Record<string, number> = {};
      if (same) {
        screensObj.default = Number(makeScreen(`${t.name} screen ${tag}`, toIds(sc.edit), s.variant));
        locators.set(`screen:${s.config.id}:${s.variant}:${t.id}:create`, String(screensObj.default));
        locators.set(`screen:${s.config.id}:${s.variant}:${t.id}:edit`, String(screensObj.default));
      } else {
        screensObj.default = Number(fallbackScreen);
        screensObj.create = Number(makeScreen(`${t.name} create ${tag}`, toIds(sc.create), s.variant));
        screensObj.edit = Number(makeScreen(`${t.name} edit ${tag}`, toIds(sc.edit), s.variant));
        locators.set(`screen:${s.config.id}:${s.variant}:${t.id}:create`, String(screensObj.create));
        locators.set(`screen:${s.config.id}:${s.variant}:${t.id}:edit`, String(screensObj.edit));
      }
      if (sc.view.length > 0) screensObj.view = Number(makeScreen(`${t.name} view ${tag}`, toIds(sc.view), s.variant));
      const ssId = makeScreenScheme(`${t.name} screens ${tag}`, 'Invented screen scheme.', screensObj);
      mappings.push({ issueTypeScreenSchemeId: itssId, issueTypeId: typeNumber.get(t.id)!, screenSchemeId: ssId });
    }
    mappings.push({ issueTypeScreenSchemeId: itssId, issueTypeId: 'default', screenSchemeId: fallbackScheme });
    issueTypeScreenSchemes.push({
      raw: { id: itssId, name: isDefault ? 'Default Issue Type Screen Scheme' : `Screens ${tag}`, description: 'Invented scheme.' },
      mappings: ord(mappings, s.variant),
      projectIds: s.projectIds,
    });
  }

  // ----- link types
  const linkTypes: Json[] = estate.linkTypes.map((l) => {
    const id = String(ids.of('link', l.name));
    return { id, name: l.name, inward: l.inward, outward: l.outward, self: `${api}/issueLinkType/${id}` };
  });

  // ----- boards
  const boards: Json[] = [];
  for (const b of estate.boards) {
    const id = ids.of('board', stableJson([b.owner, b.name]));
    if ('project' in b.owner) {
      const row = projects.find((r) => r.project.key === (b.owner as { project: string }).project)!;
      boards.push({
        id,
        self: `${origin}/rest/agile/1.0/board/${id}`,
        name: b.name,
        type: b.type,
        location: {
          projectId: Number(row.id),
          displayName: `${row.project.name} (${row.project.key})`,
          projectName: row.project.name,
          projectKey: row.project.key,
          projectTypeKey: 'software',
          avatarURI: `${origin}/project-avatar/${row.id}.png`,
          name: `${row.project.name} (${row.project.key})`,
        },
      });
    } else {
      const person = people[b.owner.person]!;
      boards.push({
        id,
        self: `${origin}/rest/agile/1.0/board/${id}`,
        name: b.name,
        type: b.type,
        location: {
          userId: Number(person.accountId.replace(/\D/g, '')),
          userAccountId: person.accountId,
          displayName: person.displayName,
          name: person.displayName,
          avatarURI: personalBoardLocation(b.owner.person),
        },
      });
    }
  }

  // ----- usage, faults
  const usage = new Map<string, { model: UsageModel; typeNames: Map<string, string> }>();
  for (const row of projects) {
    const typeNames = new Map<string, string>();
    for (const t of row.config?.types ?? []) typeNames.set(t.name.toLowerCase(), t.id);
    usage.set(row.project.key, { model: row.project.usage, typeNames });
  }
  const standingFaults: FaultRule[] = [...estate.standingFaults];
  for (const row of projects) {
    // Refused counts are answered in routes.ts, which knows the project however the query names it.
    if (!row.project.unreadable?.includes('workflow-scheme')) continue;
    const ws = workflowSchemes.find((w) => w.projectIds.includes(row.id))!;
    if (!ws.id) throw new Error(`${row.project.key}: the default workflow scheme has no id to refuse`);
    standingFaults.push({ method: 'GET', path: `/rest/api/3/workflowscheme/${ws.id}`, status: 403 });
  }

  return {
    estate,
    options,
    origin,
    projects,
    issueTypes,
    issueTypeSchemes: ord(issueTypeSchemes),
    workflowSchemes: ord(workflowSchemes),
    workflows: ord([...workflowByName.values()]),
    statuses: ord(statusRaw),
    fields: ord(fieldRaw),
    contexts: ord(contexts),
    fieldSchemes: ord(fieldSchemes),
    issueTypeScreenSchemes: ord(issueTypeScreenSchemes),
    screenSchemes: ord(screenSchemes),
    screens,
    linkTypes: ord(linkTypes),
    boards: ord(boards),
    standingFaults,
    usage,
    siteFieldByCustomId,
    fieldIdByKey,
    locators,
    projectIdOf,
    categoryIds,
  };
}

/** A user object as Jira returns it. This is the personal data the crawler must reduce to an account id. */
export function userObject(person: { accountId: string; displayName: string; emailAddress: string | null; avatarToken: string }, api: string, origin: string): Json {
  void origin;
  return {
    self: `${api}/user?accountId=${person.accountId}`,
    accountId: person.accountId,
    accountType: 'atlassian',
    ...(person.emailAddress ? { emailAddress: person.emailAddress } : {}),
    avatarUrls: {
      '48x48': avatarUrl(person.avatarToken, '48'),
      '24x24': avatarUrl(person.avatarToken, '24'),
      '16x16': avatarUrl(person.avatarToken, '16'),
      '32x32': avatarUrl(person.avatarToken, '32'),
    },
    displayName: person.displayName,
    active: true,
    timeZone: 'Europe/London',
    locale: 'en_GB',
  };
}
