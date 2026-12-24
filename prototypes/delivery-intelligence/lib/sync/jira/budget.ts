/**
 * The hourly points limit (packet 12-13, 4.2). Two parts: the ledger in `sync.budget_use`, where a run reserves
 * points before it spends them, and the meter, which holds the Jira client to the reservation. Every number in the
 * points table is a placeholder estimate.
 */
import { asc, eq, gt } from 'drizzle-orm';
import type { JiraConfig } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { takeBudgetLock } from '../locks';
import { JiraBudgetError, JiraError, JiraLimitError, JiraStepFull } from './errors';
import type { JiraMeter, MeterKind } from './transport';

export type PointsTable = JiraConfig['requestPoints'];
export type BudgetMode = 'backfill' | 'incremental' | 'reconcile' | 'accept' | 'dry-run';
/** The share of the hour a pool draws on: `background` is every mode but incremental. */
export type Pool = 'background' | 'hour';

/** Ten times the costliest single try, so an incremental reservation can always afford one. */
export const MIN_POINTS_PER_HOUR = 10_010;
export const MAX_POINTS_PER_HOUR = 100_000_000;
const HOUR = 3_600_000;
const BACKGROUND_SHARE = 0.7;
const poolOf = (mode: BudgetMode): Pool => (mode === 'incremental' ? 'hour' : 'background');

/** `JIRA_POINTS_PER_HOUR` has no default: every command that calls Jira refuses to start without it. */
export function readPointsPerHour(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const value = (env.JIRA_POINTS_PER_HOUR ?? '').trim();
  const points = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(points >= MIN_POINTS_PER_HOUR && points <= MAX_POINTS_PER_HOUR))
    throw new JiraError(
      `JIRA_POINTS_PER_HOUR is ${value === '' ? 'missing' : 'not valid'} (it must be a whole number from ${MIN_POINTS_PER_HOUR} to ${MAX_POINTS_PER_HOUR}, agreed with the Jira administrator).`,
    );
  return points;
}

/** The most one try of a request can cost. */
export function worstCost(points: PointsTable, kind: string): number {
  const max = points.maxItems[kind as MeterKind];
  if (max === undefined) return costliestTry(points);
  return points.perTry + max * points.perItem[kind as MeterKind];
}
export const costliestTry = (points: PointsTable) =>
  Math.max(...(Object.keys(points.maxItems) as MeterKind[]).map((kind) => points.perTry + points.maxItems[kind] * points.perItem[kind]));

export interface LedgerRow {
  reservedAt: Date;
  mode: BudgetMode;
  /** What was used, or what was reserved while the reservation is open. */
  points: number;
}

function remaining(rows: LedgerRow[], pointsPerHour: number, pool: Pool) {
  let used = 0,
    background = 0;
  for (const row of rows) {
    used += row.points;
    if (poolOf(row.mode) === 'background') background += row.points;
  }
  const left = pointsPerHour - used;
  return pool === 'hour' ? left : Math.min(left, Math.floor(BACKGROUND_SHARE * pointsPerHour) - background);
}

const inWindow = (rows: LedgerRow[], now: Date) => rows.filter((r) => r.reservedAt.getTime() > now.getTime() - HOUR);

/**
 * When the pool can grant at least `needed` points again: null when it can now. It is an hour after the oldest
 * reservations that have to leave the window first.
 */
export function poolFreeAt(all: LedgerRow[], pointsPerHour: number, pool: Pool, now: Date, needed: number): Date | null {
  const rows = inWindow(all, now).sort((a, b) => a.reservedAt.getTime() - b.reservedAt.getTime());
  if (remaining(rows, pointsPerHour, pool) >= needed) return null;
  for (let i = 0; i < rows.length; i++)
    if (remaining(rows.slice(i + 1), pointsPerHour, pool) >= needed) return new Date(rows[i]!.reservedAt.getTime() + HOUR);
  return new Date(now.getTime() + HOUR);
}

export async function readLedger(db: Database, now: Date): Promise<LedgerRow[]> {
  const rows = await db
    .select()
    .from(t.budgetUse)
    .where(gt(t.budgetUse.reservedAt, new Date(now.getTime() - HOUR).toISOString()))
    .orderBy(asc(t.budgetUse.reservedAt));
  return rows.map((r) => ({ reservedAt: new Date(r.reservedAt), mode: r.mode as BudgetMode, points: r.pointsUsed ?? r.pointsReserved }));
}

export type Reserved = { granted: number; id: string } | { granted: 0; freeAt: Date };

/** One reservation, in a short transaction of its own on the lock connection. */
export async function reserve(
  db: Database,
  { runId, mode, now, pointsPerHour, points }: { runId: string | null; mode: BudgetMode; now: Date; pointsPerHour: number; points: PointsTable },
): Promise<Reserved> {
  return db.transaction(async (tx) => {
    await takeBudgetLock(tx);
    const rows = await readLedger(tx, now);
    const cap = Math.ceil((mode === 'incremental' ? 0.1 : 0.25) * pointsPerHour);
    const granted = Math.min(remaining(rows, pointsPerHour, poolOf(mode)), cap);
    const needed = costliestTry(points);
    if (granted < needed) return { granted: 0 as const, freeAt: poolFreeAt(rows, pointsPerHour, poolOf(mode), now, needed) ?? now };
    const [row] = await tx
      .insert(t.budgetUse)
      .values({ runId, mode, reservedAt: now.toISOString(), pointsReserved: granted })
      .returning({ id: t.budgetUse.id });
    return { granted, id: row!.id };
  });
}

export async function closeReservation(db: Database, id: string, used: number, now: Date) {
  await db
    .update(t.budgetUse)
    .set({ pointsUsed: used, releasedAt: now.toISOString() })
    .where(eq(t.budgetUse.id, id));
}

export interface Grant {
  id: string;
  grant: number;
}

export interface MeterSession {
  points: PointsTable;
  first: Grant;
  /** A new reservation for the same run, or null when the ledger refuses. */
  reserveAgain(): Promise<Grant | null>;
  close(step: Grant, used: number): Promise<void>;
}

export interface RunMeter extends JiraMeter {
  /** Takes the first reservation. A meter that has not been started lets nothing through. */
  start(session: MeterSession): void;
  /**
   * What happens when the next try does not fit the grant. `again`: close the step, reserve again and go on.
   * `stop`: throw `JiraStepFull` before the request, for a backfill step to commit first.
   */
  policy: 'again' | 'stop';
  /** Closes the step and opens the next. False when the ledger refuses. */
  nextStep(): Promise<boolean>;
  /** Closes the open step, if any, and ends the session. */
  finish(): Promise<void>;
  /** Rate-limit warnings seen in headers during this session. */
  readonly nearLimit: number;
  /** Points used in the open step. */
  readonly usedInStep: number;
  /** Whether the worst try of `label` still fits in the open step's grant. */
  fits(label: string): boolean;
}

export function createRunMeter(): RunMeter {
  let session: MeterSession | undefined;
  let step: Grant | undefined;
  let used = 0;
  let grant = 0;
  let nearLimit = 0;
  /** Jira's own word on what is left, from its last `X-RateLimit-Remaining`. */
  let jiraLeft: number | undefined;
  /** When Jira says its window resets, from its last `X-RateLimit-Reset`. */
  let jiraReset: Date | undefined;
  const charge = (cost: number) => {
    used += cost;
  };
  async function close() {
    const open = step;
    step = undefined;
    grant = 0;
    if (open && session) await session.close(open, used);
    used = 0;
  }
  const meter: RunMeter = {
    policy: 'again',
    get nearLimit() {
      return nearLimit;
    },
    get usedInStep() {
      return used;
    },
    fits(label) {
      return Boolean(session && step) && used + worstCost(session!.points, label) <= grant;
    },
    start(next) {
      // One client serves one run at a time: two runs on one meter would charge each other's grants.
      if (session) throw new JiraError('This Jira client is already serving a run.');
      session = next;
      step = next.first;
      grant = next.first.grant;
      used = 0;
      nearLimit = 0;
      jiraLeft = undefined;
      jiraReset = undefined;
      meter.policy = 'again';
    },
    async nextStep() {
      if (!session) return false;
      await close();
      const next = await session.reserveAgain();
      if (!next) return false;
      step = next;
      grant = next.grant;
      return true;
    },
    async finish() {
      try {
        await close();
      } finally {
        session = undefined;
      }
    },
    async beforeRequest(label) {
      if (!session) throw new JiraError('No points are reserved for this request.');
      const worst = worstCost(session.points, label);
      // A new reservation of ours cannot give back what Jira says is gone.
      // This is the line that stops the try; the grant below follows the packet rule and is never the one that does.
      if (jiraLeft !== undefined && worst > jiraLeft) throw new JiraLimitError(jiraReset);
      while (used + worst > grant) {
        if (meter.policy === 'stop' && step) throw new JiraStepFull();
        if (!(await meter.nextStep())) throw new JiraBudgetError();
      }
    },
    afterResponse(_label, headers) {
      if (!session) return;
      charge(session.points.perTry);
      const left = headers.get('x-ratelimit-remaining');
      if (left !== null && /^\d+$/.test(left.trim())) {
        jiraLeft = Number(left);
        grant = Math.min(grant, used + jiraLeft);
      }
      const reset = readReset(headers.get('x-ratelimit-reset'));
      if (reset) jiraReset = reset;
      for (const name of ['x-ratelimit-limit', 'x-ratelimit-reset', 'x-ratelimit-nearlimit', 'ratelimit-reason'])
        if (headers.get(name) !== null) {
          nearLimit += 1;
          break;
        }
    },
    items(label, items) {
      if (!session) return;
      charge(items * (session.points.perItem[label as MeterKind] ?? 1));
    },
  };
  return meter;
}

/**
 * `X-RateLimit-Reset` as an instant. Atlassian sends an ISO 8601 time; a bare number is not trusted, because it could
 * be seconds from now or since 1970. Anything else is ignored, and the schedule falls back on its retry steps.
 */
export function readReset(value: string | null): Date | undefined {
  const text = value?.trim() ?? '';
  if (!text || /^\d+(\.\d+)?$/.test(text)) return undefined;
  const at = Date.parse(text);
  return Number.isFinite(at) ? new Date(at) : undefined;
}

export const isRunMeter = (meter: JiraMeter): meter is RunMeter => 'start' in meter && 'finish' in meter;
