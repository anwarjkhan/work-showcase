/**
 * Freshness of a database with no snapshot row (packet 12, section 5): what the top bar's label reads.
 *
 * - Jira is as of the **start** of the oldest of the projects' latest successful runs, never their finish (rule 1).
 * - The newest failed or paused run of a project that started after that project's latest success is its last
 *   failure: `budget` when it stopped on the hourly budget or on Jira's own rate-limit header (`jira-limit`).
 * - The records those runs could not read are their errors that carry an `issueKey` of the project: the key and the
 *   error code only, never the message or value, and never a key `sync.withheld_ref` withholds.
 * - A project whose backfill waits for a person (P1) is listed by key.
 *
 * Server-only: `DbSource` calls it before the build.
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import type { FreshnessFailureKind, SourceFreshness, SourceSystemId } from '@/lib/types';
import type { Database } from './client';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Timestamps come back from Postgres as text ("2027-03-08 09:00:00+00"). */
function iso(value: string | Date): string {
  if (value instanceof Date) return value.toISOString();
  const normalised = value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
  return new Date(normalised).toISOString();
}

/** Stop codes that mean "over the hourly limit": our ledger (`budget`), and Jira's own header (`jira-limit`, 12.2 review M1). */
export const LIMIT_CODES: readonly string[] = ['budget', 'jira-limit'];

/** Minutes after which a system's data is stale. Only Jira and the portfolio feed sync; the rest are daily sample feeds. */
export function limitMinutesFor(system: SourceSystemId): number {
  return system === 'work-tracker' ? JIRA_CONFIG.staleAfterMinutes : PORTFOLIO_FEED.staleAfterMinutes;
}

/** A source that is only as of its finish time: a snapshot build keeps today's behaviour (`asOf = lastSyncedAt`). */
export function finishedOnly(system: SourceSystemId, lastSyncedAt: string, recordCount: number): SourceFreshness {
  return { system, asOf: lastSyncedAt, lastSyncedAt, recordCount, projects: [], lastFailure: null, unreadable: [], waitingForPerson: [], limitMinutes: limitMinutesFor(system) };
}

const KEY = /^[A-Z][A-Z0-9]{1,9}-\d+$/;
const CODE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

type Latest = {
  key: string;
  id: string;
  started_at: string;
  errors: unknown;
};
type Failure = {
  key: string;
  status: 'failed' | 'paused' | 'rejected';
  finished_at: string;
  started_at: string;
  limit_stop: boolean;
};

function failureOf(rows: Failure[]): SourceFreshness['lastFailure'] {
  // The newest of them, by start.
  const newest = [...rows].sort((a, b) => Date.parse(iso(b.started_at)) - Date.parse(iso(a.started_at)))[0];
  if (!newest) return null;
  const kind: FreshnessFailureKind = newest.status === 'paused' ? 'paused' : newest.limit_stop ? 'budget' : 'failed';
  return { at: iso(newest.finished_at), kind };
}

/**
 * The Jira entry, or null when no Jira run has succeeded. `newest` is the newest succeeded Jira run (by finish), which
 * gives the footer's finish time and record count as before.
 */
export async function jiraFreshness(tx: Tx, newest: { finishedAt: string; recordCount: number; startedAt: string }): Promise<SourceFreshness> {
  const latest = (
    await tx.execute<Latest>(sql`
      select distinct on (k) k as key, r.id, r.started_at, r.errors
      from sync.sync_run r, unnest(r.project_keys) k
      where r.source = 'jira' and r.status = 'succeeded'
      order by k, r.started_at desc, r.id`)
  ).rows;
  const failures = (
    await tx.execute<Failure>(sql`
      select distinct on (k) k as key, f.status, f.finished_at, f.started_at,
        exists (select 1 from jsonb_array_elements(case when jsonb_typeof(f.errors) = 'array' then f.errors else '[]'::jsonb end) e
                where e->>'code' in (${sql.join(LIMIT_CODES.map((c) => sql`${c}`), sql`, `)})) as limit_stop
      from sync.sync_run f
      cross join lateral unnest(f.project_keys) as k
      join (
        select k2 as key, max(s.started_at) as good
        from sync.sync_run s cross join lateral unnest(s.project_keys) as k2
        where s.source = 'jira' and s.status = 'succeeded'
        group by k2
      ) g on g.key = k
      where f.source = 'jira' and f.status in ('failed', 'paused') and f.started_at > g.good
      order by k, f.started_at desc, f.id`)
  ).rows;
  const waiting = (
    await tx.execute<{ key: string }>(sql`
      select project_key as key from sync.backfill_position
      where paused_run_id is not null and completed_at is null
      order by project_key`)
  ).rows.map((r) => r.key);
  const withheld = new Set((await tx.execute<{ ref_hash: string }>(sql`select ref_hash from sync.withheld_ref`)).rows.map((r) => r.ref_hash));

  const projects = latest.map((l) => ({ key: l.key, asOf: iso(l.started_at) }));
  const unreadable: SourceFreshness['unreadable'] = [];
  const seen = new Set<string>();
  for (const l of latest) {
    if (!Array.isArray(l.errors)) continue;
    for (const e of l.errors as Array<Record<string, unknown>>) {
      const key = e?.issueKey;
      const code = e?.code;
      // Key and code only, and only a key of this project that is not withheld as restricted.
      if (typeof key !== 'string' || typeof code !== 'string' || !KEY.test(key) || !CODE.test(code)) continue;
      if (key.slice(0, key.lastIndexOf('-')) !== l.key || withheld.has(hash(`key:${key}`))) continue;
      const id = `${key} ${code}`;
      if (seen.has(id)) continue;
      seen.add(id);
      unreadable.push({ key, code });
    }
  }
  unreadable.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }) || a.code.localeCompare(b.code, 'en'));

  // The oldest project counts (rule 2). A run from before 12.1 names no project: then the newest run's start.
  const asOf = projects.length > 0 ? projects.reduce((o, p) => (Date.parse(p.asOf) < Date.parse(o.asOf) ? p : o)).asOf : iso(newest.startedAt);
  return {
    system: 'work-tracker',
    asOf,
    lastSyncedAt: iso(newest.finishedAt),
    recordCount: newest.recordCount,
    projects,
    lastFailure: failureOf(failures),
    unreadable,
    waitingForPerson: waiting,
    limitMinutes: limitMinutesFor('work-tracker'),
  };
}

/** The portfolio feed: as of the extract's as-of, with the newest failed, rejected or paused import after it. */
export async function portfolioFreshness(tx: Tx, newest: { finishedAt: string; recordCount: number; startedAt: string; asOf: string | null }): Promise<SourceFreshness> {
  const failures = (
    await tx.execute<Failure>(sql`
      select '' as key, f.status, f.finished_at, f.started_at, false as limit_stop
      from sync.sync_run f
      where f.source = 'portfolio-csv' and f.status in ('failed', 'paused', 'rejected')
        and f.started_at > (select max(s.started_at) from sync.sync_run s where s.source = 'portfolio-csv' and s.status = 'succeeded')
      order by f.started_at desc, f.id
      limit 1`)
  ).rows;
  return {
    ...finishedOnly('portfolio-system', iso(newest.finishedAt), newest.recordCount),
    asOf: iso(newest.asOf ?? newest.finishedAt),
    lastFailure: failureOf(failures),
  };
}
