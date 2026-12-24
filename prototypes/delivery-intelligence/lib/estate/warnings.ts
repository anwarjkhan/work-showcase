/**
 * Site warnings (work packet 08, section 5): a template field name that two fields on the site share. The sync looks a
 * field up by name across the whole site and refuses a shared name, so it cannot read even a Conformant project until
 * the site is put right. A warning changes no class. Pure.
 */
import { CUSTOM_FIELDS } from '@/lib/jira/template';
import type { EstateReason } from './types';

export const DUPLICATE_FIELD_NAME = 'duplicate-field-name';

/** Null when the site's fields were not read: nothing can be said. In the template's order. */
export function siteWarnings(fields: ReadonlyArray<{ name: string }> | null): EstateReason[] {
  if (fields === null) return [];
  const out: EstateReason[] = [];
  for (const def of CUSTOM_FIELDS) {
    const n = fields.filter((f) => f.name === def.name).length;
    if (n > 1) out.push({ code: DUPLICATE_FIELD_NAME, text: `${n} fields are named exactly "${def.name}". The sync finds a field by name across the site and refuses a name that two fields share, so it cannot read even a Conformant project until only one is left.` });
  }
  return out;
}
