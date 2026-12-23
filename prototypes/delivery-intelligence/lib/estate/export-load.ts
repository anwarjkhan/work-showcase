/**
 * Reads what the exports need from the tables of one scan. For the command line and tests; the static app builds an
 * `ExportAssessment` from its own data and never imports this file, which needs the database.
 */
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import type { ExportAssessment } from './export';
import { CHANGE_KINDS, type ChangeKind } from './types';

export async function loadExportAssessment(db: Pick<Database, 'select'>, runId: string): Promise<ExportAssessment> {
  const [run] = await db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
  if (!run) throw new Error(`There is no scan ${runId}.`);
  const projects = await db.select().from(t.estateProject).where(and(eq(t.estateProject.runId, runId), isNull(t.estateProject.goneAt)));
  const links = await db.select().from(t.estateProjectConfiguration).where(eq(t.estateProjectConfiguration.runId, runId));
  const configs = await db.select().from(t.estateConfiguration).where(eq(t.estateConfiguration.runId, runId));
  const gaps = await db.select().from(t.estateGap).where(eq(t.estateGap.runId, runId)).orderBy(t.estateGap.position);
  const targets = await db.select().from(t.estateGapTarget).where(eq(t.estateGapTarget.runId, runId));
  const named = await db.select().from(t.estateScheme).where(and(eq(t.estateScheme.runId, runId), isNotNull(t.estateScheme.name)));
  const fingerprintOf = new Map(links.map((l) => [l.projectId, l.fingerprint]));
  return {
    projects: projects.map((p) => {
      if (p.class === null) throw new Error(`Project ${p.key} of scan ${runId} has no class: the scan was not assessed.`);
      return { id: p.projectId, key: p.key, name: p.name, class: p.class, fingerprint: fingerprintOf.get(p.projectId) ?? null };
    }),
    configurations: configs.map((c) => {
      if (c.class === null) throw new Error(`Configuration ${c.shortId} of scan ${runId} has no class: the scan was not assessed.`);
      return { fingerprint: c.fingerprint, shortId: c.shortId, class: c.class };
    }),
    gaps: gaps.map((g) => ({ position: g.position, fingerprint: g.fingerprint, projectId: g.projectId, dimension: g.dimension, kind: g.kind, item: g.item, issueTypes: g.issueTypes, found: g.found, action: g.action })),
    targets: targets.map((x) => ({ position: x.position, kind: x.kind, externalId: x.externalId, projectId: x.projectId })),
    warnings: run.warnings.map((w) => ({ code: w.code, text: w.text })),
    thingNames: named.filter((n) => (CHANGE_KINDS as readonly string[]).includes(n.kind)).map((n) => ({ kind: n.kind as ChangeKind, externalId: n.externalId, name: n.name! })),
  };
}
