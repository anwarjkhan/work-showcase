/**
 * The sixteen configurations of the sample estate. A is the template exactly (version 0.3.0),
 * built from `lib/jira/template.ts`. Each other letter changes one thing, so the hand-worked
 * results in `expected.ts` can be checked as "A minus this". Nothing here scores anything.
 */
import { CUSTOM_FIELDS, FIELD_KIND_SCHEMA, ISSUE_TYPES, LINK_TYPES, WORKFLOWS, editableFieldsFor, readOnlyFieldsFor, type FieldDefinition, type FieldKind } from '@/lib/jira/template';
import {
  CONFIG_IDS,
  type ConfigField,
  type ConfigId,
  type ConfigModel,
  type ContextModel,
  type LinkTypeModel,
  type ScreenFields,
  type SiteField,
  type TypeModel,
} from './model';

/** Invented pods. The template leaves the options of Pod empty, so any are accepted. */
export const POD_OPTIONS = ['Atlas', 'Beacon', 'Compass'];

const SCHEMA_TYPE: Record<FieldKind, { type: string; items?: string }> = {
  'short-text': { type: 'string' },
  paragraph: { type: 'string' },
  select: { type: 'option' },
  checkbox: { type: 'array', items: 'option' },
  number: { type: 'number' },
  date: { type: 'date' },
  'date-time': { type: 'datetime' },
  user: { type: 'user' },
  url: { type: 'string' },
  'issue-picker': { type: 'string' },
};

function siteFieldFor(def: FieldDefinition): SiteField {
  return {
    key: def.key,
    name: def.name,
    stands: def.key,
    schemaCustom: FIELD_KIND_SCHEMA[def.kind][0]!,
    schemaType: SCHEMA_TYPE[def.kind].type,
    ...(SCHEMA_TYPE[def.kind].items ? { schemaItems: SCHEMA_TYPE[def.kind].items } : {}),
  };
}

const textfield = FIELD_KIND_SCHEMA['short-text'][0]!;
const selectfield = FIELD_KIND_SCHEMA.select[0]!;

/** Fields that are not the template's. They never change a fingerprint. */
export const UNRELATED_FIELDS: SiteField[] = [
  { key: 'costCentre', name: 'Cost Centre', stands: null, schemaCustom: selectfield, schemaType: 'option' },
  { key: 'customerReference', name: 'Customer Reference', stands: null, schemaCustom: textfield, schemaType: 'string' },
  { key: 'targetMarket', name: 'Target Market', stands: null, schemaCustom: selectfield, schemaType: 'option' },
];

/** The same idea as the template's Deliverable ID, written another way. Each stands for it in one configuration. */
export const DELIVERABLE_VARIANTS: SiteField[] = [
  { key: 'deliverableId~hyphen', name: 'deliverable-id', stands: 'deliverableId', schemaCustom: textfield, schemaType: 'string' },
  { key: 'deliverableId~number', name: 'Deliverable ID', stands: 'deliverableId', schemaCustom: FIELD_KIND_SCHEMA.number[0]!, schemaType: 'number' },
  { key: 'deliverableId~plural', name: 'Deliverable IDs', stands: 'deliverableId', schemaCustom: textfield, schemaType: 'string' },
  { key: 'deliverableId~spaced', name: 'DELIVERABLE ID', stands: 'deliverableId', schemaCustom: textfield, schemaType: 'string' },
  { key: 'deliverableId~twin', name: 'Deliverable ID', stands: 'deliverableId', schemaCustom: textfield, schemaType: 'string' },
];

export const LEGACY_FIELD: SiteField = { key: 'legacyTicket', name: 'Legacy Ticket Number', stands: null, schemaCustom: textfield, schemaType: 'string' };

export function siteFields(): SiteField[] {
  return [...CUSTOM_FIELDS.map(siteFieldFor), ...UNRELATED_FIELDS, ...DELIVERABLE_VARIANTS];
}

/** Link types of a plain site: the template's four, then the ones every site has. */
export function siteLinkTypes(): LinkTypeModel[] {
  return [
    ...LINK_TYPES.map((l) => ({ name: l.name, inward: l.inward, outward: l.outward })),
    { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
    { name: 'Relates', inward: 'relates to', outward: 'relates to' },
    { name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' },
  ];
}

function contextsFor(def: FieldDefinition): ContextModel[] {
  if (def.key === 'deliverableId') {
    return [
      { label: 'Tech Deliverable', types: ['tech-deliverable'], options: [] },
      { label: 'Epic', types: ['epic'], options: [] },
    ];
  }
  if (def.key === 'riskTier') return [{ label: 'Any issue type', types: 'any', options: [...(def.options ?? [])], global: true }];
  if (def.key === 'pod') return [{ label: 'Pods', types: [...def.on], options: [...POD_OPTIONS] }];
  return [{ label: 'Default', types: [...def.on], options: [...(def.options ?? [])] }];
}

function baseScreens(): Record<string, ScreenFields> {
  const out: Record<string, ScreenFields> = {};
  for (const t of ISSUE_TYPES) {
    const edit = editableFieldsFor(t.id).map((f) => f.key);
    const view = readOnlyFieldsFor(t.id).map((f) => f.key);
    if (edit.length === 0) continue; // the default entry covers it
    // A Tech Deliverable's create screen is shorter than its edit screen. "Create or edit" counts both.
    const create = t.id === 'tech-deliverable' ? edit.filter((k) => k !== 'forecastEnd' && k !== 'governanceModeAdvice') : [...edit];
    out[t.id] = { create, edit, view };
  }
  return out;
}

/** Configuration A: the template, with Theme and Initiative. */
export function baseConfig(): ConfigModel {
  const workflows: ConfigModel['workflows'] = {};
  const workflowOf: ConfigModel['workflowOf'] = {};
  for (const w of WORKFLOWS) {
    workflows[w.id] = {
      base: w.id,
      statuses: w.statuses.map((s) => ({ name: s.name, category: s.category })),
      transitions: w.transitions.map((t) => ({ name: t.name, from: [t.from], to: t.to })),
    };
    for (const type of w.issueTypes) workflowOf[type] = w.id;
  }
  const fields: ConfigField[] = [
    ...CUSTOM_FIELDS.map((def) => ({ field: def.key, contexts: contextsFor(def) })),
    { field: 'costCentre', contexts: [{ label: 'Any issue type', types: 'any', options: ['CC-100', 'CC-200'], global: true }] },
    { field: 'customerReference', contexts: [{ label: 'Delivery work', types: ['story', 'task', 'bug'], options: [] }] },
    { field: 'targetMarket', contexts: [{ label: 'Any issue type', types: 'any', options: ['Domestic', 'Overseas'], global: true }] },
  ];
  return {
    id: 'A',
    title: 'The template exactly',
    types: ISSUE_TYPES.map((t): TypeModel => ({ id: t.id, name: t.name, level: t.level, subtask: t.level === -1 })),
    workflows,
    workflowOf,
    fields,
    screens: baseScreens(),
  };
}

const clone = <T>(v: T): T => structuredClone(v);

/** Takes types out, and everything that only existed for them. */
function dropTypes(cfg: ConfigModel, ids: string[]): void {
  cfg.types = cfg.types.filter((t) => !ids.includes(t.id));
  for (const id of ids) {
    delete cfg.workflowOf[id];
    delete cfg.screens[id];
  }
  const used = new Set(Object.values(cfg.workflowOf));
  for (const key of Object.keys(cfg.workflows)) if (!used.has(key)) delete cfg.workflows[key];
  for (const f of cfg.fields) {
    for (const c of f.contexts) if (c.types !== 'any') c.types = c.types.filter((t) => !ids.includes(t));
    f.contexts = f.contexts.filter((c) => c.types === 'any' || c.types.length > 0);
  }
  cfg.fields = cfg.fields.filter((f) => f.contexts.length > 0);
  const present = new Set(cfg.fields.map((f) => f.field));
  for (const s of Object.values(cfg.screens)) {
    for (const list of [s.create, s.edit, s.view]) {
      for (let i = list.length - 1; i >= 0; i--) if (!present.has(list[i]!)) list.splice(i, 1);
    }
  }
}

function swapField(cfg: ConfigModel, from: string, to: string): void {
  for (const f of cfg.fields) if (f.field === from) f.field = to;
  for (const s of Object.values(cfg.screens)) {
    for (const list of [s.create, s.edit, s.view]) {
      for (let i = 0; i < list.length; i++) if (list[i] === from) list[i] = to;
    }
  }
}

function delivery(cfg: ConfigModel) {
  return cfg.workflows.delivery!;
}

type Mutator = (cfg: ConfigModel) => void;

const MUTATORS: Record<ConfigId, { title: string; apply: Mutator }> = {
  A: { title: 'The template exactly', apply: () => undefined },
  B: { title: 'No Theme or Initiative level (a site without Premium)', apply: (c) => dropTypes(c, ['theme', 'initiative']) },
  C: {
    title: 'The status In review is called Peer Review (an alias)',
    apply: (c) => {
      const w = delivery(c);
      for (const s of w.statuses) if (s.name === 'In review') s.name = 'Peer Review';
      for (const t of w.transitions) {
        t.from = t.from.map((n) => (n === 'In review' ? 'Peer Review' : n));
        if (t.to === 'In review') t.to = 'Peer Review';
      }
    },
  },
  D: {
    title: 'No In review status, and a transition that skips it',
    apply: (c) => {
      const w = delivery(c);
      w.statuses = w.statuses.filter((s) => s.name !== 'In review');
      w.transitions = w.transitions.filter((t) => t.to !== 'In review' && !t.from.includes('In review'));
      w.transitions.push({ name: 'Send to test', from: ['In progress'], to: 'In test' });
    },
  },
  E: {
    title: 'In review is in category done',
    apply: (c) => {
      for (const s of delivery(c).statuses) if (s.name === 'In review') s.category = 'done';
    },
  },
  F: {
    title: 'Deliverable ID is called deliverable-id (same words)',
    apply: (c) => swapField(c, 'deliverableId', 'deliverableId~hyphen'),
  },
  G: {
    title: 'Deliverable ID is a number field (wrong kind)',
    apply: (c) => swapField(c, 'deliverableId', 'deliverableId~number'),
  },
  H: {
    title: 'The field is called Deliverable IDs (similar, never absorbed by itself)',
    apply: (c) => swapField(c, 'deliverableId', 'deliverableId~plural'),
  },
  I: {
    title: 'Two same-words fields, deliverable-id and DELIVERABLE ID, and no exact one',
    apply: (c) => {
      swapField(c, 'deliverableId', 'deliverableId~hyphen');
      const original = c.fields.find((f) => f.field === 'deliverableId~hyphen')!;
      c.fields.push({ field: 'deliverableId~spaced', contexts: clone(original.contexts) });
      for (const s of Object.values(c.screens)) {
        for (const list of [s.create, s.edit]) {
          const i = list.indexOf('deliverableId~hyphen');
          if (i >= 0) list.splice(i + 1, 0, 'deliverableId~spaced');
        }
      }
    },
  },
  J: {
    title: 'The exact field has no context for Epic',
    apply: (c) => {
      const f = c.fields.find((x) => x.field === 'deliverableId')!;
      f.contexts = f.contexts.filter((x) => x.label !== 'Epic');
    },
  },
  K: {
    title: 'Governance Mode Advice is on no create or edit screen',
    apply: (c) => {
      const s = c.screens['tech-deliverable']!;
      s.create = s.create.filter((k) => k !== 'governanceModeAdvice');
      s.edit = s.edit.filter((k) => k !== 'governanceModeAdvice');
    },
  },
  L: { title: 'No Evidence issue type', apply: (c) => dropTypes(c, ['evidence']) },
  M: {
    title: 'The PDLC workflow has a transition from any status',
    apply: (c) => {
      c.workflows.pdlc!.transitions.push({ name: 'Reset', from: [], to: 'Ideation & Requirements', global: true });
    },
  },
  N: {
    title: 'Risk Tier has no T4 option',
    apply: (c) => {
      const f = c.fields.find((x) => x.field === 'riskTier')!;
      for (const ctx of f.contexts) {
        ctx.options = ctx.options.filter((o) => o !== 'T4');
        ctx.label = 'Any issue type without T4';
        // Its own context, listing its projects. A field has one global context at most, and the site's has T4.
        delete ctx.global;
      }
    },
  },
  O: {
    title: 'An issue type outside the template, Customer Request',
    apply: (c) => {
      c.types.push({ id: 'x-customer-request', name: 'Customer Request', level: 0, subtask: false });
    },
  },
  P: {
    title: 'Two fields both named exactly Deliverable ID',
    apply: (c) => {
      const original = c.fields.find((f) => f.field === 'deliverableId')!;
      c.fields.push({ field: 'deliverableId~twin', contexts: clone(original.contexts) });
      for (const s of Object.values(c.screens)) {
        for (const list of [s.create, s.edit]) {
          const i = list.indexOf('deliverableId');
          if (i >= 0) list.splice(i + 1, 0, 'deliverableId~twin');
        }
      }
    },
  },
};

export function buildConfigs(): Record<ConfigId, ConfigModel> {
  const out = {} as Record<ConfigId, ConfigModel>;
  for (const id of CONFIG_IDS) {
    const cfg = clone(baseConfig());
    cfg.id = id;
    cfg.title = MUTATORS[id].title;
    MUTATORS[id].apply(cfg);
    out[id] = cfg;
  }
  return out;
}
