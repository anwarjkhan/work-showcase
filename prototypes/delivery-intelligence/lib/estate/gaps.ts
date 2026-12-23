/**
 * From findings to gaps and to the things an admin must change (work packet 08, sections 6 and 10).
 * One problem is one gap, however many issue types share it. Pure.
 */
import type { ConfigSources } from './resolve';
import type { Finding, Fix } from './score';
import { CONFIG_DIMENSIONS, type ChangeKind, type ConfigDimension, type GapKind } from './types';
import { ISSUE_TYPES } from '@/lib/jira/template';

export interface Gap {
  dimension: ConfigDimension;
  kind: Exclude<GapKind, 'low-usage'>;
  item: string;
  /** The template's names, in the template's order. */
  issueTypes: string[];
  found: string[];
  action: string;
  fix: Fix;
}

const typeOrder = (name: string) => ISSUE_TYPES.findIndex((t) => t.name === name);

/** Findings with one dimension, kind, item and problem become one gap. Order: dimension, then the order they were found in. */
export function gapsOf(findings: readonly Finding[]): Gap[] {
  const groups = new Map<string, Gap>();
  for (const f of findings) {
    const key = JSON.stringify([f.dimension, f.kind, f.item, f.problem]);
    const gap = groups.get(key);
    if (!gap) {
      groups.set(key, { dimension: f.dimension, kind: f.kind, item: f.item, issueTypes: [...f.types], found: [...f.found], action: f.action, fix: f.fix });
      continue;
    }
    gap.issueTypes = [...new Set([...gap.issueTypes, ...f.types])];
    gap.found = [...new Set([...gap.found, ...f.found])];
    if (gap.fix.change === 'screen' && f.fix.change === 'screen') gap.fix = { change: 'screen', siteTypes: [...new Set([...gap.fix.siteTypes, ...f.fix.siteTypes])] };
  }
  const gaps = [...groups.values()];
  for (const g of gaps) g.issueTypes.sort((a, b) => typeOrder(a) - typeOrder(b));
  // Stable: the sort keeps the order they were found in within a dimension.
  return gaps.map((g, i) => ({ g, i })).sort((a, b) => CONFIG_DIMENSIONS.indexOf(a.g.dimension) - CONFIG_DIMENSIONS.indexOf(b.g.dimension) || a.i - b.i).map((x) => x.g);
}

export interface Target {
  kind: ChangeKind;
  /** Jira's id for it, `default` for the Default Workflow Scheme, `site` for the site. */
  externalId: string;
}

/** What one project must have changed for a gap. Nothing when a map is enough. */
export function targetsOf(fix: Fix, sources: ConfigSources): Target[] {
  switch (fix.change) {
    case 'none':
      return [];
    case 'site':
      return [{ kind: 'site', externalId: 'site' }];
    case 'issue-type-scheme':
    case 'workflow-scheme':
    case 'field-scheme':
      return [{ kind: fix.change, externalId: sources.schemes[fix.change] }];
    case 'field-context': {
      const field = sources.fields[fix.field]!;
      // The contexts this project uses, or the field itself when it has none.
      return field.contextIds.length > 0 ? field.contextIds.map((id) => ({ kind: 'field-context' as const, externalId: id })) : [{ kind: 'field', externalId: field.fieldId }];
    }
    case 'screen': {
      const out: Target[] = [];
      for (const name of fix.siteTypes) {
        const screen = sources.issueTypes.find((x) => x.name === name)?.editScreenId;
        if (screen) out.push({ kind: 'screen', externalId: screen });
      }
      return out;
    }
  }
}

/** The targets of a gap for every project of its configuration, one row each. */
export function gapTargets(fix: Fix, projects: ReadonlyArray<{ projectId: string; sources: ConfigSources }>): Array<Target & { projectId: string }> {
  const seen = new Set<string>();
  const out: Array<Target & { projectId: string }> = [];
  for (const p of projects) {
    for (const t of targetsOf(fix, p.sources)) {
      const key = JSON.stringify([t.kind, t.externalId, p.projectId]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...t, projectId: p.projectId });
    }
  }
  return out;
}
