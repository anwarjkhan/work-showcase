/**
 * How fresh a source's data is, and the words the top bar says about it (packet 12, section 5).
 *
 * Pure and client-safe: it imports only the terminology and types, so the label can use it in the static build. The browser works out
 * the age from the built `asOf`, so a static build ages correctly without a rebuild.
 */
import { terms } from '@/lib/config/terminology';
import type { FreshnessFailureKind, IsoDateTime, PortfolioMeta, SourceFreshness, SourceSystemId } from '@/lib/types';

export type FreshnessState = 'fresh' | 'stale' | 'clock-problem' | 'not-loaded';

/** An `asOf` this far after the browser's clock, or less, is still read as now: clocks drift a little. */
export const CLOCK_TOLERANCE_MS = 60_000;

const MINUTE_MS = 60_000;

const ms = (at: number | Date | string): number => (typeof at === 'number' ? at : typeof at === 'string' ? Date.parse(at) : at.getTime());

/**
 * `asOf` is the start of the last good run (or the extract's as-of). Under `limitMinutes` is fresh; at exactly the
 * limit, to the millisecond, it is stale. An `asOf` more than a minute after `now` is a clock problem.
 */
export function freshness(asOf: IsoDateTime | null | undefined, now: number | Date | string, limitMinutes: number): FreshnessState {
  if (!asOf) return 'not-loaded';
  const at = Date.parse(asOf);
  if (Number.isNaN(at)) return 'not-loaded';
  const age = ms(now) - at;
  if (-age > CLOCK_TOLERANCE_MS) return 'clock-problem';
  return age >= limitMinutes * MINUTE_MS ? 'stale' : 'fresh';
}

/** The instant the data turns stale, in milliseconds. */
export function staleAt(asOf: IsoDateTime, limitMinutes: number): number {
  return Date.parse(asOf) + limitMinutes * MINUTE_MS;
}

/** The project the label names: the one whose latest good run is oldest (rule 2). Ties go to the first key. */
export function oldestProject(projects: SourceFreshness['projects']): string | null {
  let oldest: SourceFreshness['projects'][number] | null = null;
  for (const p of projects) if (!oldest || Date.parse(p.asOf) < Date.parse(oldest.asOf)) oldest = p;
  return oldest?.key ?? null;
}

/** "4 min", "25 h", "3 days": the age in the largest unit that keeps it readable. */
export function ageText(ageMs: number): string {
  const minutes = Math.max(0, Math.floor(ageMs / MINUTE_MS));
  if (minutes < 120) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

/** The words a newer failure adds (rule 5). */
export const FAILURE_WORDS: Readonly<Record<FreshnessFailureKind, string>> = {
  failed: 'last sync failed',
  budget: 'over the hourly limit',
  paused: 'waiting for a person',
};

/** What the label shows for one source. */
export interface FreshnessItem {
  system: SourceSystemId;
  state: FreshnessState | 'waiting';
  /** The whole sentence, words only: "Jira, stale: 27 min old (PAY), last sync failed, 3 records could not be read". */
  text: string;
  /** The sentence without the unreadable records: "Jira, stale: 27 min old (PAY), last sync failed". */
  lead: string;
  /** "3 records could not be read", or null when every record was read. */
  unreadableText: string | null;
  /** When a fresh item turns stale, in milliseconds; null otherwise. */
  staleAt: number | null;
  /** Issue keys and codes only. */
  unreadable: { key: string; code: string }[];
  /** How many records could not be read: distinct issue keys. */
  unreadableCount: number;
}

/** The sources a label speaks for: the two that sync. Other systems appear only in sample data. */
const LABELLED: readonly SourceSystemId[] = ['work-tracker', 'portfolio-system'];

const KEY = /^[A-Z][A-Z0-9]{1,9}-\d+$/;
const CODE = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;

/**
 * The list of unreadable records, cut down to an issue key and an error code that look like one. Anything else
 * (a message, a value, a field) is not shown, even if a source put it there.
 */
export function unreadableList(list: SourceFreshness['unreadable']): { key: string; code: string }[] {
  const seen = new Set<string>();
  const out: { key: string; code: string }[] = [];
  for (const u of list) {
    if (typeof u?.key !== 'string' || typeof u?.code !== 'string' || !KEY.test(u.key) || !CODE.test(u.code)) continue;
    const id = `${u.key} ${u.code}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ key: u.key, code: u.code });
  }
  return out;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One source's words at `now` (rules 1 to 6). */
export function describeSource(f: SourceFreshness, now: number): FreshnessItem {
  const name = terms.systems[f.system];
  const unreadable = unreadableList(f.unreadable ?? []);
  const unreadableCount = new Set(unreadable.map((u) => u.key)).size;
  const suffixes: string[] = [];
  if (f.lastFailure) suffixes.push(FAILURE_WORDS[f.lastFailure.kind]);
  const unreadableText = unreadableCount > 0 ? `${plural(unreadableCount, 'record', 'records')} could not be read` : null;
  const waiting = f.waitingForPerson ?? [];
  let state: FreshnessItem['state'] = freshness(f.asOf, now, f.limitMinutes);
  let head: string;
  if (waiting.length > 0) {
    // P1: the backfill waits for a person, so its age says nothing useful.
    state = 'waiting';
    head = `${name}, waiting for a person (${waiting.join(', ')})`;
    const i = suffixes.indexOf(FAILURE_WORDS.paused);
    if (i >= 0) suffixes.splice(i, 1);
  } else if (state === 'not-loaded') head = `${name}, not loaded`;
  else if (state === 'clock-problem') head = `${name}, clock problem: dated after this computer's clock`;
  else {
    const age = ageText(now - Date.parse(f.asOf));
    const project = oldestProject(f.projects ?? []);
    head = state === 'stale' ? `${name}, stale: ${age} old${project ? ` (${project})` : ''}` : `${name}, ${age} ago`;
  }
  const lead = [head, ...suffixes].join(', ');
  return {
    system: f.system,
    state,
    text: unreadableText ? `${lead}, ${unreadableText}` : lead,
    lead,
    unreadableText,
    staleAt: state === 'fresh' ? staleAt(f.asOf, f.limitMinutes) : null,
    unreadable,
    unreadableCount,
  };
}

/** Sample data is never called stale (rule 7). */
export const isSample = (meta: Pick<PortfolioMeta, 'sourceKind'>) => meta.sourceKind === 'synthetic' || meta.sourceKind === 'stub';

/**
 * Every item the label shows. A Jira build with no Jira entry says "Jira, not loaded" (rule 5); the portfolio feed
 * shows only once it has loaded. Sample data gives no items.
 */
export function describeMeta(meta: Pick<PortfolioMeta, 'sourceKind' | 'freshness'>, now: number): FreshnessItem[] {
  if (isSample(meta)) return [];
  const items: FreshnessItem[] = [];
  for (const system of LABELLED) {
    const f = meta.freshness.find((s) => s.system === system);
    if (f) items.push(describeSource(f, now));
    else if (system === 'work-tracker') {
      const text = `${terms.systems[system]}, not loaded`;
      items.push({ system, state: 'not-loaded', text, lead: text, unreadableText: null, staleAt: null, unreadable: [], unreadableCount: 0 });
    }
  }
  return items;
}

/** The next instant any shown item turns stale, or null. The label sets one timer for it. */
export function nextChange(items: FreshnessItem[]): number | null {
  let next: number | null = null;
  for (const i of items) if (i.staleAt !== null && (next === null || i.staleAt < next)) next = i.staleAt;
  return next;
}
