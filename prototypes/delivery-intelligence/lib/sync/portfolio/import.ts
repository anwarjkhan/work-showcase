import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import { DELIVERY_PORTFOLIOS } from '@/lib/data/synthetic/catalogue';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { applyPortfolioAssignments } from '@/lib/db/upsert';
import { takeWriterLock, tryFeedLock } from '../locks';
import type { PortfolioExtract, PortfolioFeed } from './feed';
import { DEPENDENT_FAILURES, linkKey, requestId, validate, type Finding, type ImportError } from './validate';

const source = 'portfolio-csv';
const nodeId = (ref: string) => 'pts-node-' + ref;
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type Batch = ReturnType<typeof validate>;
type LoadedLink = typeof t.investmentRequestLink.$inferSelect;
interface Options {
  now: string | Date | (() => Date | string | number);
  /** The id of an extract whose last run paused. Exactly the records that run lists may go. */
  confirmDeletions?: string;
}
const isDeletion = (f: Finding) => f.code === 'deletions' || f.code === 'deletion-threshold';

function* batches<T>(values: T[]) {
  for (let i = 0; i < values.length; i += 500) yield values.slice(i, i + 500);
}

interface ImportResult {
  runId: string;
  extractId: string | null;
  /** `refused` is returned, never stored: another import of this feed is running, so nothing was read or written. */
  status: 'succeeded' | 'rejected' | 'paused' | 'failed' | 'refused';
  counts: Record<string, number>;
  errors: ImportError[];
  findings: Finding[];
}

/** Serialise the order check and writes, including the run record, for this single feed. */
export async function importExtract(db: Database, feed: PortfolioFeed, options: Options): Promise<ImportResult> {
  const clock = () => new Date(typeof options.now === 'function' ? options.now() : options.now).toISOString();
  const startedAt = clock();
  const result = await feed.read();
  const extract = result.ok ? result.extract : null;
  const run: ImportResult = {
    runId: randomUUID(),
    extractId: extract?.extractId ?? null,
    status: 'succeeded',
    counts: {},
    errors: [],
    findings: [],
  };
  let unexpected: { error: unknown } | undefined;
  await db.transaction(async (tx) => {
    // The first statement: a second import of the same feed does not wait, it is refused.
    if (!(await tryFeedLock(tx, feed.kind))) {
      run.status = 'refused';
      return;
    }
    await takeWriterLock(tx);
    // A savepoint keeps the run record even if a write fails, as in the Jira run.
    try {
      await tx.transaction(async (inner) => {
        if (result.ok) return load(inner, result.extract, options.confirmDeletions, startedAt, run);
        run.status = 'rejected';
        run.errors.push({ code: result.code, message: result.message, details: result.details });
      });
    } catch (error) {
      unexpected = { error };
      run.status = 'failed';
      run.counts = {};
      // The message of a database error holds the statement and its values.
      run.errors = [{ code: error instanceof Error ? error.constructor.name : 'Error', message: 'unexpected error' }];
    }
    const { runId, extractId, status, counts, errors, findings } = run;
    await tx
      .insert(t.syncRun)
      .values({
        id: runId,
        startedAt,
        finishedAt: clock(),
        source,
        mode: 'import',
        system: 'portfolio-system',
        status: status as Exclude<typeof status, 'refused'>,
        extractId,
        asOf: extract?.asOf,
        counts,
        // Loaded rows only: a name with a dot counts something else.
        recordCount: Object.entries(counts).reduce((total, [k, v]) => total + (k.includes('.') ? 0 : v), 0),
        errors,
        findings,
      });
  });
  if (unexpected) throw unexpected.error;
  return run;
}

/** Checks and writes one extract. It sets the status on `run`; anything but `succeeded` leaves core as it was. */
async function load(tx: Tx, extract: PortfolioExtract, confirmDeletions: string | undefined, startedAt: string, run: ImportResult) {
  const { extractId, asOf, files, notes } = extract;
  const { errors, findings, counts } = run;
  function reject(code: string, message: string) {
    run.status = 'rejected';
    errors.unshift({ code, message });
  }
  const succeeded = and(eq(t.syncRun.source, source), eq(t.syncRun.status, 'succeeded'));
  const [duplicate] = await tx
    .select({ id: t.syncRun.id })
    .from(t.syncRun)
    .where(and(succeeded, eq(t.syncRun.extractId, extractId)))
    .limit(1);
  if (duplicate) return reject('duplicate', 'This extract has already been loaded.');
  const [last] = await tx.select({ asOf: t.syncRun.asOf }).from(t.syncRun).where(succeeded).orderBy(desc(t.syncRun.asOf)).limit(1);
  if (last?.asOf && Date.parse(last.asOf) > Date.parse(asOf)) return reject('order', 'This extract predates the last successful load.');
  for (const message of notes) findings.push({ code: 'unknown-column', message });
  const people = new Map(
    (await tx.select({ id: t.person.id, email: t.person.email }).from(t.person).where(isNull(t.person.deletedAt))).flatMap((p) =>
      p.email ? [[p.email, p.id] as const] : [],
    ),
  );
  const loadedLinks = await tx
    .select()
    .from(t.investmentRequestLink)
    .where(and(eq(t.investmentRequestLink.source, source), isNull(t.investmentRequestLink.deletedAt)));
  const data = validate(extract, people, errors, findings, loadedLinks);
  const taken = await syntheticRefs(tx, data);
  if (taken.length)
    return reject(
      'synthetic-conflict',
      'The synthetic demo already uses ' + taken.join(', ') + '. Use a separate migrated database for imports.',
    );
  for (const batch of batches(data.raw)) {
    await tx
      .insert(t.portfolioImport)
      .values(
        batch.map((r) => ({
          extractId,
          syncRunId: run.runId,
          file: r.file,
          rowNumber: r.rowNumber,
          row: r.row,
          error: r.errors.length ? r.errors : null,
        })),
      );
  }
  const unusable = rejectedFiles(data);
  if (unusable.length)
    return reject(
      'rejected-rows',
      `Too many rows failed their checks: ${unusable.join(', ')}. Nothing was loaded. Correct the extract and import it again.`,
    );
  const reviewed = confirmDeletions === extractId ? await pausedFindings(tx, extractId) : undefined;
  const plan = await deletionPlan(tx, data, loadedLinks, !!files.portfolio_nodes, reviewed);
  findings.push(...plan.findings);
  if (plan.pause) {
    run.status = 'paused';
    return;
  }
  await writeSnapshot(tx, data, plan, people, extractId, startedAt);
  await applyPortfolioAssignments(tx);
  const loaded = {
    investment_requests: data.requests,
    investment_request_links: data.links,
    reported_status: data.history,
    portfolio_nodes: data.nodes.filter((v) => !plan.jiraNodes.has(v.nodeRef)),
  };
  for (const [key, file] of Object.entries(files)) {
    if (!file) continue;
    counts[key] = loaded[key as keyof typeof loaded].length;
    const skipped = file.rows.length - counts[key];
    if (skipped) counts['skipped.' + key] = skipped;
  }
}

/**
 * The files with too many rejected rows to trust the rest, in words. A few bad rows only keep their old records.
 * A row that fails only because another row failed (a child of a bad node, a link to a bad request) is left out
 * and says why, but it is not a bad row: one bad cell must not reject a file of good rows.
 */
function rejectedFiles(data: Batch) {
  const { maxRejectedShare, maxRejectedRows } = PORTFOLIO_FEED;
  const result: string[] = [];
  for (const file of new Set(data.raw.map((r) => r.file))) {
    const rows = data.raw.filter((r) => r.file === file);
    const bad = rows.filter((r) => r.errors.some((e) => !DEPENDENT_FAILURES.has(e.code))).length;
    if (bad === rows.length || (bad > maxRejectedRows && bad > rows.length * maxRejectedShare))
      result.push(`${bad} of ${rows.length} in ${file}`);
  }
  return result;
}

/** A ref is unique over every source and over deleted requests, so the two books cannot share one. */
async function syntheticRefs(tx: Tx, data: Batch) {
  const requests = new Set(data.requests.map((v) => v.irRef));
  const nodes = new Set(data.nodes.map((v) => v.nodeRef));
  const ir = await tx.select({ ref: t.investmentRequest.ref }).from(t.investmentRequest).where(ne(t.investmentRequest.source, source));
  const pm = await tx
    .select({ ref: t.pmNode.ref })
    .from(t.pmNode)
    .where(and(eq(t.pmNode.source, 'synthetic'), isNull(t.pmNode.deletedAt)));
  return [...ir.filter((v) => requests.has(v.ref)), ...pm.filter((v) => nodes.has(v.ref))].map((v) => v.ref).sort();
}

/** What the newest paused run of this extract listed. Undefined when none paused, and then nothing is confirmed. */
async function pausedFindings(tx: Tx, extractId: string) {
  const [paused] = await tx
    .select({ findings: t.syncRun.findings })
    .from(t.syncRun)
    .where(and(eq(t.syncRun.source, source), eq(t.syncRun.status, 'paused'), eq(t.syncRun.extractId, extractId)))
    .orderBy(desc(t.syncRun.startedAt), desc(t.syncRun.finishedAt))
    .limit(1);
  return paused?.findings as Finding[] | undefined;
}

/**
 * The records that leave core. A record whose row was rejected is still in the file, so it stays. A row
 * without a readable ref could stand for any record, so then nothing leaves because of that file.
 */
async function deletionPlan(tx: Tx, data: Batch, loadedLinks: LoadedLink[], hasNodes: boolean, reviewed: Finding[] | undefined) {
  const findings: Finding[] = [];
  const listings: Finding[] = [];
  let pause = false;
  function missing<T>(
    file: 'investment_requests' | 'investment_request_links' | 'portfolio_nodes',
    previous: T[],
    written: Set<string>,
    key: (r: T) => string,
    superseded: (r: T) => boolean = () => false,
  ) {
    const { present, unreadable } = data.refs[file];
    const deleted = previous.filter((r) => superseded(r) || (!unreadable.length && !present.has(key(r))));
    const gone = new Set(deleted);
    const kept = previous.filter((r) => !gone.has(r) && present.has(key(r)) && !written.has(key(r))).map(key);
    if (unreadable.length)
      findings.push({
        code: 'deletions-skipped',
        file,
        message: `Nothing was deleted because of ${file}.csv: the ref cannot be read on line ${unreadable.join(', ')}.`,
      });
    if (kept.length)
      findings.push({ code: 'kept-rejected', file, message: `Records of ${file}.csv stay as they were because their rows were rejected.`, refs: kept });
    const large = deleted.length > previous.length * PORTFOLIO_FEED.maxDeletionShare;
    if (deleted.length)
      listings.push({
        code: large ? 'deletion-threshold' : 'deletions',
        file,
        message: large ? file + ' would lose more than 10% of its records.' : file + ' would lose records.',
        refs: deleted.map(key),
      });
    const listed = new Set(reviewed?.filter((f) => f.file === file).flatMap((f) => (isDeletion(f) ? (f.refs ?? []) : [])));
    if (reviewed ? deleted.some((r) => !listed.has(key(r))) : large) pause = true;
    return deleted;
  }
  const loadedRequests = await tx
    .select({ id: t.investmentRequest.id, ref: t.investmentRequest.ref })
    .from(t.investmentRequest)
    .where(and(eq(t.investmentRequest.source, source), isNull(t.investmentRequest.deletedAt)));
  const loadedNodes = hasNodes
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
  const requests = missing('investment_requests', loadedRequests, new Set(data.requests.map((v) => v.irRef)), (v) => v.ref);
  const withdrawn = new Set(requests.map((r) => r.id));
  const written = new Set(data.links.map((v) => linkKey({ ...v, irId: requestId(v.irRef) })));
  // A link goes with its request, whatever the links file says.
  const links = missing('investment_request_links', loadedLinks, written, linkKey, (l) => withdrawn.has(l.irId));
  const readable = !data.refs.portfolio_nodes.unreadable.length;
  const nodes = missing(
    'portfolio_nodes',
    loadedNodes,
    new Set(data.nodes.map((v) => v.nodeRef)),
    (v) => v.ref,
    (v) => readable && jiraNodes.has(v.ref),
  );
  // Every file is listed, so that a confirmation can cover all of them.
  if (pause || reviewed) findings.push(...listings);
  return { pause, findings, jiraNodes, requests, links, nodes };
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
  // A node whose own row was rejected stays, but not under a parent that has gone. Jira's node takes over its children.
  await tx.execute(sql`update core.pm_node child set parent_id=j.id, synced_at=${syncedAt}
 from core.pm_node gone left join core.pm_node j on j.ref=gone.ref and j.source='jira' and j.deleted_at is null
 where child.parent_id=gone.id and gone.deleted_at is not null and child.deleted_at is null and child.source=${source}`);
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
