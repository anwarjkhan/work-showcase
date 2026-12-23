/**
 * Reads what the estate screen shows from the tables of one scan (work packet 08, task 08.8). For tests and the command
 * line; the static app reads a stored `EstateView` (`stored-view.ts`) and never imports this file, which needs the database.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { loadExportAssessment } from './export-load';
import { listSuggestions } from './maps';
import { CONFIG_DIMENSIONS } from './types';
import { USAGE_FIELDS } from './usage';
import type { EstateView, ViewConfiguration, ViewProject, ViewScore } from './view';

export async function loadEstateView(db: Pick<Database, 'select'>, runId: string): Promise<EstateView> {
  const [run] = await db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
  if (!run) throw new Error(`There is no scan ${runId}.`);
  const base = await loadExportAssessment(db, runId);
  const projectRows = await db.select().from(t.estateProject).where(and(eq(t.estateProject.runId, runId), isNull(t.estateProject.goneAt)));
  const configRows = await db.select().from(t.estateConfiguration).where(eq(t.estateConfiguration.runId, runId));
  const scores = await db.select().from(t.estateDimensionScore).where(eq(t.estateDimensionScore.runId, runId));
  const suggestions = await listSuggestions(db, runId);
  const counts = await db.select().from(t.estateUsageCount).where(eq(t.estateUsageCount.runId, runId));

  const projectRow = new Map(projectRows.map((p) => [p.projectId, p]));
  const projects = base.projects.map((p): ViewProject => ({ ...p, silo: projectRow.get(p.id)?.silo ?? null, reasons: projectRow.get(p.id)?.reasons ?? [] }));
  const configurations = base.configurations.map((c): ViewConfiguration => {
    const row = configRows.find((r) => r.fingerprint === c.fingerprint);
    const dimensions = Object.fromEntries(
      CONFIG_DIMENSIONS.map((d): [string, ViewScore] => {
        const s = scores.find((x) => x.fingerprint === c.fingerprint && x.dimension === d);
        return [d, { total: s?.total ?? null, items: s?.items ?? null }];
      }),
    ) as ViewConfiguration['dimensions'];
    return { ...c, reasons: row?.reasons ?? [], dimensions };
  });
  const by = <T,>(key: (x: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  // Rows come back from the database in no fixed order. Sorted, so the stored sample view is the same on every run.
  return {
    ...base,
    runId,
    targets: [...base.targets].sort(by((x) => `${String(x.position).padStart(8, '0')}|${x.kind}|${x.externalId}|${x.projectId}`)),
    thingNames: [...(base.thingNames ?? [])].sort(by((x) => `${x.kind}|${x.externalId}`)),
    scan: { kind: run.kind, startedAt: run.startedAt, finishedAt: run.finishedAt, templateVersion: run.templateVersion },
    projects: [...projects].sort(by((p) => `${p.key}|${p.id}`)),
    configurations: [...configurations].sort(by((c) => c.shortId)),
    usage: counts.map((c) => ({ projectId: c.projectId, field: c.field, filled: c.filled, total: c.total })).sort(by((c) => `${c.projectId}|${c.field}`)),
    usageFields: USAGE_FIELDS.map((f) => f.name),
    suggestions: suggestions.map((s) => ({
      fingerprint: s.fingerprint,
      itemKind: s.itemKind,
      issueType: s.issueType,
      templateItem: s.templateItem,
      candidate: s.candidate,
      match: s.match,
      state: s.state,
      approvalId: s.approvalId,
      approvedBy: s.approvedBy,
      approvedAt: s.approvedAt,
    })),
  };
}
