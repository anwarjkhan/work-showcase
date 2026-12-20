/**
 * Reads a site's configuration into the `estate` tables (work packet 08, sections 2, 7 and 8).
 *
 * A scan is a list of units. Each is fetched, then written with its result in one transaction, so a scan
 * that stops part-way carries on under the same id and never fetches a unit twice. A unit Jira refuses
 * (403 or 404), or answers in a way that cannot be used, is recorded as not read and the scan goes on.
 * Nothing is guessed from it.
 *
 * What the configurations mean is not decided here: `assess` is handed in.
 */
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { CUSTOM_FIELDS, ISSUE_TYPES } from '@/lib/jira/template';
import { JiraAuthError, JiraError, JiraNotFoundError } from '@/lib/sync/jira/errors';
import { sha256 } from './canonical';
import { PROJECT_BATCH, type EstateClient } from './client';
import { currentScan } from './current';
import { FINGERPRINT_VERSION, matchName } from './match';
import { incompatibleReasons } from './project-rules';
import { contextsFor, DEFAULT_WORKFLOW_SCHEME, type RawContext, type RawField, type RawIssueType, type RawKind, type RawScheme, type RawSite } from './raw';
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
/** In the order they are read: an earlier kind can name schemes of a later one. */
const FETCHED = ['issue-type-scheme', 'workflow-scheme', 'field-scheme', 'issue-type-screen-scheme', 'screen-scheme', 'screen', 'field'] as const;
const ASSIGNED = ['issue-type-scheme', 'workflow-scheme', 'field-scheme', 'issue-type-screen-scheme'] as const;
/** Units for projects a delta carried over because Jira did not list them. They are never asked about. */
const UNLISTED = 'unlisted-project';
/** The start of the reason on a `counts` unit when the counts cannot be trusted. */
export const COUNT_MISMATCH = 'count-mismatch';

class BudgetSpent extends Error {}
/** The scan cannot go on, and carrying on later would not help. */
class ScanFailed extends JiraError {}

const isReply = (v: unknown): v is Reply => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
const time = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const batches = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
/** Field types that come with a list of options. Jira refuses the question for any other. */
const hasOptions = (custom: string | null) => custom !== null && /:(select|multiselect|radiobuttons|multicheckboxes|cascadingselect)$/.test(custom);

/** Why a unit was not read, when the scan can go on without it. Null for an error that must stop it. */
function refusal(kind: string, e: unknown): string | null {
  if (e instanceof JiraAuthError && e.status === 403) return 'Jira refused access (403).';
  if (e instanceof JiraNotFoundError) return 'Jira did not find it (404).';
  // One odd answer about one scheme or project would otherwise stop every later scan at the same place.
  // The subclasses are trouble that passes, such as 503. A list or an assignment covers many projects, so it stops the scan.
  if ((e as Error).constructor === JiraError && kind !== 'list' && kind !== 'assignments') return (e as Error).message;
  return null;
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
    const { rows } = await connection.query<{ acquired: boolean }>('select pg_try_advisory_lock($1) as acquired', [LOCK]);
    if (rows[0]?.acquired !== true) {
      free = true;
      throw new JiraError('Another estate scan is running.');
    }
    const result = await new Scan(options, () => lost).run();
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
  private readonly lockLost: () => boolean;
  private readonly db: Database;
  private readonly client: EstateClient;
  private readonly now: () => number;
  private current!: ScanRun;
  /** The complete scan a delta builds on. */
  private base: ScanRun | null = null;
  private sent = 0;
  private sentBefore = 0;

  constructor(options: ScanOptions, lockLost: () => boolean) {
    this.options = options;
    this.lockLost = lockLost;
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
    const resumed = await this.open();
    try {
      await this.read();
      const assessment = await this.options.assess(this.db, this.current);
      await this.readUsage(assessment);
      await this.complete(assessment);
      return await this.result('complete', resumed);
    } catch (e) {
      const expected = e instanceof JiraError || e instanceof BudgetSpent;
      // A refused sign-in, an empty site or a fault in this code will not mend by carrying on. Anything else might.
      const status = !expected || e instanceof ScanFailed || e instanceof JiraAuthError ? 'failed' : 'partial';
      const closing = this.close(status, this.describe(e));
      if (!expected) {
        // The first fault is the one to show, not a second one met while recording it.
        await closing.catch(() => undefined);
        throw e;
      }
      await closing;
      return await this.result(status, resumed);
    }
  }

  private describe(e: unknown): EstateReason {
    if (e instanceof BudgetSpent) return { code: 'budget', text: `This run used its budget of ${this.options.requestBudget} requests. The next run carries on from here.` };
    if (e instanceof JiraError) return { code: e.name, text: e.message };
    return { code: 'unexpected', text: 'The scan stopped on an unexpected error.' };
  }

  private async close(status: 'partial' | 'failed', error: EstateReason) {
    const r = t.estateScanRun;
    await this.db
      .update(r)
      .set({ status, finishedAt: this.iso(), requestCount: this.sentBefore + this.sent, errors: [error] })
      .where(and(eq(r.id, this.id), eq(r.status, 'running')));
  }

  private async result(status: ScanResult['status'], resumed: boolean): Promise<ScanResult> {
    const u = t.estateScanUnit;
    const units = await this.db.select().from(u).where(eq(u.runId, this.id)).orderBy(u.kind, u.externalId);
    const [run] = await this.db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, this.id));
    return {
      runId: this.id,
      kind: this.current.kind,
      status,
      resumed,
      requests: this.sent,
      left: units.filter((x) => x.state === 'pending').length,
      notRead: units.filter((x) => x.state === 'not-read').map((x) => ({ kind: x.kind, id: x.externalId, reason: x.reason! })),
      errors: run!.errors,
    };
  }

  // -------------------------------------------------------------------------
  // starting

  /** Carries on the last unfinished scan of this kind, or starts one. True when it carried on. */
  private async open(): Promise<boolean> {
    const { site, kind, templateVersion, requestBudget, carryOnDays } = this.options;
    const projectKey = this.options.projectKey ?? null;
    const r = t.estateScanRun;
    const shown = await currentScan(this.db, site);
    const base = shown?.templateVersion === templateVersion && shown.fingerprintVersion === FINGERPRINT_VERSION ? shown : null;
    if (kind === 'delta' && !base) throw new JiraError('A delta needs a complete scan made with this template and these matching rules. Run a full scan first.');

    // This process holds the lock, so a scan that still says `running` was cut off.
    const unfinished = await this.db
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
        await this.db
          .update(r)
          .set({ status: 'failed', finishedAt: this.iso(), errors: [...old.errors, { code: 'replaced', text: 'It was too old to carry on, or what it was based on had changed, so a new scan took its place.' }] })
          .where(eq(r.id, old.id));
    }
    const [run] = carryOn
      ? await this.db.update(r).set({ status: 'running', finishedAt: null, errors: [], requestBudget }).where(eq(r.id, carryOn.id)).returning()
      : await this.db
          .insert(r)
          .values({ site, kind, status: 'running', startedAt: this.iso(), basedOn: kind === 'delta' ? base!.id : null, projectKey, templateVersion, fingerprintVersion: FINGERPRINT_VERSION, requestBudget })
          .returning();
    this.current = run!;
    this.sentBefore = run!.requestCount;
    this.base = kind === 'delta' ? base : null;
    this.say(`${carryOn ? 'Carrying on' : 'Starting'} ${kind} scan ${this.id}`);
    return carryOn !== null;
  }

  // -------------------------------------------------------------------------
  // units

  private async addUnits(tx: Tx | Database, kind: string, ids: Iterable<string>) {
    const rows = [...new Set(ids)].map((externalId) => ({ runId: this.id, kind, externalId }));
    for (const part of batches(rows, 1000)) await tx.insert(t.estateScanUnit).values(part).onConflictDoNothing();
  }

  private async unitsOf(kind: string, state: 'pending' | 'not-read'): Promise<string[]> {
    const u = t.estateScanUnit;
    const rows = await this.db.select({ id: u.externalId }).from(u).where(and(eq(u.runId, this.id), eq(u.kind, kind), eq(u.state, state))).orderBy(u.externalId);
    return rows.map((row) => row.id);
  }

  private async settle(tx: Tx, kind: string, externalId: string, reason: string | null) {
    if (this.lockLost()) throw new ScanFailed('The database connection that held the scan lock was lost. Run the scan again.');
    const u = t.estateScanUnit;
    await tx
      .update(u)
      .set({ state: reason === null ? 'done' : 'not-read', reason })
      .where(and(eq(u.runId, this.id), eq(u.kind, kind), eq(u.externalId, externalId)));
    await tx.update(t.estateScanRun).set({ requestCount: this.sentBefore + this.sent }).where(eq(t.estateScanRun.id, this.id));
  }

  /**
   * Does one unit, unless it is settled already. `fetch` asks Jira, then gives back what to write, or why there is nothing.
   * Nothing is written until the whole unit has been fetched.
   */
  private async unit(kind: string, externalId: string, fetch: () => Promise<((tx: Tx) => Promise<void>) | { notRead: string }>, required = false) {
    await this.addUnits(this.db, kind, [externalId]);
    const u = t.estateScanUnit;
    const [row] = await this.db.select({ state: u.state }).from(u).where(and(eq(u.runId, this.id), eq(u.kind, kind), eq(u.externalId, externalId)));
    if (row!.state !== 'pending') return;
    let outcome: Awaited<ReturnType<typeof fetch>>;
    try {
      outcome = await fetch();
    } catch (e) {
      const reason = refusal(kind, e);
      if (reason === null) throw e;
      if (required) throw new ScanFailed((e as Error).message);
      outcome = { notRead: reason };
    }
    await this.db.transaction(async (tx) => {
      if (typeof outcome === 'function') await outcome(tx);
      await this.settle(tx, kind, externalId, typeof outcome === 'function' ? null : outcome.notRead);
    });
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
    await this.unit('list', 'projects', () => this.readProjects(), true);
    const unlisted = new Set(await this.unitsOf(UNLISTED, 'not-read'));
    const listed = (await this.projects()).filter((p) => !unlisted.has(p.projectId));
    this.say(`${listed.length} projects`);
    await this.unit('list', 'issue-types', async () => {
      const types = (await this.client.issueTypes())
        .filter((x) => !(isReply(x.scope) && x.scope.type === 'PROJECT'))
        .map((x): RawIssueType => ({ id: String(x.id), name: String(x.name), level: Number(x.hierarchyLevel) }));
      return (tx) => this.store(tx, 'site', 'issue-types', types);
    });
    await this.unit('list', 'link-types', async () => {
      const links = (await this.client.linkTypes()).map((x) => ({ name: x.name, inward: x.inward, outward: x.outward }));
      return (tx) => this.store(tx, 'site', 'link-types', links);
    });
    await this.unit('list', 'fields', () => this.readFieldList());
    await this.readAssignments(listed);
    for (const kind of FETCHED) await this.readSchemes(kind);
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

  private async readFieldList() {
    const fields: RawField[] = [];
    for (const f of await this.client.customFields()) {
      const name = String(f.name);
      if (!CUSTOM_FIELDS.some((def) => matchName('field', def.name, name) !== null)) continue;
      const customId = Number(/^customfield_([1-9]\d*)$/.exec(String(f.id))?.[1]);
      if (!Number.isSafeInteger(customId)) throw new JiraError('GET /rest/api/3/field/search: a custom field had an id in another form, so the list was not used.');
      fields.push({ id: String(f.id), name, custom: text((f.schema as Reply).custom), customId });
    }
    return async (tx: Tx) => {
      await this.store(tx, 'site', 'fields', fields);
      await this.found(tx, 'field', fields);
    };
  }

  /** Which schemes each company-managed project uses. A scheme is only named here. Its content is read later, once. */
  private async readAssignments(listed: ProjectRow[]) {
    const ids = listed.filter((p) => p.style === 'company').map((p) => p.projectId);
    const named = (key: string) => (a: Reply) => ({ projectIds: a.projectIds as string[], scheme: a[key] as Reply });
    const readers: Record<(typeof ASSIGNED)[number], (batch: string[]) => Promise<Array<{ projectIds: string[]; scheme: Reply }>>> = {
      'issue-type-scheme': async (b) => (await this.client.issueTypeSchemesOf(b)).map(named('issueTypeScheme')),
      'workflow-scheme': async (b) => (await this.client.workflowSchemesOf(b)).map(named('workflowScheme')),
      'field-scheme': async (b) => (await this.client.fieldSchemesOf(b)).map((a) => ({ projectIds: [String(a.projectId)], scheme: { id: a.schemeId } })),
      'issue-type-screen-scheme': async (b) => (await this.client.screenSchemesOf(b)).map(named('issueTypeScreenScheme')),
    };
    for (const kind of ASSIGNED)
      for (const batch of batches(ids, PROJECT_BATCH))
        // Named by its first project: the list is stored, so a batch is the same when the scan carries on.
        await this.unit('assignments', `${kind}:${batch[0]}`, async () => {
          const uses = new Map<string, string>();
          const schemes: Array<{ id: string; name: string | null }> = [];
          let inline: RawScheme['workflow-scheme'] | null = null;
          for (const { projectIds, scheme } of await readers[kind](batch)) {
            const isDefault = kind === 'workflow-scheme' && scheme.id == null;
            if (!isDefault && !/^[1-9]\d*$/.test(String(scheme.id))) throw new JiraError(`The ${kind} of a project had no usable id, so the list was not used.`);
            if (isDefault) inline = workflowSchemeOf(scheme);
            const id = isDefault ? DEFAULT_WORKFLOW_SCHEME : String(scheme.id);
            schemes.push({ id, name: text(scheme.name) });
            for (const projectId of projectIds) if (batch.includes(projectId)) uses.set(projectId, id);
          }
          return async (tx) => {
            await this.found(tx, kind, schemes);
            if (uses.size > 0) await tx.insert(t.estateProjectScheme).values([...uses].map(([projectId, externalId]) => ({ runId: this.id, projectId, kind, externalId })));
            if (inline) {
              // It has no id to fetch it by, so what came with the project is all there is.
              await this.store(tx, 'workflow-scheme', DEFAULT_WORKFLOW_SCHEME, inline);
              await this.settle(tx, 'workflow-scheme', DEFAULT_WORKFLOW_SCHEME, null);
            }
          };
        });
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
    switch (kind) {
      case 'issue-type-scheme':
        return { raw: { issueTypeIds: await client.issueTypeScheme(id) } };
      case 'workflow-scheme':
        return { raw: workflowSchemeOf(await client.workflowScheme(id)) };
      case 'field-scheme':
        return { raw: { fields: (await client.fieldScheme(id)).map((f) => ({ id: f.fieldId as string, onlyTypes: Array.isArray(f.restrictedToWorkTypes) ? f.restrictedToWorkTypes.map(String) : [] })) } };
      case 'issue-type-screen-scheme':
        return { raw: { screenSchemeOf: Object.fromEntries((await client.issueTypeScreenScheme(id)).map((m) => [String(m.issueTypeId), String(m.screenSchemeId)])) } };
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
      else throw new JiraError('A context named neither a project nor the whole site, so the field was not used.');
    }
    const projectIds = (id: string) => [...(projects.get(id) ?? [])].sort();
    if (old) {
      const named = new Set([...projects.keys(), ...globals]);
      const sameContexts = named.size === old.contexts.length && old.contexts.every((c) => named.has(c.id) && c.global === globals.has(c.id));
      if (sameContexts) return { ...field, contexts: old.contexts.map((c) => ({ ...c, projectIds: projectIds(c.id) })) };
    }

    const types = new Map<string, string[] | 'any'>();
    for (const m of await client.contextIssueTypes(fieldId)) {
      const id = String(m.contextId);
      const sofar = types.get(id) ?? [];
      if (m.isAnyIssueType === true || sofar === 'any') types.set(id, 'any');
      else if (m.issueTypeId != null) types.set(id, [...sofar, String(m.issueTypeId)]);
    }
    const contexts: RawContext[] = [];
    for (const c of await client.contexts(fieldId)) {
      const id = String(c.id);
      const issueTypeIds = types.get(id);
      if (issueTypeIds === undefined) throw new JiraError('A context came without its issue types, so the field was not used.');
      const options = hasOptions(field.custom) ? (await client.options(fieldId, id)).filter((o) => o.disabled !== true && o.optionId == null).map((o) => o.value as string) : null;
      contexts.push({ id, global: c.isGlobalContext === true, issueTypeIds, projectIds: projectIds(id), options });
    }
    return { ...field, contexts };
  }

  /** Jira lists workflows for the whole site, a page at a time. Only those a scheme names are kept. */
  private async readWorkflows() {
    const schemes = await this.stored('workflow-scheme');
    const used = new Set([...schemes.values()].flatMap(({ raw }) => [raw.defaultWorkflow, ...Object.values(raw.workflowOf)]));
    await this.unit('list', 'workflows', async () => {
      const known = this.base ? [...(await this.stored('workflow', this.base.id))].map(([id, w]) => ({ id, name: w.name!, raw: w.raw })) : [];
      const isKnown = [...used].every((name) => known.some((w) => w.name === name));
      const all = isKnown
        ? known
        : (await this.client.workflows())
            // A team-managed project's workflow can have any name, and no scheme uses it.
            .filter((w) => !(isReply(w.scope) && w.scope.type === 'PROJECT'))
            .map((w) => ({ id: String(w.id), name: String(w.name), raw: { statuses: w.statuses, transitions: w.transitions } as RawScheme['workflow'] }));
      const kept = all.filter((w) => used.has(w.name));
      const missing = [...used].filter((name) => !kept.some((w) => w.name === name));
      return async (tx) => {
        for (const w of kept) await this.store(tx, 'workflow', w.id, w.raw, w.name);
        // A scheme names a workflow Jira does not list: the row has its name and nothing read.
        if (missing.length > 0) await tx.insert(t.estateScheme).values(missing.map((name) => ({ runId: this.id, kind: 'workflow' as const, externalId: `name:${name}`, name })));
      };
    });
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

  private async complete(assessment: Assessment) {
    await this.db.transaction(async (tx) => {
      if (this.lockLost()) throw new ScanFailed('The database connection that held the scan lock was lost. Run the scan again.');
      if (this.current.kind === 'full') await this.markGone(tx);
      await assessment.write(tx);
      await tx
        .update(t.estateScanRun)
        .set({ status: 'complete', finishedAt: this.iso(), requestCount: this.sentBefore + this.sent })
        .where(eq(t.estateScanRun.id, this.id));
    });
  }

  /** A project of the last complete scan that this full one does not list has gone. Its row stays, and it comes back if it is listed again. */
  private async markGone(tx: Tx) {
    const before = await currentScan(tx, this.current.site);
    if (!before) return;
    const p = t.estateProject;
    const now = this.iso();
    const listed = tx.select({ id: p.projectId }).from(p).where(eq(p.runId, this.id));
    const gone = await tx.select().from(p).where(and(eq(p.runId, before.id), sql`${p.projectId} not in ${listed}`));
    for (const part of batches(gone, 500)) await tx.insert(p).values(part.map((row) => ({ ...row, runId: this.id, goneAt: row.goneAt ?? now })));
  }
}

function workflowSchemeOf(scheme: Reply): RawScheme['workflow-scheme'] {
  const mappings = scheme.issueTypeMappings ?? {};
  if (typeof scheme.defaultWorkflow !== 'string' || !isReply(mappings) || !Object.values(mappings).every((v) => typeof v === 'string'))
    throw new JiraError('A workflow scheme was not in the expected shape, so it was not used.');
  return { defaultWorkflow: scheme.defaultWorkflow, workflowOf: mappings as Record<string, string> };
}
