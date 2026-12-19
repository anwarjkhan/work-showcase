/**
 * Field resolution: turns the field names in `lib/config/jira.ts` into the ids
 * this Jira site uses (`GET /rest/api/3/field`). Matching is on the exact name,
 * case sensitive. A guess here would read the wrong data silently, so a name
 * that two fields share is reported, never picked.
 */
import type { JiraFieldDefinition } from './types';

export interface JiraFieldConfig {
  /** Logical key to Jira field name, for the custom fields. */
  fields: Readonly<Record<string, string>>;
  /** Logical keys that must exist. */
  requiredFields: readonly string[];
  /** Logical key to name, for built-in fields. Read when present, never required. */
  systemFields: Readonly<Record<string, string>>;
  /** Logical key to the fixed id of a built-in field. Looked up first, so a renamed field is still found. */
  systemFieldIds?: Readonly<Record<string, string>>;
  /** Story points: `preferred` when the site has it, otherwise `fallback` (N07). */
  points: { key: string; preferred: string; fallback: string };
}

export interface FieldResolution {
  /** Logical key to field id. */
  map: Record<string, string>;
  /** Names of required fields the site does not have. The run must fail. */
  missing: string[];
  /** Names of built-in fields the site does not have. The run goes on; the caller should record it, so nobody wonders why every planned date is empty. */
  absent: string[];
  /** One entry per name that two or more fields share: `Name: id, id`. The run must fail. */
  ambiguous: string[];
}

/** Resolves every field the config names against the site's field list. */
export function resolveFieldMap(config: JiraFieldConfig, fields: JiraFieldDefinition[]): FieldResolution {
  const idsByName = new Map<string, string[]>();
  for (const f of fields) {
    const ids = idsByName.get(f.name);
    if (ids) ids.push(f.id);
    else idsByName.set(f.name, [f.id]);
  }

  const map: Record<string, string> = {};
  const missing: string[] = [];
  const absent: string[] = [];
  const ambiguous: string[] = [];
  const reported = new Set<string>();

  /** The id for a name; null when absent or ambiguous (the latter is reported once). */
  const lookup = (name: string, report = true): string | null => {
    const ids = idsByName.get(name);
    if (!ids) return null;
    if (ids.length > 1) {
      if (report && !reported.has(name)) {
        reported.add(name);
        ambiguous.push(`${name}: ${ids.join(', ')}`);
      }
      return null;
    }
    return ids[0]!;
  };

  const required = new Set(config.requiredFields);
  for (const [key, name] of Object.entries(config.fields)) {
    // A duplicate of a field the sync never reads is not worth failing a run for.
    const id = lookup(name, required.has(key));
    if (id) map[key] = id;
    else if (required.has(key) && !idsByName.has(name)) missing.push(name);
  }

  const fieldIds = new Set(fields.map((f) => f.id));
  for (const [key, name] of Object.entries(config.systemFields)) {
    const fixedId = config.systemFieldIds?.[key];
    if (fixedId !== undefined && fieldIds.has(fixedId)) {
      map[key] = fixedId;
      continue;
    }
    const id = lookup(name);
    if (id) map[key] = id;
    else if (!idsByName.has(name)) absent.push(name);
  }

  const { key: pointsKey, preferred, fallback } = config.points;
  if (idsByName.has(preferred)) {
    const id = lookup(preferred);
    if (id) map[pointsKey] = id;
  } else if (idsByName.has(fallback)) {
    const id = lookup(fallback);
    if (id) map[pointsKey] = id;
  } else {
    missing.push(preferred);
  }

  return { map, missing, absent, ambiguous };
}
