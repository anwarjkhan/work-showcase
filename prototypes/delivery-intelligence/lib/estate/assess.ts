/**
 * Compares what a scan read with template 0.3.0 and writes the result (work packet 08, sections 4 to 7): scores,
 * gaps, suggested maps, classes and site warnings. It is built on `score.ts`, `gaps.ts`, `classify.ts`, `usage.ts`
 * and `warnings.ts`, which are pure; this file only reads and writes rows.
 *
 * `assess` runs when a scan has read everything but usage, and its `write` runs in the transaction that completes the
 * scan. `reassess` works the same out again from the stored rows alone, after a person approves a map: no new scan.
 */
import { and, desc, eq, inArray, isNull, ne, notInArray, sql } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { TEMPLATE_VERSION } from '@/lib/jira/template';
import { classifyConfiguration, classifyProject, reasonRows, type Classed, type ConfigClassName } from './classify';
import { gapsOf, gapTargets, type Gap } from './gaps';
import { loadConfigurations, type LoadedConfiguration, type LoadedEstate } from './load';
import type { RawSite } from './raw';
import { scoreConfiguration, type ApprovedChoice, type Scored } from './score';
import { COUNT_MISMATCH, type Assess, type ScanRun, type Tx } from './scan';
import { CONFIG_DIMENSIONS, type ClassReason, type ConfigDimension, type EstateClass, type EstateReason } from './types';
import { isLowUsage, usagePlans, type UsagePlan } from './usage';
import { siteWarnings } from './warnings';

type Reader = Parameters<typeof loadConfigurations>[0];

interface ConfigPlan {
  loaded: LoadedConfiguration;
  scored: Scored;
  class: Classed<ConfigClassName>;
  gaps: Gap[];
}
interface Plan {
  loaded: LoadedEstate;
  configs: ConfigPlan[];
  /** What to count for each project that is in a configuration, by project id. */
  usage: Map<string, UsagePlan[]>;
  /** For each project, the usage fields that are present only because a person approved a map. */
  viaApproval: Map<string, Set<string>>;
  warnings: EstateReason[];
}

/** A usage field made present by an approved map has not been counted: the counts come from a scan (review of 08.6, b5). */
export const USAGE_NOT_MEASURED = 'usage-not-measured';

/** An approval whose candidate was never suggested for its item applies to nothing. It is said so, and the scan goes on. */
export const APPROVAL_NOT_APPLIED = 'approval-not-applied';
const ignoredWarning = (shortId: string, a: ApprovedChoice): EstateReason => ({
  code: APPROVAL_NOT_APPLIED,
  text: `The approved map of ${a.itemKind} "${a.templateItem}"${a.issueType === '' ? '' : ` for ${a.issueType}`} to "${a.candidate}" in configuration ${shortId} was not used: that name was never suggested for it. Approve one of the names suggested.`,
});

const batches = <T>(rows: readonly T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));

/** Reads the stored rows of one run and works out everything that can be known before the counts are in. */
async function planOf(db: Reader, run: ScanRun): Promise<Plan> {
  if (run.templateVersion !== TEMPLATE_VERSION) throw new Error(`Scan ${run.id} was made against template ${run.templateVersion}, and the scoring is for ${TEMPLATE_VERSION}. Scan again.`);
  const loaded = await loadConfigurations(db, run.id);
  const live = await db
    .select()
    .from(t.estateApprovedMap)
    .where(and(eq(t.estateApprovedMap.site, run.site), isNull(t.estateApprovedMap.lapsedAt)));
  const approvedOf = (fingerprint: string): ApprovedChoice[] => live.filter((a) => a.fingerprint === fingerprint);
  const [siteFields] = await db
    .select()
    .from(t.estateScheme)
    .where(and(eq(t.estateScheme.runId, run.id), eq(t.estateScheme.kind, 'site'), eq(t.estateScheme.externalId, 'fields')));
  const fields = (siteFields?.raw ?? null) as RawSite['fields'] | null;
  const customIds = new Map((fields ?? []).map((f) => [f.id, f.customId]));

  const configs: ConfigPlan[] = [];
  const usage = new Map<string, UsagePlan[]>();
  const viaApproval = new Map<string, Set<string>>();
  for (const loadedConfig of loaded.configurations) {
    const scored = scoreConfiguration(loadedConfig.resolved, approvedOf(loadedConfig.fingerprint));
    configs.push({ loaded: loadedConfig, scored, class: classifyConfiguration(scored), gaps: gapsOf(scored.findings) });
    const approvedFields = new Set(scored.suggestions.filter((s) => s.approved && s.itemKind === 'field' && s.match === 'similar').map((s) => s.templateItem));
    for (const p of loadedConfig.projects) {
      usage.set(p.projectId, usagePlans(scored, loadedConfig.resolved, p.sources, (id) => customIds.get(id)));
      viaApproval.set(p.projectId, approvedFields);
    }
  }
  return { loaded, configs, usage, viaApproval, warnings: [...siteWarnings(fields), ...configs.flatMap((c) => c.scored.ignoredApprovals.map((a) => ignoredWarning(c.loaded.shortId, a)))] };
}

export const assess: Assess = async (db, run) => {
  const plan = await planOf(db, run);
  return {
    usageOf: (projectId) => (plan.usage.get(projectId) ?? []).map(({ field, customId, issueTypeIds }) => ({ field, customId, issueTypeIds })),
    // Read again inside the transaction: the project list can have changed at the end of a full scan.
    write: async (tx) => {
      await persist(tx, run, { warnings: true, lapse: run.kind !== 'project' });
    },
  };
};

/**
 * Works the classes out again from the stored rows, after a map was approved or lapsed. Nothing is read from Jira and
 * no scan is started. Returns the number of projects of each class.
 */
export async function reassess(db: Pick<Database, 'transaction'>, runId: string): Promise<Record<EstateClass, number>> {
  return db.transaction(async (tx) => {
    const [run] = await tx.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
    if (!run) throw new Error(`There is no scan ${runId}.`);
    if (run.status !== 'complete') throw new Error(`Scan ${runId} is ${run.status}. Only a complete scan has classes to work out again.`);
    // The warnings are worked out again too: an approval made since the scan may name a candidate that applies to nothing.
    return persist(tx, run, { warnings: true, lapse: false });
  });
}

/** Writes configurations, scores, gaps, maps and classes of a run, replacing what an earlier call wrote. */
async function persist(tx: Tx, run: ScanRun, options: { warnings: boolean; lapse: boolean }): Promise<Record<EstateClass, number>> {
  const plan = await planOf(tx, run);
  const projects = await tx
    .select()
    .from(t.estateProject)
    .where(and(eq(t.estateProject.runId, run.id), isNull(t.estateProject.goneAt)));
  const units = await tx
    .select()
    .from(t.estateScanUnit)
    .where(and(eq(t.estateScanUnit.runId, run.id), eq(t.estateScanUnit.kind, 'counts'), eq(t.estateScanUnit.state, 'not-read')));
  const countReason = new Map(units.map((u) => [u.externalId, u.reason ?? '']));
  const counts = await tx.select().from(t.estateUsageCount).where(eq(t.estateUsageCount.runId, run.id));

  const configOf = new Map<string, ConfigPlan>();
  for (const c of plan.configs) for (const p of c.loaded.projects) configOf.set(p.projectId, c);
  const notRead = new Map(plan.loaded.notRead.map((n) => [n.projectId, n.parts]));

  // ---- classes of the projects
  const classes: Record<EstateClass, number> = { incompatible: 0, 'not-assessed': 0, remediable: 0, mappable: 0, conformant: 0 };
  const classOf = new Map<string, Classed>();
  const reasonsOf = new Map<string, EstateReason[]>();
  for (const p of projects) {
    const parts = notRead.get(p.projectId) ?? [];
    const dimensions = [...new Set(parts.flatMap((x) => x.dimensions))] as ConfigDimension[];
    const why = new Map<string, string>();
    for (const d of dimensions) why.set(`not-read:${d}`, parts.filter((x) => x.dimensions.includes(d)).map((x) => x.reason).join(' '));
    const reason = countReason.get(p.projectId);
    const classed = classifyProject({
      facts: p,
      scanAt: run.startedAt,
      config: configOf.get(p.projectId)?.class ?? null,
      notRead: dimensions,
      count: reason === undefined ? 'ok' : reason.startsWith(COUNT_MISMATCH) ? 'mismatch' : 'not-read',
    });
    if (reason !== undefined) {
      const code: ClassReason = classed.reasons.includes('count-mismatch') ? 'count-mismatch' : 'epic-count-not-read';
      if (classed.reasons.includes(code)) why.set(code, reason.replace(new RegExp(`^${COUNT_MISMATCH}: `), ''));
    }
    classOf.set(p.projectId, classed);
    reasonsOf.set(p.projectId, reasonRows(classed, why));
    classes[classed.class] += 1;
  }

  // ---- replace what an earlier call wrote
  await tx.delete(t.estateGap).where(eq(t.estateGap.runId, run.id));
  await tx.delete(t.estateConfiguration).where(eq(t.estateConfiguration.runId, run.id));

  const configRows = plan.configs.map((c) => ({ runId: run.id, fingerprint: c.loaded.fingerprint, shortId: c.loaded.shortId, resolved: c.loaded.resolved, class: c.class.class, reasons: reasonRows(c.class) }));
  for (const part of batches(configRows, 200)) await tx.insert(t.estateConfiguration).values(part);
  const links = plan.configs.flatMap((c) => c.loaded.projects.map((p) => ({ runId: run.id, projectId: p.projectId, fingerprint: c.loaded.fingerprint })));
  for (const part of batches(links, 2000)) await tx.insert(t.estateProjectConfiguration).values(part);

  const scores = plan.configs.flatMap((c) => CONFIG_DIMENSIONS.map((dimension) => ({ runId: run.id, fingerprint: c.loaded.fingerprint, dimension, total: c.scored.dimensions[dimension].total, items: c.scored.dimensions[dimension].items })));
  for (const part of batches(scores, 2000)) await tx.insert(t.estateDimensionScore).values(part);

  const maps = new Map<string, typeof t.estateSuggestedMap.$inferInsert>();
  for (const c of plan.configs)
    for (const s of c.scored.suggestions) {
      const row = { runId: run.id, fingerprint: c.loaded.fingerprint, itemKind: s.itemKind, issueType: s.issueType, templateItem: s.templateItem, candidate: s.candidate, match: s.match };
      maps.set(JSON.stringify([row.fingerprint, row.itemKind, row.issueType, row.templateItem, row.candidate]), row);
    }
  for (const part of batches([...maps.values()], 1000)) await tx.insert(t.estateSuggestedMap).values(part);

  // ---- gaps: configurations in the order of their fingerprints, then usage by project, so exports do not move about
  const gapRows: Array<typeof t.estateGap.$inferInsert> = [];
  const targetRows: Array<typeof t.estateGapTarget.$inferInsert> = [];
  for (const c of plan.configs)
    for (const g of c.gaps) {
      const position = gapRows.length;
      gapRows.push({ runId: run.id, position, fingerprint: c.loaded.fingerprint, projectId: null, dimension: g.dimension, kind: g.kind, item: g.item, issueTypes: g.issueTypes, found: g.found, action: g.action });
      for (const target of gapTargets(g.fix, c.loaded.projects)) targetRows.push({ runId: run.id, position, kind: target.kind, externalId: target.externalId, projectId: target.projectId });
    }
  for (const p of [...projects].sort((a, b) => (a.projectId < b.projectId ? -1 : a.projectId > b.projectId ? 1 : 0))) {
    const cls = classOf.get(p.projectId)!.class;
    // Usage is read only for a project that is neither set aside nor not assessed.
    if (cls === 'incompatible' || cls === 'not-assessed') continue;
    for (const u of plan.usage.get(p.projectId) ?? []) {
      const row = counts.find((x) => x.projectId === p.projectId && x.field === u.field);
      if (!row || !isLowUsage(row.filled, row.total)) continue;
      gapRows.push({
        runId: run.id,
        position: gapRows.length,
        fingerprint: null,
        projectId: p.projectId,
        dimension: 'usage',
        kind: 'low-usage',
        item: u.field,
        issueTypes: u.types,
        found: [`${row.filled} of ${row.total}`],
        action: `${u.field} is filled on ${row.filled} of ${row.total} issues it applies to, fewer than half. Ask the teams to use it, or check it is the field they mean.`,
      });
    }
  }
  for (const part of batches(gapRows, 1000)) await tx.insert(t.estateGap).values(part);
  for (const part of batches(targetRows, 2000)) await tx.insert(t.estateGapTarget).values(part);

  // ---- the projects
  const groups = new Map<string, { cls: EstateClass; reasons: EstateReason[]; ids: string[] }>();
  for (const p of projects) {
    const cls = classOf.get(p.projectId)!.class;
    const reasons = reasonsOf.get(p.projectId)!;
    const key = JSON.stringify([cls, reasons]);
    const group = groups.get(key) ?? { cls, reasons, ids: [] };
    group.ids.push(p.projectId);
    groups.set(key, group);
  }
  for (const g of groups.values())
    for (const ids of batches(g.ids, 2000)) await tx.update(t.estateProject).set({ class: g.cls, reasons: g.reasons }).where(and(eq(t.estateProject.runId, run.id), inArray(t.estateProject.projectId, ids)));

  // A field an approval made present has no count until the next scan. Say so, by field, with the projects it touches.
  const unmeasured = new Map<string, number>();
  for (const p of projects) {
    const cls = classOf.get(p.projectId)!.class;
    if (cls === 'incompatible' || cls === 'not-assessed') continue;
    for (const u of plan.usage.get(p.projectId) ?? [])
      if (plan.viaApproval.get(p.projectId)?.has(u.field) && !counts.some((x) => x.projectId === p.projectId && x.field === u.field)) unmeasured.set(u.field, (unmeasured.get(u.field) ?? 0) + 1);
  }
  const unmeasuredWarnings: EstateReason[] = [...unmeasured].map(([field, n]) => ({
    code: USAGE_NOT_MEASURED,
    text: `The usage of "${field}" has not been counted in ${n} project${n === 1 ? '' : 's'}: it is present only because a person approved a map, and counts come from a scan. Scan again to measure it.`,
  }));
  if (options.warnings) await tx.update(t.estateScanRun).set({ warnings: [...plan.warnings, ...unmeasuredWarnings] }).where(eq(t.estateScanRun.id, run.id));
  // A map is tied to the configuration it was approved for. Where that fingerprint is no longer in the scan, it has changed.
  if (options.lapse) {
    const live = plan.configs.map((c) => c.loaded.fingerprint);
    const a = t.estateApprovedMap;
    const missing = await tx
      .selectDistinct({ fingerprint: a.fingerprint })
      .from(a)
      .where(and(eq(a.site, run.site), isNull(a.lapsedAt), live.length > 0 ? notInArray(a.fingerprint, live) : undefined));
    // Not reading a configuration is not changing it. A map lapses only when every project that last had its
    // fingerprint was read again and has another one now. A project not read, gone, unlisted or late keeps it.
    const linked = new Set(plan.configs.flatMap((c) => c.loaded.projects.map((p) => p.projectId)));
    const lapsed: string[] = [];
    for (const { fingerprint } of missing) {
      const last = await tx
        .select({ id: t.estateScanRun.id })
        .from(t.estateProjectConfiguration)
        .innerJoin(t.estateScanRun, eq(t.estateScanRun.id, t.estateProjectConfiguration.runId))
        .where(and(eq(t.estateScanRun.site, run.site), ne(t.estateScanRun.id, run.id), eq(t.estateProjectConfiguration.fingerprint, fingerprint)))
        .orderBy(desc(t.estateScanRun.startedAt), desc(t.estateScanRun.id))
        .limit(1);
      // No earlier scan shows who had it, so nothing says it was only not read.
      if (last.length === 0) {
        lapsed.push(fingerprint);
        continue;
      }
      const had = await tx
        .select({ projectId: t.estateProjectConfiguration.projectId })
        .from(t.estateProjectConfiguration)
        .where(and(eq(t.estateProjectConfiguration.runId, last[0]!.id), eq(t.estateProjectConfiguration.fingerprint, fingerprint)));
      if (had.every((p) => linked.has(p.projectId))) lapsed.push(fingerprint);
    }
    if (lapsed.length > 0) await tx.update(a).set({ lapsedAt: sql`now()` }).where(and(eq(a.site, run.site), isNull(a.lapsedAt), inArray(a.fingerprint, lapsed)));
  }
  return classes;
}
