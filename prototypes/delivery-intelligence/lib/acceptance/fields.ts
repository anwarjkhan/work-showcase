/**
 * The acceptance check's own field resolution (packet 15, rule 2, M11). It does not use the sync's `fields.ts`: it
 * matches the config's names exactly against `GET /rest/api/3/field`, and its map is then compared with
 * `sync.field_map`, so a field that the sync maps to another id shows as a difference.
 *
 * The rules, written from the config and the field-resolution convention, not from the sync's code:
 * - a custom field is found by its exact name (case sensitive); a name two fields share is not picked;
 * - a built-in field with a fixed id (`systemFieldIds`) is taken by that id when the site has it, otherwise by name;
 * - story points use the preferred name when the site has a field of that name, otherwise the fallback name.
 */
import type { JiraConfig } from '@/lib/config/jira';
import type { JiraFieldDefinition } from '@/lib/sync/jira/types';

export interface OwnFieldMap {
  /** Logical key to field id. */
  map: Record<string, string>;
  /** Logical keys of required custom fields the site does not have, or has twice, and of built-in fields whose name two site fields share. */
  missing: string[];
  /** Logical keys of read-when-present built-in fields the site does not have. */
  absent: string[];
}

type FieldNames = Pick<JiraConfig, 'fields' | 'requiredFields' | 'systemFields' | 'systemFieldIds' | 'points'>;

export function resolveOwnFieldMap(config: FieldNames, fields: readonly JiraFieldDefinition[]): OwnFieldMap {
  const byName = new Map<string, string[]>();
  for (const f of fields) byName.set(f.name, [...(byName.get(f.name) ?? []), f.id]);
  const one = (name: string) => {
    const ids = byName.get(name);
    return ids && ids.length === 1 ? ids[0]! : null;
  };
  const map: Record<string, string> = {};
  const missing: string[] = [];
  const absent: string[] = [];
  const required = new Set(config.requiredFields);
  for (const [key, name] of Object.entries(config.fields)) {
    const id = one(name);
    if (id) map[key] = id;
    else if (required.has(key)) missing.push(key);
  }
  const ids = new Set(fields.map((f) => f.id));
  for (const [key, name] of Object.entries(config.systemFields)) {
    const fixed = config.systemFieldIds[key];
    if (fixed !== undefined && ids.has(fixed)) {
      map[key] = fixed;
      continue;
    }
    const id = one(name);
    if (id) map[key] = id;
    else if (byName.has(name)) missing.push(key); // two site fields share the name: it cannot be read
    else absent.push(key);
  }
  const { key, preferred, fallback } = config.points;
  const points = byName.has(preferred) ? one(preferred) : one(fallback);
  if (points) map[key] = points;
  else missing.push(key);
  return { map, missing, absent };
}

export interface StoredField {
  logicalName: string;
  fieldId: string;
}

/** The logical names whose stored id differs from the check's own, or that only one side has. Sorted. */
export function fieldMapDifferences(own: Readonly<Record<string, string>>, stored: readonly StoredField[]): Array<{ logicalName: string; own: string | null; stored: string | null }> {
  const theirs = new Map(stored.map((s) => [s.logicalName, s.fieldId]));
  const names = [...new Set([...Object.keys(own), ...theirs.keys()])].sort();
  return names
    .map((logicalName) => ({ logicalName, own: own[logicalName] ?? null, stored: theirs.get(logicalName) ?? null }))
    .filter((d) => d.own !== d.stored);
}
