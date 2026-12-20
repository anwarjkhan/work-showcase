import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import { DELIVERY_PORTFOLIOS } from '@/lib/data/synthetic/catalogue';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { applyPortfolioAssignments } from '@/lib/db/upsert';
import type { PortfolioFeed } from './feed';
import { validate, type ImportError, type Finding } from './validate';

const source = 'portfolio-csv';
const requestId = (ref: string) => 'pts-' + ref;
const nodeId = (ref: string) => 'pts-node-' + ref;
const linkKey = (v: { irId: string; targetType: string; targetRef: string }) => JSON.stringify([v.irId, v.targetType, v.targetRef]);
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Batch = ReturnType<typeof validate>;
type Options = { now: string | Date | (() => Date | string | number); confirmDeletions?: string };

function* batches<T>(values: T[]) {
  for (let i = 0; i < values.length; i += 500) yield values.slice(i, i + 500);
}

/** Serialise the order check and writes, including the run record, for this single feed. */
export async function importExtract(db: Database, feed: PortfolioFeed, options: Options) {
  const clock = () => new Date(typeof options.now === 'function' ? options.now() : options.now).toISOString();
  const startedAt = clock();
  const result = await feed.read();
  const runId = randomUUID();
  const errors: ImportError[] = [];
  const findings: Finding[] = [];
  const counts: Record<string, number> = {};
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(727202)`);
    const extract = result.ok ? result.extract : null;
    const extractId = extract?.extractId ?? null;
    async function finish(status: 'succeeded' | 'rejected' | 'paused', problem?: ImportError) {
      if (problem) errors.push(problem);
      const recordCount = status === 'succeeded' ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;
      await tx
        .insert(t.syncRun)
        .values({
          id: runId,
          startedAt,
          finishedAt: clock(),
          source,
          mode: 'import',
          system: 'portfolio-system',
          status,
          extractId,
          asOf: extract?.asOf,
          counts,
          recordCount,
          errors,
          findings,
        });
      return { runId, extractId, status, counts, errors, findings };
    }
    if (!result.ok) return finish('rejected', { code: result.code, message: result.message, details: result.details });
    const { asOf, files, notes } = result.extract;
    const succeeded = and(eq(t.syncRun.source, source), eq(t.syncRun.status, 'succeeded'));
    const [duplicate] = await tx
      .select({ id: t.syncRun.id })
      .from(t.syncRun)
      .where(and(succeeded, eq(t.syncRun.extractId, result.extract.extractId)))
      .limit(1);
    if (duplicate) return finish('rejected', { code: 'duplicate', message: 'This extract has already been loaded.' });
    const [last] = await tx.select({ asOf: t.syncRun.asOf }).from(t.syncRun).where(succeeded).orderBy(desc(t.syncRun.asOf)).limit(1);
    if (last?.asOf && Date.parse(last.asOf) > Date.parse(asOf))
      return finish('rejected', { code: 'order', message: 'This extract predates the last successful load.' });
    for (const message of notes) findings.push({ code: 'unknown-column', message });
    const people = new Map(
      (await tx.select({ id: t.person.id, email: t.person.email }).from(t.person).where(isNull(t.person.deletedAt))).flatMap((p) =>
        p.email ? [[p.email, p.id] as const] : [],
      ),
    );
    const data = validate(result.extract, people, errors, findings);
    for (const [key, file] of Object.entries(files)) if (file) counts[key] = file.rows.length;
    for (const batch of batches(data.raw)) {
      await tx
        .insert(t.portfolioImport)
        .values(
          batch.map((r) => ({
            extractId: result.extract.extractId,
            syncRunId: runId,
            file: r.file,
            rowNumber: r.rowNumber,
            row: r.row,
            error: r.errors.length ? r.errors : null,
          })),
        );
    }
    const removed = await deletionPlan(tx, data, !!files.portfolio_nodes);
    for (const change of removed.pauses) findings.push(change);
    if (removed.pauses.length && options.confirmDeletions !== extractId) return finish('paused');
    await writeSnapshot(tx, data, removed, people, result.extract.extractId, startedAt);
    await applyPortfolioAssignments(tx);
    return finish('succeeded');
  });
}

async function deletionPlan(tx: Tx, data: Batch, hasNodes: boolean) {
  const pauses: Finding[] = [];
  function missing<T>(file: string, previous: T[], current: Set<string>, key: (r: T) => string) {
    const deleted = previous.filter((r) => !current.has(key(r)));
    if (deleted.length > previous.length * PORTFOLIO_FEED.maxDeletionShare)
      pauses.push({ code: 'deletion-threshold', message: file + ' would lose more than 10% of its records.', refs: deleted.map(key) });
    return deleted;
  }
  const requests = await tx
    .select({ id: t.investmentRequest.id, ref: t.investmentRequest.ref })
    .from(t.investmentRequest)
    .where(and(eq(t.investmentRequest.source, source), isNull(t.investmentRequest.deletedAt)));
  const links = await tx
    .select()
    .from(t.investmentRequestLink)
    .where(and(eq(t.investmentRequestLink.source, source), isNull(t.investmentRequestLink.deletedAt)));
  const nodes = hasNodes
    ? await tx
        .select({ id: t.pmNode.id, ref: t.pmNode.ref })
        .from(t.pmNode)
        .where(and(eq(t.pmNode.source, source), isNull(t.pmNode.deletedAt)))
    : [];
  const jiraNodes = new Map(
    (
      await tx
        .select({ id: t.pmNode.id, ref: t.pmNode.ref })
        .from(t.pmNode)
        .where(and(eq(t.pmNode.source, 'jira'), isNull(t.pmNode.deletedAt)))
    ).map((n) => [n.ref, n.id]),
  );
  return {
    pauses,
    jiraNodes,
    requests: missing('investment_requests', requests, new Set(data.requests.map((v) => v.irRef)), (v) => v.ref),
    links: missing('investment_request_links', links, new Set(data.links.map((v) => linkKey({ ...v, irId: requestId(v.irRef) }))), linkKey),
    nodes: missing(
      'portfolio_nodes',
      nodes,
      new Set(data.nodes.filter((v) => !jiraNodes.has(v.nodeRef)).map((v) => v.nodeRef)),
      (v) => v.ref,
    ),
  };
}

async function writeSnapshot(
  tx: Tx,
  data: Batch,
  removed: Awaited<ReturnType<typeof deletionPlan>>,
  people: Map<string, string>,
  extractId: string,
  syncedAt: string,
) {
  const { investmentRequest: ir, pmNode: node, investmentRequestLink: link, reportedStatus: status } = t;
  const tombstone = { deletedAt: syncedAt, syncedAt };
  for (const batch of batches(removed.requests))
    await tx
      .update(ir)
      .set(tombstone)
      .where(
        inArray(
          ir.id,
          batch.map((r) => r.id),
        ),
      );
  for (const batch of batches(removed.nodes))
    await tx
      .update(node)
      .set(tombstone)
      .where(
        inArray(
          node.id,
          batch.map((r) => r.id),
        ),
      );
  for (const l of removed.links)
    await tx
      .update(link)
      .set(tombstone)
      .where(and(eq(link.irId, l.irId), eq(link.targetType, l.targetType), eq(link.targetRef, l.targetRef)));
  const portfolioId = PORTFOLIO_FEED.defaultPortfolioId;
  // A first CSV load can precede the Jira backfill in a fresh sample database.
  const sample = DELIVERY_PORTFOLIOS.find((p) => p.id === portfolioId);
  if (sample && data.requests.length)
    await tx
      .insert(t.portfolio)
      .values({ ...sample, source, position: 0, syncedAt })
      .onConflictDoNothing();
  const live = { deletedAt: null, syncedAt, source } as const;
  for (const [position, v] of data.requests.entries()) {
    const { irRef, title, objective, ownerEmail, activityRisk, route, theme, status, approvedOn } = v;
    const fields = {
      ...live,
      portfolioId,
      position,
      title,
      objective: objective ?? '',
      ownerId: people.get(ownerEmail) ?? null,
      activityRisk,
      route,
      theme,
      status,
      approvedOn,
    };
    await tx
      .insert(ir)
      .values({ ...fields, id: requestId(irRef), ref: irRef })
      .onConflictDoUpdate({ target: ir.id, set: fields, setWhere: eq(ir.source, source) });
  }
  // Validation topologically orders nodes so the parent FK exists on the first load.
  for (const [position, v] of data.nodes.entries()) {
    if (removed.jiraNodes.has(v.nodeRef)) continue;
    const parentId = v.parentRef ? (removed.jiraNodes.get(v.parentRef) ?? nodeId(v.parentRef)) : null;
    const fields = {
      ...live,
      position,
      title: v.name,
      level: v.level,
      parentId,
      ownerId: people.get(v.ownerEmail) ?? null,
      plannedStart: v.plannedStart,
      plannedEnd: v.plannedEnd,
    };
    await tx
      .insert(node)
      .values({ ...fields, id: nodeId(v.nodeRef), ref: v.nodeRef })
      .onConflictDoUpdate({ target: node.id, set: fields, setWhere: eq(node.source, source) });
  }
  for (const rows of batches(data.links)) {
    await tx
      .insert(link)
      .values(rows.map((v) => ({ ...live, irId: requestId(v.irRef), targetRef: v.targetRef, targetType: v.targetType })))
      .onConflictDoUpdate({ target: [link.irId, link.targetType, link.targetRef], set: live });
  }
  for (const rows of batches(data.history)) {
    await tx
      .insert(status)
      .values(rows.map((v) => ({ ...v, commentary: v.commentary ?? '', extractId, reportedById: people.get(v.reportedByEmail) ?? null })))
      .onConflictDoUpdate({
        target: [status.targetType, status.targetRef, status.periodEnd],
        setWhere: sql`excluded.reported_at > ${status.reportedAt}`,
        set: {
          rag: sql`excluded.rag`,
          commentary: sql`excluded.commentary`,
          forecastEnd: sql`excluded.forecast_end`,
          reportedById: sql`excluded.reported_by_id`,
          reportedByEmail: sql`excluded.reported_by_email`,
          reportedAt: sql`excluded.reported_at`,
          extractId,
        },
      });
  }
}
