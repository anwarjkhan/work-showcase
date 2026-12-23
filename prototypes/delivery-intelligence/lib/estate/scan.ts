/**
 * Reads a site's configuration into the `estate` tables (work packet 08, sections 2, 7 and 8).
 *
 * A scan is a list of units. Each is fetched, then written with its result in one transaction, so a scan
 * that stops part-way carries on under the same id and never fetches a unit twice. A unit Jira refuses
 * (403 or 404), or answers in a way that cannot be used, is recorded as not read and the scan goes on.
 * Nothing is guessed from it. So is one item of a list in an odd shape: the scheme, type, field or
 * workflow it is, and nothing else. An empty answer where Jira always has something is not read either.
 *
 * Every write checks, in its own transaction, that the lock is still this scan's. One that lost it writes
 * nothing more: another scan may have carried its run on.
 *
 * What the configurations mean is not decided here: `assess` is handed in.
 */
import { and, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { CUSTOM_FIELDS, ISSUE_TYPES, LINK_TYPES } from '@/lib/jira/template';
import { JiraAuthError, JiraError, JiraNotFoundError } from '@/lib/sync/jira/errors';
import { canonicalJson, sha256 } from './canonical';
import { OddAnswer, oddOf, PROJECT_BATCH, type EstateClient } from './client';
import { currentScan } from './current';
import { FINGERPRINT_VERSION, matchName } from './match';
import { incompatibleReasons } from './project-rules';
import { contextsFor, DEFAULT_WORKFLOW_SCHEME, UNREAD_ISSUE_TYPE, type RawContext, type RawField, type RawIssueType, type RawKind, type RawScheme, type RawSite } from './raw';
import type { EstateReason, ScanKind, ScanStatus, SchemeKind } from './types';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type ScanRun = typeof t.estateScanRun.$inferSelect;
type ProjectRow = typeof t.estateProject.$inferSelect;
type Reply = Record<string, unknown>;

/** One field to count in one project: on how many of these issues is it filled? */
export interface UsageQuery {
  /** The template's name for the field. */
  field: string;
  /** The number in `cf[...]`. */
  customId: number;
  issueTypeIds: string[];
}
export interface Assessment {
  /** What to count for a project. Empty when its configuration was not read. */
  usageOf(projectId: string): UsageQuery[];
  /** Writes configurations, scores, gaps, maps, classes and warnings, in the transaction that completes the scan. */
  write(tx: Tx): Promise<void>;
}
export type Assess = (db: Database, run: ScanRun) => Promise<Assessment>;

export interface ScanOptions {
  db: Database;
  /** A connection of its own, to hold the lock for as long as the scan runs. */
  connect: () => Promise<PoolClient>;
  /** The Jira cloud id. */
  site: string;
  kind: ScanKind;
  projectKey?: string;
  templateVersion: string;
  /** Requests this run may send. */
  requestBudget: number;
  carryOnDays: number;
  /** Gets the hook that keeps the budget. The client must call it before every request. */
  createClient: (beforeRequest: () => void) => EstateClient;
  assess: Assess;
  now?: () => number;
  log?: (line: string) => void;
}

export interface ScanResult {
  runId: string;
  kind: ScanKind;
  status: Exclude<ScanStatus, 'running'>;
  /** True when it carried on from an earlier run. */
  resumed: boolean;
  /** Sent by this run. */
  requests: number;
  /** Units known to be left. Reading them can find more. */
  left: number;
  notRead: Array<{ kind: string; id: string; reason: string }>;
  errors: EstateReason[];
}

/** 727201 and 727202 belong to the sync and the portfolio import. */
const LOCK = 727203;
/**
 * Closes the window between a write's check that the lock is still held and its commit. A write holds this shared for
 * its whole transaction, and takes it before it checks. A scan that has just taken `LOCK` takes it exclusively, once,
 * before it reads or writes anything: it waits for every write of the scan before it that passed its check, so none
 * lands after the new scan has begun. A write that checks after that finds the lock gone and stops.
 */
export const WRITE_GATE = 727204;
/** In the order they are read: an earlier kind can name schemes of a later one. */
const FETCHED = ['issue-type-scheme', 'workflow-scheme', 'field-scheme', 'issue-type-screen-scheme', 'screen-scheme', 'screen', 'field'] as const;
const ASSIGNED = ['issue-type-scheme', 'workflow-scheme', 'field-scheme', 'issue-type-screen-scheme'] as const;
/** Units for projects a delta carried over because Jira did not list them. They are never asked about. */
const UNLISTED = 'unlisted-project';
/** Units for projects made after a full scan read its project list. The scan shows them as the last view had them, and does not read them. */
const LATE = 'late-project';
/** The start of the reason on a `counts` unit when the counts cannot be trusted. */
export const COUNT_MISMATCH = 'count-mismatch';

class BudgetSpent extends Error {}
/** The scan cannot go on, and carrying on later would not help. */
class ScanFailed extends JiraError {}
/** A whole kind of scheme could not be read. A permission put right later mends it, so the scan is partial, not failed. */
class SchemesLost extends JiraError {}
/** The lock is no longer this scan's, so it may write nothing more. */
class LockLost extends Error {}
const LOCK_LOST: EstateReason = {
  code: 'lock-lost',
  text: 'The database connection that held the scan lock was lost, so this run wrote nothing more. The next run carries on from what was saved.',
};

/** SQLSTATE classes of a database that went away or gave up on a transaction: connection (08), rolled back (40), operator (57, such as a restart). */
const DATABASE_GONE = /^(08|40|57)[0-9A-Z]{3}$/;
const SOCKET_GONE = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EHOSTUNREACH', 'ENOTFOUND']);
/** A fault of the database or the way to it, not of this code. Looks through the errors it was wrapped in. */
export function isDatabaseFault(e: unknown): boolean {
  for (let x = e, depth = 0; x instanceof Error && depth < 5; x = x.cause, depth += 1) {
    const code = (x as { code?: unknown }).code;
    if (typeof code === 'string' && (SOCKET_GONE.has(code) || DATABASE_GONE.test(code))) return true;
    if (/^Connection terminated|is not queryable/.test(x.message)) return true;
  }
  return false;
}

const isReply = (v: unknown): v is Reply => typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown) => (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isSafeInteger(v));
const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const time = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const batches = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
/** Field types that come with a list of options. Jira refuses the question for any other. */
const hasOptions = (custom: string | null) => custom !== null && /:(select|multiselect|radiobuttons|multicheckboxes|cascadingselect)$/.test(custom);

/** Why a unit was not read, when the scan can go on without it. Null for an error that must stop it. */
function refusal(kind: string, externalId: string, e: unknown): string | null {
  if (e instanceof JiraAuthError && e.status === 403) return 'Jira refused access (403).';
  if (e instanceof JiraNotFoundError) return 'Jira did not find it (404).';
  // One answer that cannot be used would otherwise stop every later scan at the same place (packet 08, section 8),
  // whatever it is about. Only an odd project list stops the scan.
  if (e instanceof OddAnswer) return kind === 'list' && externalId === 'projects' ? null : e.message;
  // Any other error about one scheme too. The subclasses are trouble that passes, such as 503. A list or an
  // assignment covers many projects, so another error on it stops the scan, and the next run asks again.
  if ((e as Error).constructor === JiraError && kind !== 'list' && kind !== 'assignments') return (e as Error).message;
  return null;
}

/** What a unit's fetch gives back: what to write, or why it was not read, with what to write all the same. */
type Outcome = ((tx: Tx) => Promise<void>) | { notRead: string; write?: (tx: Tx) => Promise<void> };
/** Who holds the lock: its backend, and when that backend started, because a pid can be used again. */
interface Holder {
  pid: number;
  since: string | null;
}

async function stillHeld(tx: Tx, holder: Holder): Promise<boolean> {
  const { rows } = await tx.execute<{ held: boolean }>(sql`
    select exists (
      select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid
      where l.locktype = 'advisory' and l.objid = ${LOCK} and l.granted and l.pid = ${holder.pid}
        and a.backend_start::text is not distinct from ${holder.since}
        and l.database = (select oid from pg_database where datname = current_database())
    ) as held`);
  return rows[0]?.held === true;
}

/** Runs one scan, or carries on the last unfinished one of its kind. Throws when it could not start, and on a fault that is not Jira's. */
export async function runScan(options: ScanOptions): Promise<ScanResult> {
  if ((options.kind === 'project') !== (options.projectKey !== undefined)) throw new JiraError('A project key goes with a scan of one project, and with no other.');
  if (!Number.isSafeInteger(options.requestBudget) || options.requestBudget < 1) throw new JiraError('The request budget must be a whole number above 0.');
  const connection = await options.connect();
  let lost = false;
  const onLost = () => {
    lost = true;
  };
  connection.on('error', onLost);
  // Closing the connection gives the lock back, so it goes back to the pool only once the lock is known to be free.
  let free = false;
  try {
    const { rows } = await connection.query<{ acquired: boolean; pid: number; since: string | null }>(
      'select pg_try_advisory_lock($1) as acquired, pg_backend_pid() as pid, (select backend_start::text from pg_stat_activity where pid = pg_backend_pid()) as since',
      [LOCK],
    );
    if (rows[0]?.acquired !== true) {
      free = true;
      throw new JiraError('Another estate scan is running.');
    }
    const holder: Holder = { pid: rows[0].pid, since: rows[0].since };
    // Wait for the writes of the scan that had the lock before, if one is still committing.
    await connection.query('select pg_advisory_lock($1)', [WRITE_GATE]);
    await connection.query('select pg_advisory_unlock($1)', [WRITE_GATE]);
    // The event comes first when it comes. A connection that dies without a word is caught by the query.
    const result = await new Scan(options, async (tx) => !lost && (await stillHeld(tx, holder))).run();
    // A lost connection has given the lock back already, and must not hide how the scan ended.
    free = await connection.query('select pg_advisory_unlock($1)', [LOCK]).then(
      () => true,
      () => false,
    );
    return result;
  } finally {
    connection.removeListener('error', onLost);
    connection.release(!free);
  }
}

class Scan {
  private readonly options: ScanOptions;
  private readonly lockHeld: (tx: Tx) => Promise<boolean>;
  private readonly db: Database;
  private readonly client: EstateClient;
  private readonly now: () => number;
  private current!: ScanRun;
  /** The complete scan a delta builds on. */
  private base: ScanRun | null = null;
  private sent = 0;
  private sentBefore = 0;
  /** Units this run finished. None means the budget is too small for the next one. */
  private settledNow = 0;
  /** True when this run read the project list itself, rather than an earlier run of the scan. */
  private listedNow = false;
  /** Projects a delta keeps as they were, because Jira did not list them. */
  private unlisted = new Set<string>();

  constructor(options: ScanOptions, lockHeld: (tx: Tx) => Promise<boolean>) {
    this.options = options;
    this.lockHeld = lockHeld;
    this.db = options.db;
    this.now = options.now ?? Date.now;
    this.client = options.createClient(() => {
      if (this.sent >= options.requestBudget) throw new BudgetSpent();
      this.sent += 1;
    });
  }

  private get id() {
    return this.current.id;
  }
  private iso() {
    return new Date(this.now()).toISOString();
  }
  private say(line: string) {
    this.options.log?.(line);
  }

  async run(): Promise<ScanResult> {
    let resumed: boolean;
    try {
      resumed = await this.open();
    } catch (e) {
      if (e instanceof LockLost) throw new JiraError('The database connection that held the scan lock was lost before the scan started. Run it again.');
      throw e;
    }
    try {
      await this.read();
      const assessment = await this.options.assess(this.db, this.current);
      await this.readUsage(assessment);
      const stillListed = await this.listAgain();
      await this.complete(assessment, stillListed);
      return await this.result('complete', resumed);
    } catch (e) {
      if (e instanceof LockLost) return this.lockLostResult(resumed);
      const expected = e instanceof JiraError || e instanceof BudgetSpent;
      const database = !expected && isDatabaseFault(e);
      // A refused sign-in, an empty site or a fault in this code will not mend by carrying on. Anything else might,
      // a database that went away too: what was saved stays saved.
      const status = database || (expected && !(e instanceof ScanFailed) && !(e instanceof JiraAuthError)) ? 'partial' : 'failed';
      const closing = this.close(status, this.describe(e, database));
      if (!expected) {
        // The first fault is the one to show, not a second one met while recording it.
        await closing.catch(() => undefined);
        throw e;
      }
      try {
        await closing;
      } catch (c) {
        if (c instanceof LockLost) return this.lockLostResult(resumed);
        throw c;
      }
      return await this.result(status, resumed);
    }
  }

  private describe(e: unknown, database: boolean): EstateReason {
    const budget = this.options.requestBudget;
    if (e instanceof BudgetSpent && this.settledNow === 0)
      return { code: 'budget', text: `This run used its budget of ${budget} requests without finishing one part of the scan, so it cannot get further. The next part needs more than ${budget} requests: raise the budget.` };
    if (e instanceof BudgetSpent) return { code: 'budget', text: `This run used its budget of ${budget} requests. The next run carries on from here.` };
    if (e instanceof JiraError) return { code: e.name, text: e.message };
    if (database) return { code: 'database', text: 'The database connection was lost. The next run carries on from what was saved.' };
    return { code: 'unexpected', text: 'The scan stopped on an unexpected error.' };
  }

  /** Every write goes through here: one transaction, and only while the lock is still this scan's. */
  private write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      // The gate first, then the check: a scan that took the lock after the check waits here for this commit.
      await tx.execute(sql`select pg_advisory_xact_lock_shared(${WRITE_GATE})`);
      if (!(await this.lockHeld(tx))) throw new LockLost();
      return fn(tx);
    });
  }

  private async close(status: 'partial' | 'failed', error: EstateReason) {
    const r = t.estateScanRun;
    await this.write((tx) =>
      tx
        .update(r)
        .set({ status, finishedAt: this.iso(), requestCount: this.sentBefore + this.sent, errors: [error] })
        .where(and(eq(r.id, this.id), eq(r.status, 'running'))),
    );
  }

  private async units() {
    const u = t.estateScanUnit;
    return this.db.select().from(u).where(eq(u.runId, this.id)).orderBy(u.kind, u.externalId);
  }

  private async result(status: ScanResult['status'], resumed: boolean): Promise<ScanResult> {
    const units = await this.units();
    const [run] = await this.db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, this.id));
    return this.resultOf(status, resumed, units, run!.errors);
  }

  /**
   * Another scan may have carried the run on, so the run is not even closed. It stays as it was last written,
   * and the next scan carries it on: in effect it is partial.
   */
  private async lockLostResult(resumed: boolean): Promise<ScanResult> {
    const units = await this.units().catch(() => []);
    return this.resultOf('partial', resumed, units, [LOCK_LOST]);
  }

  private resultOf(status: ScanResult['status'], resumed: boolean, units: Array<typeof t.estateScanUnit.$inferSelect>, errors: EstateReason[]): ScanResult {
    return {
      runId: this.id,
      kind: this.current.kind,
      status,
      resumed,
      requests: this.sent,
      left: units.filter((x) => x.state === 'pending').length,
      notRead: units.filter((x) => x.state === 'not-read').map((x) => ({ kind: x.kind, id: x.externalId, reason: x.reason! })),
      errors,
    };
  }

  // -------------------------------------------------------------------------
  // starting

  /** Carries on the last unfinished scan of this kind, or starts one. True when it carried on. */
  private async open(): Promise<boolean> {
    const { site, kind, templateVersion, requestBudget, carryOnDays } = this.options;
    const projectKey = this.options.projectKey ?? null;
    const r = t.estateScanRun;
    return this.write(async (tx) => {
      const shown = await currentScan(tx, site);
      const base = shown?.templateVersion === templateVersion && shown.fingerprintVersion === FINGERPRINT_VERSION ? shown : null;
      if (kind === 'delta' && !base) throw new JiraError('A delta needs a complete scan made with this template and these matching rules. Run a full scan first.');

      // This process holds the lock, so a scan that still says `running` was cut off.
      const unfinished = await tx
        .select()
        .from(r)
        .where(and(eq(r.site, site), eq(r.kind, kind), inArray(r.status, ['running', 'partial'])))
        .orderBy(desc(r.startedAt), desc(r.id));
      let carryOn: ScanRun | null = null;
      for (const old of unfinished) {
        // A scan of another project can still be carried on.
        if (old.projectKey !== projectKey) continue;
        const fits =
          carryOn === null &&
          old.templateVersion === templateVersion &&
          old.fingerprintVersion === FINGERPRINT_VERSION &&
          this.now() - Date.parse(old.startedAt) <= carryOnDays * 86_400_000 &&
          // The rows a delta copied are out of date once another scan is the current one.
          (kind !== 'delta' || old.basedOn === base!.id);
        if (fits) carryOn = old;
        else
          await tx
            .update(r)
            .set({ status: 'failed', finishedAt: this.iso(), errors: [...old.errors, { code: 'replaced', text: 'It was too old to carry on, or what it was based on had changed, so a new scan took its place.' }] })
            .where(eq(r.id, old.id));
      }
      const [run] = carryOn
        ? await tx.update(r).set({ status: 'running', finishedAt: null, errors: [], requestBudget }).where(eq(r.id, carryOn.id)).returning()
        : await tx
            .insert(r)
            .values({ site, kind, status: 'running', startedAt: this.iso(), basedOn: kind === 'delta' ? base!.id : null, projectKey, templateVersion, fingerprintVersion: FINGERPRINT_VERSION, requestBudget })
            .returning();
      this.current = run!;
      this.sentBefore = run!.requestCount;
      this.base = kind === 'delta' ? base : null;
      this.say(`${carryOn ? 'Carrying on' : 'Starting'} ${kind} scan ${this.id}`);
      return carryOn !== null;
    });
  }

  // -------------------------------------------------------------------------
  // units

  private async addUnits(tx: Tx, kind: string, ids: Iterable<string>) {
    const rows = [...new Set(ids)].map((externalId) => ({ runId: this.id, kind, externalId }));
    for (const part of batches(rows, 1000)) await tx.insert(t.estateScanUnit).values(part).onConflictDoNothing();
  }

  /** Units that are not read from the start, such as one odd item of a list. A unit already there is left as it is. */
  private async notReadUnits(tx: Tx, kind: string, units: Array<{ id: string; reason: string }>) {
    const rows = [...new Map(units.map((x) => [x.id, x])).values()].map((x) => ({ runId: this.id, kind, externalId: x.id, state: 'not-read' as const, reason: x.reason }));
    for (const part of batches(rows, 1000)) await tx.insert(t.estateScanUnit).values(part).onConflictDoNothing();
  }

  private async unitsOf(kind: string, state: 'pending' | 'not-read'): Promise<string[]> {
    const u = t.estateScanUnit;
    const rows = await this.db.select({ id: u.externalId }).from(u).where(and(eq(u.runId, this.id), eq(u.kind, kind), eq(u.state, state))).orderBy(u.externalId);
    return rows.map((row) => row.id);
  }

  private async settle(tx: Tx, kind: string, externalId: string, reason: string | null) {
    const u = t.estateScanUnit;
    const state = reason === null ? ('done' as const) : ('not-read' as const);
    await tx
      .insert(u)
      .values({ runId: this.id, kind, externalId, state, reason })
      .onConflictDoUpdate({ target: [u.runId, u.kind, u.externalId], set: { state, reason } });
    await tx.update(t.estateScanRun).set({ requestCount: this.sentBefore + this.sent }).where(eq(t.estateScanRun.id, this.id));
  }

  /**
   * Does one unit, unless it is settled already. `fetch` asks Jira, then gives back what to write, or why there is nothing.
   * Nothing is written until the whole unit has been fetched. True when this run did it.
   */
  private async unit(kind: string, externalId: string, fetch: () => Promise<Outcome>, required = false): Promise<boolean> {
    const u = t.estateScanUnit;
    // Reading writes nothing. A unit not known yet is written when it is done.
    const [row] = await this.db.select({ state: u.state }).from(u).where(and(eq(u.runId, this.id), eq(u.kind, kind), eq(u.externalId, externalId)));
    if (row && row.state !== 'pending') return false;
    let outcome: Outcome;
    try {
      outcome = await fetch();
    } catch (e) {
      const reason = refusal(kind, externalId, e);
      if (reason === null) throw e;
      if (required) throw new ScanFailed((e as Error).message);
      outcome = { notRead: reason };
    }
    await this.write(async (tx) => {
      if (typeof outcome === 'function') await outcome(tx);
      else await outcome.write?.(tx);
      await this.settle(tx, kind, externalId, typeof outcome === 'function' ? null : outcome.notRead);
    });
    this.settledNow += 1;
    return true;
  }

  // -------------------------------------------------------------------------
  // schemes

  /** Makes the row and the unit of each scheme that was not known. */
  private async found(tx: Tx, kind: RawKind, schemes: Array<{ id: string; name: string | null }>) {
    const unique = [...new Map(schemes.map((s) => [s.id, s])).values()];
    for (const part of batches(unique, 1000))
      await tx.insert(t.estateScheme).values(part.map((s) => ({ runId: this.id, kind, externalId: s.id, name: s.name }))).onConflictDoNothing();
    await this.addUnits(tx, kind, unique.map((s) => s.id));
  }

  /** `name` is left as it is when it is not given. */
  private async store(tx: Tx, kind: SchemeKind, externalId: string, raw: unknown, name?: string | null) {
    const s = t.estateScheme;
    const values = { raw, contentHash: sha256(raw), ...(name === undefined ? {} : { name }) };
    await tx.insert(s).values({ runId: this.id, kind, externalId, ...values }).onConflictDoUpdate({ target: [s.runId, s.kind, s.externalId], set: values });
  }

  /** The schemes of a kind that were read. */
  private async stored<K extends RawKind>(kind: K, runId = this.id): Promise<Map<string, { name: string | null; raw: RawScheme[K] }>> {
    const s = t.estateScheme;
    const rows = await this.db.select().from(s).where(and(eq(s.runId, runId), eq(s.kind, kind)));
    return new Map(rows.filter((row) => row.raw !== null).map((row) => [row.externalId, { name: row.name, raw: row.raw as RawScheme[K] }]));
  }

  private async site<K extends keyof RawSite>(part: K): Promise<RawSite[K] | null> {
    const s = t.estateScheme;
    const [row] = await this.db.select({ raw: s.raw }).from(s).where(and(eq(s.runId, this.id), eq(s.kind, 'site'), eq(s.externalId, part)));
    return (row?.raw ?? null) as RawSite[K] | null;
  }

  /** Every project that has not gone. */
  private projects() {
    const p = t.estateProject;
    return this.db.select().from(p).where(and(eq(p.runId, this.id), isNull(p.goneAt))).orderBy(p.projectId);
  }

  private async updateProject(tx: Tx, projectId: string, values: Partial<typeof t.estateProject.$inferInsert>) {
    await tx.update(t.estateProject).set(values).where(and(eq(t.estateProject.runId, this.id), eq(t.estateProject.projectId, projectId)));
  }

  // -------------------------------------------------------------------------
  // reading

  private async read() {
    this.listedNow = await this.unit('list', 'projects', () => this.readProjects(), true);
    this.unlisted = new Set(await this.unitsOf(UNLISTED, 'not-read'));
    const listed = (await this.projects()).filter((p) => !this.unlisted.has(p.projectId));
    this.say(`${listed.length} projects`);
    await this.unit('list', 'issue-types', () => this.readIssueTypes());
    await this.unit('list', 'link-types', () => this.readLinkTypes());
    await this.unit('list', 'fields', () => this.readFieldList());
    await this.readAssignments(listed);
    for (const kind of FETCHED) await this.readSchemes(kind);
    await this.mustHaveSchemes(listed);
    await this.readWorkflows();
    await this.unit('list', 'boards', async () => {
      const counts = await this.client.boardCounts();
      return async (tx) => {
        for (const p of listed) await this.updateProject(tx, p.projectId, { boardCount: counts.get(p.projectId) ?? 0 });
      };
    });
    await this.readCounts(listed);
  }

  private async readProjects() {
    const { projectKey } = this.options;
    const reply = await this.client.projects(projectKey);
    if (reply.length === 0)
      throw new ScanFailed(`Jira lists ${projectKey ? `no project ${projectKey}. Check the key and` : 'no projects. Check'} the account's Browse Projects permission.`);
    const rows = new Map<string, typeof t.estateProject.$inferInsert>();
    for (const p of reply) {
      const insight = isReply(p.insight) ? p.insight : {};
      rows.set(String(p.id), {
        runId: this.id,
        projectId: String(p.id),
        key: p.key as string,
        name: p.name as string,
        style: p.simplified === true || p.style === 'next-gen' ? 'team' : 'company',
        silo: isReply(p.projectCategory) ? text(p.projectCategory.name) : null,
        leadAccountId: isReply(p.lead) ? text(p.lead.accountId) : null,
        // Jira puts the flag on archived projects only.
        archived: p.archived === true,
        issueCount: count(insight.totalIssueCount),
        lastIssueUpdate: time(insight.lastIssueUpdateTime),
      });
    }
    // A delta keeps a project it does not see, because only a full scan can say it has gone. A key taken by another project says so too.
    const keys = new Set([...rows.values()].map((p) => p.key));
    const base = this.base?.id;
    const carried = base ? (await this.db.select().from(t.estateProject).where(eq(t.estateProject.runId, base))).filter((p) => !rows.has(p.projectId)) : [];
    const kept = carried.filter((p) => p.goneAt === null && !keys.has(p.key)).map((p) => p.projectId);
    const ps = t.estateProjectScheme;
    const uses = base && kept.length > 0 ? await this.db.select().from(ps).where(and(eq(ps.runId, base), inArray(ps.projectId, kept))) : [];
    return async (tx: Tx) => {
      for (const part of batches([...rows.values()], 500)) await tx.insert(t.estateProject).values(part);
      for (const part of batches(carried, 500))
        await tx.insert(t.estateProject).values(part.map((p) => ({ ...p, runId: this.id, goneAt: p.goneAt ?? (kept.includes(p.projectId) ? null : this.iso()) })));
      for (const part of batches(kept, 500))
        await tx
          .insert(t.estateScanUnit)
          .values(part.map((externalId) => ({ runId: this.id, kind: UNLISTED, externalId, state: 'not-read' as const, reason: 'Jira did not list it. It is shown as it was until a full scan.' })));
      for (const kind of ASSIGNED) await this.found(tx, kind, uses.filter((u) => u.kind === kind).map((u) => ({ id: u.externalId, name: null })));
      for (const part of batches(uses, 500)) await tx.insert(ps).values(part.map((u) => ({ ...u, runId: this.id })));
    };
  }

  /** The site's issue types. One in an odd shape is not read, and nor is any scheme that names it. */
  private async readIssueTypes(): Promise<Outcome> {
    const listed = await this.client.issueTypes();
    // A site always has issue types. None means the answer cannot be trusted.
    if (listed.length === 0) return { notRead: 'Jira listed no issue types, so the list was not used.' };
    const types: RawIssueType[] = [];
    const unread: Array<{ id: string; reason: string }> = [];
    for (const x of listed) {
      const why = oddOf(x);
      if (why === null) types.push({ id: String(x.id), name: String(x.name), level: Number(x.hierarchyLevel) });
      else if (isId(x.id)) unread.push({ id: String(x.id), reason: `GET /rest/api/3/issuetype: the issue type was not in the expected form (${why}), so it was not used.` });
      else return { notRead: `GET /rest/api/3/issuetype: an issue type came without a usable id (${why}), so the list was not used.` };
    }
    return async (tx) => {
      await this.store(tx, 'site', 'issue-types', types);
      await this.notReadUnits(tx, UNREAD_ISSUE_TYPE, unread);
    };
  }

  /** Link types belong to the whole site. One in an odd shape that could stand for a template link type makes them all not read. */
  private async readLinkTypes(): Promise<Outcome> {
    const listed = await this.client.linkTypes();
    // Jira comes with link types. None means the answer cannot be trusted.
    if (listed.length === 0) return { notRead: 'Jira listed no link types, so the list was not used.' };
    const links: RawSite['link-types'] = [];
    for (const x of listed) {
      const why = oddOf(x);
      if (why === null) links.push({ name: String(x.name), inward: String(x.inward), outward: String(x.outward) });
      else if (typeof x.name !== 'string' || LINK_TYPES.some((def) => matchName('link-type', def.name, x.name as string) !== null))
        return { notRead: `GET /rest/api/3/issueLinkType: a link type was not in the expected form (${why}), so the list was not used.` };
    }
    return (tx) => this.store(tx, 'site', 'link-types', links);
  }

  /** Only fields that could stand for a template field are kept. One of those in an odd shape is not read. */
  private async readFieldList(): Promise<Outcome> {
    const listed = await this.client.customFields();
    // A site always has custom fields. None means the answer cannot be trusted.
    if (listed.length === 0) return { notRead: 'Jira listed no custom fields, so the list was not used.' };
    const fields: RawField[] = [];
    const unread: Array<{ id: string; name: string; reason: string }> = [];
    for (const f of listed) {
      const why = oddOf(f);
      const name = typeof f.name === 'string' ? f.name : null;
      if (name !== null && !CUSTOM_FIELDS.some((def) => matchName('field', def.name, name) !== null)) continue;
      const customId = Number(/^customfield_([1-9]\d*)$/.exec(String(f.id))?.[1]);
      // Without its name or its id it cannot be told from a template field, nor found again.
      if (name === null || !Number.isSafeInteger(customId))
        return { notRead: `GET /rest/api/3/field/search: a custom field came ${name === null ? 'without a name' : 'with an id in another form'}, so the list was not used.` };
      if (why === null) fields.push({ id: String(f.id), name, custom: text((f.schema as Reply).custom), customId });
      else unread.push({ id: String(f.id), name, reason: `GET /rest/api/3/field/search: the field was not in the expected form (${why}), so it was not used.` });
    }
    return async (tx) => {
      await this.store(tx, 'site', 'fields', fields);
      await this.notReadUnits(tx, 'field', unread);
      await this.found(tx, 'field', [...fields, ...unread]);
    };
  }

  /** Which schemes each company-managed project uses. A scheme is only named here. Its content is read later, once. */
  private async readAssignments(listed: ProjectRow[]) {
    const ids = listed.filter((p) => p.style === 'company').map((p) => p.projectId);
    const named = (key: string) => (a: Reply) => (oddOf(a) === null ? { projectIds: a.projectIds as string[], scheme: a[key] as Reply } : null);
    const readers: Record<(typeof ASSIGNED)[number], (batch: string[]) => Promise<Array<{ projectIds: string[]; scheme: Reply } | null>>> = {
      'issue-type-scheme': async (b) => (await this.client.issueTypeSchemesOf(b)).map(named('issueTypeScheme')),
      'workflow-scheme': async (b) => (await this.client.workflowSchemesOf(b)).map(named('workflowScheme')),
      'field-scheme': async (b) => (await this.client.fieldSchemesOf(b)).map((a) => (oddOf(a) === null ? { projectIds: [String(a.projectId)], scheme: { id: a.schemeId } } : null)),
      'issue-type-screen-scheme': async (b) => (await this.client.screenSchemesOf(b)).map(named('issueTypeScreenScheme')),
    };
    for (const kind of ASSIGNED)
      for (const batch of batches(ids, PROJECT_BATCH))
        // Named by its first project: the list is stored, so a batch is the same when the scan carries on.
        await this.unit('assignments', `${kind}:${batch[0]}`, async () => {
          const uses = new Map<string, string>();
          const schemes: Array<{ id: string; name: string | null }> = [];
          let inline: RawScheme['workflow-scheme'] | null = null;
          // An entry in an odd shape is passed over. The projects it named have no scheme of this kind on record, so they are not read.
          let odd = 0;
          for (const entry of await readers[kind](batch)) {
            if (entry === null) {
              odd += 1;
              continue;
            }
            const { projectIds, scheme } = entry;
            const isDefault = kind === 'workflow-scheme' && scheme.id == null;
            const fallback = isDefault ? workflowSchemeOrNull(scheme) : null;
            if (isDefault ? fallback === null : !/^[1-9]\d*$/.test(String(scheme.id))) {
              odd += 1;
              continue;
            }
            if (fallback) inline = fallback;
            const id = isDefault ? DEFAULT_WORKFLOW_SCHEME : String(scheme.id);
            schemes.push({ id, name: text(scheme.name) });
            for (const projectId of projectIds) if (batch.includes(projectId)) uses.set(projectId, id);
          }
          const write = async (tx: Tx) => {
            await this.found(tx, kind, schemes);
            if (uses.size > 0) await tx.insert(t.estateProjectScheme).values([...uses].map(([projectId, externalId]) => ({ runId: this.id, projectId, kind, externalId })));
            if (inline) {
              // It has no id to fetch it by, so what came with the project is all there is.
              await this.store(tx, 'workflow-scheme', DEFAULT_WORKFLOW_SCHEME, inline);
              await this.settle(tx, 'workflow-scheme', DEFAULT_WORKFLOW_SCHEME, null);
            }
          };
          return odd === 0 ? write : { notRead: `${odd} of the entries were not in the expected form. The projects they name are not read.`, write };
        });
  }

  /**
   * A scan that could read no scheme at all that a project uses, because every list of them or every scheme was
   * refused or odd (a token without admin rights, say), knows nothing of any configuration. It must not replace a
   * good view, and carrying it on would ask nothing again, so it fails.
   *
   * One whole kind lost (the workflow schemes refused, say) is no scan either: every company-managed project would be
   * Not assessed or Incompatible because a permission was lost, not because of its configuration. It ends partial, so
   * the last complete scan stays in view, and what was refused is put back to be asked again when the scan carries on.
   */
  private async mustHaveSchemes(listed: ProjectRow[]) {
    if (!listed.some((p) => p.style === 'company')) return;
    const lost: Array<(typeof ASSIGNED)[number]> = [];
    for (const kind of ASSIGNED) if ((await this.stored(kind)).size === 0) lost.push(kind);
    if (lost.length === 0) return;
    if (lost.length === ASSIGNED.length) throw new ScanFailed('Jira gave none of the schemes the projects use: each was refused or could not be used. Check that the account can see the configuration. The last complete scan stays in view.');
    await this.write(async (tx) => {
      const u = t.estateScanUnit;
      for (const kind of lost) {
        // The lists are asked again only when they wrote nothing, so a second reading cannot meet its own rows.
        const [written] = await tx.select({ n: sql<number>`count(*)::int` }).from(t.estateProjectScheme).where(and(eq(t.estateProjectScheme.runId, this.id), eq(t.estateProjectScheme.kind, kind)));
        const again = written!.n === 0 ? or(eq(u.kind, kind), and(eq(u.kind, 'assignments'), like(u.externalId, `${kind}:%`))) : eq(u.kind, kind);
        await tx.update(u).set({ state: 'pending', reason: null }).where(and(eq(u.runId, this.id), eq(u.state, 'not-read'), again));
      }
    });
    throw new SchemesLost(`Jira gave no ${lost.join(', ')} for any project: each was refused or could not be used. The scan stops here and the last complete scan stays in view. Check that the account can see the configuration, then run it again.`);
  }

  /** Reads every scheme of a kind that is still to be read. A delta copies those its base has, whatever was edited inside them. */
  private async readSchemes<K extends (typeof FETCHED)[number]>(kind: K) {
    const ids = await this.unitsOf(kind, 'pending');
    if (ids.length === 0) return;
    this.say(`${kind}: ${ids.length}`);
    const known: Awaited<ReturnType<typeof this.stored<K>>> = this.base ? await this.stored(kind, this.base.id) : new Map();
    for (const externalId of ids)
      await this.unit(kind, externalId, async () => {
        const old = known.get(externalId);
        const fresh = old && kind !== 'field' ? old : await this.fetchScheme(kind, externalId, old?.raw);
        if (!fresh) return { notRead: 'Jira did not list it.' };
        return async (tx) => {
          await this.store(tx, kind, externalId, fresh.raw, fresh.name ?? undefined);
          const ref = (x: string) => ({ id: x, name: null });
          if (kind === 'issue-type-screen-scheme') await this.found(tx, 'screen-scheme', Object.values((fresh.raw as RawScheme['issue-type-screen-scheme']).screenSchemeOf).map(ref));
          if (kind === 'screen-scheme') {
            const s = fresh.raw as RawScheme['screen-scheme'];
            // The default screen matters only where it stands in for a missing one.
            await this.found(tx, 'screen', [s.create ?? s.default, s.edit ?? s.default].filter((x) => x !== null).map(ref));
          }
        };
      });
  }

  private async fetchScheme(kind: (typeof FETCHED)[number], id: string, old: unknown): Promise<{ name?: string | null; raw: RawScheme[RawKind] } | null> {
    const { client } = this;
    // Jira gives every issue type scheme a type, every field scheme its fields and every issue type screen scheme its
    // default. An empty answer cannot be trusted, so it is not read rather than read as nothing.
    const filled = <T>(list: T[], what: string) => {
      if (list.length === 0) throw new OddAnswer(`Jira gave the ${kind} ${what}, so it was not used.`);
      return list;
    };
    switch (kind) {
      case 'issue-type-scheme':
        return { raw: { issueTypeIds: filled(await client.issueTypeScheme(id), 'no issue types') } };
      case 'workflow-scheme':
        return { raw: workflowSchemeOf(await client.workflowScheme(id)) };
      case 'field-scheme':
        return { raw: { fields: filled(await client.fieldScheme(id), 'no fields').map((f) => ({ id: f.fieldId as string, onlyTypes: onlyTypesOf(f.restrictedToWorkTypes) })) } };
      case 'issue-type-screen-scheme':
        return { raw: { screenSchemeOf: Object.fromEntries(filled(await client.issueTypeScreenScheme(id), 'no screen schemes').map((m) => [String(m.issueTypeId), String(m.screenSchemeId)])) } };
      case 'screen-scheme': {
        const scheme = await client.screenScheme(id);
        if (!scheme) return null;
        const of = (which: string) => ((scheme.screens as Reply)[which] == null ? null : String((scheme.screens as Reply)[which]));
        return { name: text(scheme.name), raw: { default: of('default'), create: of('create'), edit: of('edit') } };
      }
      case 'screen':
        return { raw: { fieldIds: await client.screen(id) } };
      case 'field':
        return { raw: await this.readField(id, old as RawScheme['field'] | undefined) };
    }
  }

  /**
   * A field with its contexts. A delta, too, reads again which projects each context lists: it is an
   * assignment, and without it a new project would seem to use the global context.
   */
  private async readField(fieldId: string, old: RawScheme['field'] | undefined): Promise<RawScheme['field']> {
    const { client } = this;
    const field = (await this.site('fields'))!.find((f) => f.id === fieldId)!;
    const projects = new Map<string, string[]>();
    const globals = new Set<string>();
    for (const m of await client.contextProjects(fieldId)) {
      const id = String(m.contextId);
      if (m.isGlobalContext === true) globals.add(id);
      else if (m.projectId != null) projects.set(id, [...(projects.get(id) ?? []), String(m.projectId)]);
      else throw new OddAnswer('A context named neither a project nor the whole site, so the field was not used.');
    }
    const projectIds = (id: string) => [...(projects.get(id) ?? [])].sort();
    if (old) {
      const named = new Set([...projects.keys(), ...globals]);
      const sameContexts = named.size === old.contexts.length && old.contexts.every((c) => named.has(c.id) && c.global === globals.has(c.id));
      if (sameContexts) return { ...field, contexts: this.keepUnlisted(old.contexts.map((c) => ({ ...c, projectIds: projectIds(c.id) })), old) };
    }

    const types = new Map<string, string[] | 'any'>();
    for (const m of await client.contextIssueTypes(fieldId)) {
      const id = String(m.contextId);
      const sofar = types.get(id) ?? [];
      if (m.isAnyIssueType === true || sofar === 'any') types.set(id, 'any');
      else if (m.issueTypeId != null) types.set(id, [...sofar, String(m.issueTypeId)]);
    }
    const contexts: RawContext[] = [];
    const listed = await client.contexts(fieldId);
    // The mappings and the list must agree. A context they name that the list leaves out is not "no context": the list is not whole.
    const inList = new Set(listed.map((c) => String(c.id)));
    for (const id of [...projects.keys(), ...globals, ...types.keys()])
      if (!inList.has(id)) throw new OddAnswer('A context was named by the project or issue type mapping but not listed, so the field was not used.');
    for (const c of listed) {
      const id = String(c.id);
      const issueTypeIds = types.get(id);
      if (issueTypeIds === undefined) throw new OddAnswer('A context came without its issue types, so the field was not used.');
      // Every context is for the whole site or for projects. One the mapping leaves out cannot be placed.
      if (!globals.has(id) && !projects.has(id)) throw new OddAnswer('A context came without its projects, so the field was not used.');
      const options = hasOptions(field.custom) ? (await client.options(fieldId, id)).filter((o) => o.disabled !== true && o.optionId == null).map((o) => o.value as string) : null;
      contexts.push({ id, global: c.isGlobalContext === true, issueTypeIds, projectIds: projectIds(id), options });
    }
    return { ...field, contexts: this.keepUnlisted(contexts, old) };
  }

  /**
   * A delta keeps a project Jira did not list as it was, its contexts too: Jira no longer names it in any, so
   * each it had in the base is given back to it. A context that is gone or changed comes back for it alone.
   */
  private keepUnlisted(contexts: RawContext[], old: RawScheme['field'] | undefined): RawContext[] {
    if (!old || this.unlisted.size === 0) return contexts;
    const same = (a: RawContext, b: RawContext) => a.id === b.id && a.global === b.global && canonicalJson([a.issueTypeIds, a.options]) === canonicalJson([b.issueTypeIds, b.options]);
    const out = contexts.map((c) => ({ ...c, projectIds: c.projectIds.filter((p) => !this.unlisted.has(p)) }));
    for (const projectId of [...this.unlisted].sort())
      for (const was of contextsFor(old.contexts, projectId)) {
        const kept = out.find((c) => same(c, was));
        // It had no context of its own, so it still falls to the global one.
        if (was.global && kept) continue;
        if (kept) kept.projectIds = [...kept.projectIds, projectId].sort();
        else out.push({ ...was, global: false, projectIds: [projectId] });
      }
    return out;
  }

  /** Jira lists workflows for the whole site, a page at a time. Only those a scheme names are kept. */
  private async readWorkflows() {
    const schemes = await this.stored('workflow-scheme');
    const used = new Set([...schemes.values()].flatMap(({ raw }) => [raw.defaultWorkflow, ...Object.values(raw.workflowOf)]));
    await this.unit('list', 'workflows', async () => {
      const known = this.base ? [...(await this.stored('workflow', this.base.id))].map(([id, w]) => ({ id, name: w.name!, raw: w.raw })) : [];
      if ([...used].every((name) => known.some((w) => w.name === name))) return (tx) => this.storeWorkflows(tx, known.filter((w) => used.has(w.name)), []);
      let listed: Reply[];
      try {
        // A team-managed project's workflow can have any name and any shape, and no scheme uses it: the client leaves it out.
        listed = await this.client.workflows();
      } catch (e) {
        const reason = refusal('list', 'workflows', e);
        if (reason === null) throw e;
        // Each workflow a scheme names says why it was not read.
        return { notRead: reason, write: (tx) => this.storeWorkflows(tx, [], [...used].map((name) => ({ id: `name:${name}`, name, reason }))) };
      }
      // A delta copies a workflow its base read, as it does every scheme it has seen.
      const before = new Map(known.map((w) => [w.id, w]));
      const readable: Array<{ id: string; name: string; raw: RawScheme['workflow'] }> = [];
      const unread: Array<{ id: string; name: string; reason: string }> = [];
      let nameless = false;
      for (const w of listed) {
        const why = oddOf(w);
        const id = String(w.id);
        if (why === null) {
          const was = before.get(id);
          readable.push(was && was.name === w.name ? was : { id, name: String(w.name), raw: { statuses: w.statuses, transitions: w.transitions } as RawScheme['workflow'] });
        } else if (typeof w.name !== 'string') nameless = true;
        else if (used.has(w.name))
          unread.push({ id: isId(w.id) ? id : `name:${w.name}`, name: w.name, reason: `GET /rest/api/3/workflows/search: the workflow was not in the expected form (${why}), so it was not used.` });
      }
      const kept = readable.filter((w) => used.has(w.name));
      const reason = nameless ? 'Jira does not list it, or lists it in a form whose name could not be read.' : 'Jira does not list it.';
      const missing = [...used].filter((name) => !kept.some((w) => w.name === name) && !unread.some((w) => w.name === name)).map((name) => ({ id: `name:${name}`, name, reason }));
      return (tx) => this.storeWorkflows(tx, kept, [...unread, ...missing]);
    });
  }

  /** A workflow a scheme names but that was not read has a row with its name, nothing read, and a unit that says why. */
  private async storeWorkflows(tx: Tx, kept: Array<{ id: string; name: string; raw: RawScheme['workflow'] }>, unread: Array<{ id: string; name: string; reason: string }>) {
    for (const w of kept) await this.store(tx, 'workflow', w.id, w.raw, w.name);
    if (unread.length === 0) return;
    await tx
      .insert(t.estateScheme)
      .values(unread.map((w) => ({ runId: this.id, kind: 'workflow' as const, externalId: w.id, name: w.name })))
      .onConflictDoNothing();
    await this.notReadUnits(tx, 'workflow', unread);
  }

  // -------------------------------------------------------------------------
  // counts

  /** The issue types of each project whose scheme was read. */
  private async typesByProject(): Promise<Map<string, RawIssueType[]>> {
    const byId = new Map(((await this.site('issue-types')) ?? []).map((x) => [x.id, x]));
    const schemes = await this.stored('issue-type-scheme');
    const out = new Map<string, RawIssueType[]>();
    const ps = t.estateProjectScheme;
    for (const use of await this.db.select().from(ps).where(and(eq(ps.runId, this.id), eq(ps.kind, 'issue-type-scheme')))) {
      const types = schemes.get(use.externalId)?.raw.issueTypeIds.map((id) => byId.get(id));
      if (types?.every((x) => x !== undefined)) out.set(use.projectId, types as RawIssueType[]);
    }
    return out;
  }

  /** Projects a delta need not count again: no issue in them changed, and they use the same schemes. */
  private async unchanged(): Promise<Map<string, ProjectRow>> {
    const out = new Map<string, ProjectRow>();
    if (!this.base) return out;
    const p = t.estateProject;
    const ps = t.estateProjectScheme;
    const usesOf = async (runId: string) => {
      const uses = new Map<string, string[]>();
      for (const u of await this.db.select().from(ps).where(eq(ps.runId, runId)).orderBy(ps.kind, ps.externalId)) uses.set(u.projectId, [...(uses.get(u.projectId) ?? []), `${u.kind}:${u.externalId}`]);
      return uses;
    };
    const before = new Map((await this.db.select().from(p).where(eq(p.runId, this.base.id))).map((row) => [row.projectId, row]));
    const [usedBefore, used] = [await usesOf(this.base.id), await usesOf(this.id)];
    for (const now of await this.projects()) {
      const was = before.get(now.projectId);
      if (!was || was.epicLevelCount === null || was.extraTypeCount === null || now.issueCount === null) continue;
      const sameIssues = was.issueCount === now.issueCount && was.lastIssueUpdate === now.lastIssueUpdate;
      if (sameIssues && String(usedBefore.get(now.projectId)) === String(used.get(now.projectId))) out.set(now.projectId, was);
    }
    return out;
  }

  private async readCounts(listed: ProjectRow[]) {
    const typesOf = await this.typesByProject();
    const unchanged = await this.unchanged();
    for (const p of listed) {
      const types = typesOf.get(p.projectId);
      // It is Incompatible already, or its issue types were not read. There is nothing to ask.
      if (incompatibleReasons(p, this.current.startedAt).length > 0 || !types) continue;
      await this.unit('counts', p.projectId, async () => {
        const was = unchanged.get(p.projectId);
        if (was) return (tx) => this.updateProject(tx, p.projectId, { epicLevelCount: was.epicLevelCount, extraTypeCount: was.extraTypeCount });
        // Jira counts only what the account can browse, so a project hidden from it looks empty.
        if (p.issueCount && (await this.client.count({ projectId: p.projectId })) === 0)
          return { notRead: `${COUNT_MISMATCH}: the project reports ${p.issueCount} issues and the count says 0. Check the account's Browse Projects permission.` };
        const ask = (wanted: RawIssueType[]) => this.client.count({ projectId: p.projectId, issueTypeIds: wanted.map((x) => x.id) });
        const isOurs = (x: RawIssueType) => ISSUE_TYPES.some((def) => ['exact', 'same-words', 'alias'].includes(matchName('issue-type', def.name, x.name) ?? ''));
        const epicLevelCount = await ask(types.filter((x) => x.level === 1));
        const extraTypeCount = await ask(types.filter((x) => !isOurs(x)));
        return (tx) => this.updateProject(tx, p.projectId, { epicLevelCount, extraTypeCount });
      });
    }
  }

  private async readUsage(assessment: Assessment) {
    const unchanged = await this.unchanged();
    const unlisted = new Set(await this.unitsOf(UNLISTED, 'not-read'));
    const fields = [...(await this.stored('field')).values()].map((f) => f.raw);
    const fieldsBefore = this.base ? [...(await this.stored('field', this.base.id)).values()].map((f) => f.raw) : [];
    const contextsOf = (list: RawScheme['field'][], customId: number, projectId: string) =>
      contextsFor(list.find((f) => f.customId === customId)?.contexts ?? [], projectId)
        .map((c) => c.id)
        .sort()
        .join();
    for (const p of await this.projects()) {
      if (incompatibleReasons(p, this.current.startedAt).length > 0 || p.issueCount === null || p.epicLevelCount === null) continue;
      const queries = assessment.usageOf(p.projectId);
      if (queries.length === 0) continue;
      await this.unit('usage', p.projectId, async () => {
        const u = t.estateUsageCount;
        const old = unchanged.has(p.projectId) ? await this.db.select().from(u).where(and(eq(u.runId, this.base!.id), eq(u.projectId, p.projectId))) : [];
        const rows: Array<typeof u.$inferInsert> = [];
        const totals = new Map<string, number>();
        for (const q of queries) {
          const was = old.find((o) => o.field === q.field && o.total !== null);
          if (was && (unlisted.has(p.projectId) || contextsOf(fields, q.customId, p.projectId) === contextsOf(fieldsBefore, q.customId, p.projectId))) {
            rows.push({ ...was, runId: this.id });
            continue;
          }
          if (unlisted.has(p.projectId)) continue;
          const key = [...q.issueTypeIds].sort().join();
          const total = totals.get(key) ?? (await this.client.count({ projectId: p.projectId, issueTypeIds: q.issueTypeIds }));
          totals.set(key, total);
          const filled = total === 0 ? 0 : await this.client.count({ projectId: p.projectId, issueTypeIds: q.issueTypeIds, filledFieldId: q.customId });
          rows.push({ runId: this.id, projectId: p.projectId, field: q.field, filled, total });
        }
        return async (tx) => {
          if (rows.length > 0) await tx.insert(u).values(rows);
        };
      });
    }
  }

  // -------------------------------------------------------------------------
  // finishing

  /**
   * A full scan marks a project gone only by a whole project list that this run read. When an earlier run of the
   * scan read it, it is read again here: a project made since, which a later scan may already show, is not gone.
   */
  private async listAgain(): Promise<Set<string> | null> {
    if (this.current.kind !== 'full' || this.listedNow) return null;
    const listed = await this.client.projects();
    if (listed.length === 0) throw new ScanFailed("Jira lists no projects. Check the account's Browse Projects permission.");
    return new Set(listed.map((p) => String(p.id)));
  }

  private async complete(assessment: Assessment, stillListed: Set<string> | null) {
    await this.write(async (tx) => {
      if (this.current.kind === 'full') await this.markGone(tx, stillListed);
      await assessment.write(tx);
      await tx
        .update(t.estateScanRun)
        .set({ status: 'complete', finishedAt: this.iso(), requestCount: this.sentBefore + this.sent })
        .where(eq(t.estateScanRun.id, this.id));
    });
  }

  /**
   * A project of the last complete scan that this full one does not list has gone, unless Jira lists it now. Its
   * row stays, and it comes back if it is listed again.
   */
  private async markGone(tx: Tx, stillListed: Set<string> | null) {
    const before = await currentScan(tx, this.current.site);
    if (!before) return;
    const p = t.estateProject;
    const now = this.iso();
    const listed = tx.select({ id: p.projectId }).from(p).where(eq(p.runId, this.id));
    const missing = await tx.select().from(p).where(and(eq(p.runId, before.id), sql`${p.projectId} not in ${listed}`));
    const gone = missing.filter((row) => !stillListed?.has(row.projectId));
    // Listed now but not when this scan read its list: made since, or back. It is not gone, and it is not read here.
    const late = missing.filter((row) => stillListed?.has(row.projectId));
    for (const part of batches(gone, 500)) await tx.insert(p).values(part.map((row) => ({ ...row, runId: this.id, goneAt: row.goneAt ?? now })));
    for (const part of batches(late, 500)) await tx.insert(p).values(part.map((row) => ({ ...row, runId: this.id, goneAt: null })));
    await this.notReadUnits(tx, LATE, late.map((row) => ({ id: row.projectId, reason: 'Jira listed it only after this scan read its project list. It is shown as the last scan had it, and the next scan reads it.' })));
  }
}

/** The issue type ids a field scheme limits a field to. None given means every type has it. */
function onlyTypesOf(value: unknown): string[] {
  if (value == null) return [];
  if (Array.isArray(value) && value.every((x) => (typeof x === 'string' && x !== '') || (typeof x === 'number' && Number.isSafeInteger(x)))) return value.map(String);
  throw new OddAnswer('A field of the field scheme named its issue types in another form, so the scheme was not used.');
}

function workflowSchemeOrNull(scheme: Reply): RawScheme['workflow-scheme'] | null {
  const mappings = scheme.issueTypeMappings ?? {};
  if (typeof scheme.defaultWorkflow !== 'string' || !isReply(mappings) || !Object.values(mappings).every((v) => typeof v === 'string')) return null;
  return { defaultWorkflow: scheme.defaultWorkflow, workflowOf: mappings as Record<string, string> };
}

function workflowSchemeOf(scheme: Reply): RawScheme['workflow-scheme'] {
  const found = workflowSchemeOrNull(scheme);
  if (!found) throw new OddAnswer('A workflow scheme was not in the expected shape, so it was not used.');
  return found;
}
