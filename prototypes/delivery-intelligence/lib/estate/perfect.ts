/**
 * A resolved configuration made straight from the template, for tests of the scoring: every issue type, workflow,
 * field and link type exactly as template 0.3.0 gives it. A test changes a copy, so each case is one change.
 */
import { CUSTOM_FIELDS, FIELD_KIND_SCHEMA, ISSUE_TYPES, LINK_TYPES, WORKFLOWS } from '@/lib/jira/template';
import type { ResolvedConfig } from './resolve';

export function perfectConfig(): ResolvedConfig {
  const nameOf = (id: string) => ISSUE_TYPES.find((t) => t.id === id)!.name;
  return {
    style: 'company',
    issueTypes: ISSUE_TYPES.map((t) => ({ name: t.name, level: t.level })),
    workflows: ISSUE_TYPES.map((t) => {
      const w = WORKFLOWS.find((x) => x.issueTypes.includes(t.id))!;
      return {
        issueType: t.name,
        statuses: w.statuses.map((s) => ({ name: s.name, category: s.category })),
        transitions: w.transitions.map((x) => ({ from: x.from, to: x.to, global: false })),
      };
    }),
    fields: CUSTOM_FIELDS.map((f) => ({
      name: f.name,
      kind: FIELD_KIND_SCHEMA[f.kind][0]!,
      contexts: f.on.map((id) => ({ issueType: nameOf(id), options: f.options ? [...f.options] : null })),
      schemeTypes: null,
      // Fields written by people are on the create and edit screens; the rest on none.
      screenTypes: f.writer === 'people' ? f.on.map(nameOf) : [],
    })),
    linkTypes: LINK_TYPES.map((l) => ({ name: l.name, inward: l.inward, outward: l.outward })),
  };
}
