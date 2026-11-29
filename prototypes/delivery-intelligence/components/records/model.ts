/**
 * Pure helpers for the record panel: resolve a reference to its level, source and
 * deliverable, list status options, compare a draft with the record, and pick the
 * findings about it. No React here, so the logic is unit-tested directly.
 */
import { EPIC_TYPES } from '@/lib/engine/constants';
import { deliverableOfRecord, epicOf, type RecordPanelRef } from '@/lib/config/permissions';
import { RECORD_FIELDS, RECORD_SOURCE, type RecordField, type RecordLevel } from '@/lib/config/record-fields';
import { terms } from '@/lib/config/terminology';
import type { Finding, Outcome, PortfolioData, SourceSystemId, StatusCategory, TechDeliverable, WorkItem } from '@/lib/types';

export type PanelRecord =
  | { level: 'epic' | 'story' | 'sub-task'; kind: 'work-item'; record: WorkItem; epic: WorkItem | undefined }
  | { level: 'outcome'; kind: 'outcome'; record: Outcome; epic?: undefined };

export interface ResolvedRecord {
  ref: RecordPanelRef;
  item: PanelRecord;
  level: RecordLevel;
  /** Key as shown: the Jira key or the outcome ref. */
  displayKey: string;
  title: string;
  typeLabel: string;
  source: SourceSystemId;
  deliverable: TechDeliverable | null;
  fields: readonly RecordField[];
}

/** Reads `#record=` into a reference: a Jira key first, then an outcome ref or id. */
export function refFromHash(hash: string, data: PortfolioData): RecordPanelRef | null {
  const m = /(?:^#|&)record=([^&]+)/.exec(hash);
  if (!m?.[1]) return null;
  const v = decodeURIComponent(m[1]);
  if (data.workItems.some((w) => w.key === v)) return { kind: 'work-item', id: v };
  const o = data.outcomes.find((x) => x.ref === v || x.id === v);
  return o ? { kind: 'outcome', id: o.id } : null;
}

/** Values held on a record, as a plain map keyed by field. */
export type FieldValues = Record<string, unknown>;

export function levelOfWorkItem(w: WorkItem): 'epic' | 'story' | 'sub-task' {
  if (EPIC_TYPES.has(w.type)) return 'epic';
  return w.type === 'sub-task' ? 'sub-task' : 'story';
}

export function resolveRecord(data: PortfolioData, ref: RecordPanelRef): ResolvedRecord | null {
  const deliverable = deliverableOfRecord(data, ref);
  if (ref.kind === 'outcome') {
    const o = data.outcomes.find((x) => x.id === ref.id);
    if (!o) return null;
    return {
      ref,
      item: { level: 'outcome', kind: 'outcome', record: o },
      level: 'outcome',
      displayKey: o.ref,
      title: o.title,
      typeLabel: terms.hierarchy.outcome,
      source: RECORD_SOURCE.outcome,
      deliverable,
      fields: RECORD_FIELDS.outcome,
    };
  }
  const w = data.workItems.find((x) => x.key === ref.id);
  if (!w) return null;
  const level = levelOfWorkItem(w);
  return {
    ref,
    item: { level, kind: 'work-item', record: w, epic: epicOf(data, w) },
    level,
    displayKey: w.key,
    title: w.summary,
    typeLabel: terms.workItemTypes[w.type],
    source: RECORD_SOURCE[level],
    deliverable,
    fields: RECORD_FIELDS[level],
  };
}

export function valuesOf(r: ResolvedRecord): FieldValues {
  return { ...(r.item.record as unknown as FieldValues) };
}

/** Workflow statuses seen on items of the same level, grouped by status category, in category order. */
export function statusOptions(data: PortfolioData, w: WorkItem): { status: string; category: StatusCategory }[] {
  const level = levelOfWorkItem(w);
  const seen = new Map<string, StatusCategory>();
  for (const x of data.workItems) if (levelOfWorkItem(x) === level && !seen.has(x.status)) seen.set(x.status, x.statusCategory);
  if (!seen.has(w.status)) seen.set(w.status, w.statusCategory);
  const order: StatusCategory[] = ['to-do', 'in-progress', 'done'];
  return [...seen].map(([status, category]) => ({ status, category })).sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.status.localeCompare(b.status));
}

const same = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
  const norm = (v: unknown) => (v === '' || v === undefined ? null : v);
  return norm(a) === norm(b);
};

export interface FieldChange {
  field: RecordField;
  before: unknown;
  after: unknown;
}

/** Editable fields whose draft value differs from the record. */
export function diffDraft(fields: readonly RecordField[], original: FieldValues, draft: FieldValues): FieldChange[] {
  return fields.filter((f) => f.editable && !same(original[f.key], draft[f.key])).map((f) => ({ field: f, before: original[f.key], after: draft[f.key] }));
}

/** Findings whose subject is this record. */
export function findingsFor(findings: readonly Finding[], ref: RecordPanelRef): Finding[] {
  return findings.filter((f) => f.subject.kind === ref.kind && f.subject.id === ref.id);
}

/** Fields named by a finding's rule, so the panel can mark them next to the value. */
export const RULE_FIELDS: Partial<Record<Finding['ruleId'], string[]>> = {
  R2: ['status'],
  R3: ['due', 'status'],
  R8: ['startDate', 'targetDate', 'ownerId'],
  R9: ['outcomeId'],
  R10: ['reviewerId'],
  R11: ['reportedStatus'],
  R14: ['deliverableId'],
};
