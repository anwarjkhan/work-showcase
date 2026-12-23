/**
 * Usage (work packet 08, section 4): of the issues a field applies to, on how many is it filled? A gap is reported
 * when fewer than half are. It belongs to a project and never changes a class. Pure.
 */
import { CUSTOM_FIELDS, ISSUE_TYPES, type FieldDefinition, type IssueTypeId } from '@/lib/jira/template';
import type { ConfigSources, ResolvedConfig } from './resolve';
import type { Scored } from './score';

/** Deliverable ID, Outcome ID, Pod, Risk Tier and the four Core Four seats. */
const USAGE_KEYS = ['deliverableId', 'outcomeId', 'pod', 'riskTier', 'core.product-manager', 'core.tech-lead', 'core.risk-lead', 'core.ux-lead'] as const;
/** Deliverable ID is counted on Epics only, though a Tech Deliverable has it too. */
const COUNTED_ON: Record<string, readonly IssueTypeId[]> = { deliverableId: ['epic'] };

export const USAGE_FIELDS: readonly FieldDefinition[] = USAGE_KEYS.map((key) => CUSTOM_FIELDS.find((f) => f.key === key)!);

export interface UsagePlan {
  /** The template's name for the field. */
  field: string;
  /** The number in `cf[...]`. */
  customId: number;
  issueTypeIds: string[];
  /** The template's names for the issue types counted. */
  types: string[];
}

/**
 * What to count in one project: for each usage field that is present, the issue types in the template's list for it
 * that the field scheme gives the field and that have a context for it here. A field that is not present, or has no such type, is not measured.
 */
export function usagePlans(scored: Scored, config: ResolvedConfig, sources: ConfigSources, customIdOf: (fieldId: string) => number | undefined): UsagePlan[] {
  const out: UsagePlan[] = [];
  for (const def of USAGE_FIELDS) {
    const index = scored.fields.get(def.name);
    if (index === undefined) continue;
    const customId = customIdOf(sources.fields[index]!.fieldId);
    if (customId === undefined) continue;
    const wanted = COUNTED_ON[def.key] ?? def.on;
    const field = config.fields[index]!;
    // Only a type the field scheme gives the field can have it filled: counting the others would call them empty.
    const types = ISSUE_TYPES.filter((t) => wanted.includes(t.id) && scored.types.has(t.id) && (field.schemeTypes === null || field.schemeTypes.includes(scored.types.get(t.id)!.name)) && field.contexts.some((c) => c.issueType === scored.types.get(t.id)!.name));
    const ids = types.flatMap((t) => sources.issueTypes.filter((x) => x.name === scored.types.get(t.id)!.name).map((x) => x.id));
    if (ids.length === 0) continue;
    out.push({ field: def.name, customId, issueTypeIds: [...new Set(ids)], types: types.map((t) => t.name) });
  }
  return out;
}

/** A gap when 2 x filled is less than the total. With nothing counted (a total of 0), or nothing read, there is nothing to measure. */
export function isLowUsage(filled: number | null, total: number | null): boolean {
  return filled !== null && total !== null && 2 * filled < total;
}
