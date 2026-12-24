/**
 * How fresh a source's data is, and the words the top bar says about it (packet 12, section 5).
 *
 * Pure and client-safe: it imports only the terminology and types, so the label can use it in the static build. The
 * browser works out the state from the built `asOf`, so a static build goes stale without a rebuild.
 *
 * The label states the data's time ("Jira, as of 09:04"), not a count of minutes, so the words stay true on a page
 * left open with only one timer (review 12.3, S1).
 */
import { terms } from '@/lib/config/terminology';
import type { FreshnessFailureKind, IsoDateTime, PortfolioMeta, ProjectFreshness, SourceFreshness, SourceSystemId } from '@/lib/types';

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

/** The loaded project whose latest good run is oldest (rule 2). Ties go to the first key. */
export function oldestProject(projects: readonly ProjectFreshness[]): (ProjectFreshness & { asOf: IsoDateTime }) | null {
  let oldest: (ProjectFreshness & { asOf: IsoDateTime }) | null = null;
  for (const p of projects) if (p.asOf !== null && (!oldest || Date.parse(p.asOf) < Date.parse(oldest.asOf))) oldest = p as ProjectFreshness & { asOf: IsoDateTime };
  return oldest;
}

/** "4 min", "25 h", "3 days": an age, for the tooltip worked out when it is shown. */
export function ageText(ageMs: number): string {
  const minutes = Math.max(0, Math.floor(ageMs / MINUTE_MS));
  if (minutes < 120) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(at: number, timeZone: string | undefined) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (type: string) => p.find((x) => x.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, day: Number(get('day')), month: Number(get('month')), time: `${get('hour')}:${get('minute')}` };
}

/**
 * The data's time, in the browser's own zone unless `timeZone` is given: "09:04" today, "23 Dec 09:04" on another day.
 */
export function timeText(at: number, now: number, timeZone?: string): string {
  const a = parts(at, timeZone);
  if (a.date === parts(now, timeZone).date) return a.time;
  return `${a.day} ${MONTHS[a.month - 1]} ${a.time}`;
}

/** The words a newer failure adds (rule 5). */
export const FAILURE_WORDS: Readonly<Record<FreshnessFailureKind, string>> = {
  failed: 'last sync failed',
  budget: 'over the hourly limit',
  paused: 'waiting for a person',
};
const KINDS: readonly FreshnessFailureKind[] = ['failed', 'budget', 'paused'];

/** What the label shows for one source. */
export interface FreshnessItem {
  system: SourceSystemId;
  state: FreshnessState | 'waiting';
  /** The whole sentence, words only: "Jira, stale: as of 08:37 (PAY), last sync failed (CARD), 3 records could not be read". */
  text: string;
  /** The first part, which may be shortened on a narrow screen: "Jira, stale: as of 08:37 (PAY)". */
  head: string;
  /** The failure words, never shortened: "last sync failed (CARD)". */
  suffixes: string[];
  /** `head` and `suffixes`, without the unreadable records. */
  lead: string;
  /** "3 records could not be read", or null when every record was read. */
  unreadableText: string | null;
  /** The as-of the state was worked out from, for the tooltip's age; null when nothing loaded. */
  asOf: IsoDateTime | null;
  /** When the state changes by itself (a fresh source turns stale, a clock problem clears), in milliseconds; null otherwise. */
  changeAt: number | null;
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
const named = (keys: readonly string[]) => (keys.length > 0 ? ` (${keys.join(', ')})` : '');

/** The head for a state worked out from one as-of. */
function headOf(name: string, state: FreshnessState, asOf: IsoDateTime | null, now: number, project: string, timeZone: string | undefined): string {
  if (state === 'not-loaded') return `${name}, not loaded${project}`;
  if (state === 'clock-problem') return `${name}, clock problem: dated after this computer's clock`;
  const time = timeText(Date.parse(asOf!), now, timeZone);
  return state === 'stale' ? `${name}, stale: as of ${time}${project}` : `${name}, as of ${time}`;
}

function changeOf(state: FreshnessState, asOf: IsoDateTime | null, limitMinutes: number): number | null {
  if (state === 'fresh') return staleAt(asOf!, limitMinutes);
  // A clock problem clears by itself once the browser's clock comes within a minute of the data (review 12.3, N3).
  if (state === 'clock-problem') return Date.parse(asOf!) - CLOCK_TOLERANCE_MS;
  return null;
}

/**
 * One source's words at `now` (rules 1 to 6).
 *
 * With projects (Jira), each project counts on its own (review 12.3, M1 and M2):
 * - a project that has never loaded is the oldest there is, so the source reads "not loaded (CARD)";
 * - a project whose backfill waits for a person is left out of the age, and named in "waiting for a person (PAY)";
 *   only when every project waits does the source read "waiting for a person", with the oldest time;
 * - the others give the age, the stale state and the timer, from the oldest of them;
 * - every newer failure adds its words, naming its projects.
 */
export function describeSource(f: SourceFreshness, now: number, timeZone?: string): FreshnessItem {
  const name = terms.systems[f.system];
  const unreadable = unreadableList(f.unreadable ?? []);
  const unreadableCount = new Set(unreadable.map((u) => u.key)).size;
  const unreadableText = unreadableCount > 0 ? `${plural(unreadableCount, 'record', 'records')} could not be read` : null;
  // A project waits when its own entry says so, or when the source lists it (`waitingForPerson`).
  const projects = (f.projects ?? []).map((p) => ((f.waitingForPerson ?? []).includes(p.key) && !p.waiting ? { ...p, waiting: true } : p));
  const suffixes: string[] = [];
  let state: FreshnessItem['state'];
  let head: string;
  let asOf: IsoDateTime | null;
  let changeAt: number | null;

  if (projects.length === 0) {
    // The portfolio feed, or Jira runs from before 12.1, which name no project.
    asOf = f.asOf;
    state = freshness(asOf, now, f.limitMinutes);
    head = headOf(name, state, asOf, now, '', timeZone);
    changeAt = changeOf(state, asOf, f.limitMinutes);
    if (f.lastFailure) suffixes.push(FAILURE_WORDS[f.lastFailure.kind]);
  } else {
    const waiting = projects.filter((p) => p.waiting).map((p) => p.key);
    const active = projects.filter((p) => !p.waiting);
    const pool = active.length > 0 ? active : projects;
    const notLoaded = pool.filter((p) => p.asOf === null).map((p) => p.key);
    const oldest = oldestProject(pool);
    asOf = oldest?.asOf ?? null;
    if (notLoaded.length > 0) {
      state = 'not-loaded';
      changeAt = null;
      head = `${name}, not loaded${named(notLoaded)}`;
    } else {
      state = freshness(asOf, now, f.limitMinutes);
      changeAt = changeOf(state, asOf, f.limitMinutes);
      head = headOf(name, state, asOf, now, named([oldest!.key]), timeZone);
    }
    if (active.length === 0) {
      // Every project waits for a person: that is the news, with the oldest time.
      state = 'waiting';
      changeAt = null;
      head = `${name}, waiting for a person${named(waiting)}, ${notLoaded.length > 0 ? 'not loaded' : `as of ${timeText(Date.parse(asOf!), now, timeZone)}`}`;
    }
    for (const kind of KINDS) {
      const keys = projects.filter((p) => p.lastFailure?.kind === kind || (kind === 'paused' && p.waiting)).map((p) => p.key);
      // When every project waits, the head already says so.
      if (kind === 'paused' && active.length === 0) continue;
      if (keys.length > 0) suffixes.push(`${FAILURE_WORDS[kind]}${named(keys)}`);
    }
  }
  const lead = [head, ...suffixes].join(', ');
  return {
    system: f.system,
    state,
    text: unreadableText ? `${lead}, ${unreadableText}` : lead,
    head,
    suffixes,
    lead,
    unreadableText,
    asOf,
    changeAt,
    unreadable,
    unreadableCount,
  };
}

/** Sample data is never called stale (rule 7). */
export const isSample = (meta: Pick<PortfolioMeta, 'sourceKind'>) => meta.sourceKind === 'synthetic' || meta.sourceKind === 'stub';

/**
 * Every item the label shows. A Jira build with no Jira entry says "Jira, not loaded" (rule 5); the portfolio feed
 * shows once it has an entry, loaded or not. Sample data gives no items.
 */
export function describeMeta(meta: Pick<PortfolioMeta, 'sourceKind' | 'freshness'>, now: number, timeZone?: string): FreshnessItem[] {
  if (isSample(meta)) return [];
  const items: FreshnessItem[] = [];
  for (const system of LABELLED) {
    const f = meta.freshness.find((s) => s.system === system);
    if (f) items.push(describeSource(f, now, timeZone));
    else if (system === 'work-tracker') {
      const text = `${terms.systems[system]}, not loaded`;
      items.push({ system, state: 'not-loaded', text, head: text, suffixes: [], lead: text, unreadableText: null, asOf: null, changeAt: null, unreadable: [], unreadableCount: 0 });
    }
  }
  return items;
}

/** The next instant any shown item changes by itself, or null. The label sets one timer for it. */
export function nextChange(items: FreshnessItem[]): number | null {
  let next: number | null = null;
  for (const i of items) if (i.changeAt !== null && (next === null || i.changeAt < next)) next = i.changeAt;
  return next;
}
