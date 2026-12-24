import { NOT_RECORDED } from '@/lib/recorded';
import type { DemoClock, IsoDate, IsoDateTime } from '@/lib/types';

/**
 * The demo clock is fixed so every screen shows the same thing on every run.
 * Never call `new Date()` for business logic: take a `DemoClock` parameter, or
 * read it from the store with `useClock()`.
 */
export const DEMO_TODAY: IsoDate = '2027-03-08';

export type ClockMode = 'demo' | 'real';

/** A `DemoClock` that also says whether it is the fixed demo clock or a real one. */
export interface AppClock extends DemoClock {
  readonly mode: ClockMode;
}

export const DEMO_CLOCK: AppClock = Object.freeze({
  today: DEMO_TODAY,
  now: '2027-03-08T09:00:00.000Z',
  timeZone: 'UTC',
  mode: 'demo',
});

/**
 * A clock for the instant `at`. The only place a `Date` becomes a clock: `today`
 * is the calendar date at `at` in `timeZone` (an IANA zone), `now` is `at` as ISO.
 */
export function realClock(at: Date, timeZone = 'UTC'): AppClock {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return Object.freeze({ today: `${part('year')}-${part('month')}-${part('day')}`, now: at.toISOString(), timeZone, mode: 'real' });
}

/**
 * Which clock the app uses, from `APP_CLOCK` (baked in at build time through
 * next.config.ts). Unset means `demo`, unless `DATA_SOURCE` is `db`, which means `real`.
 */
export function clockMode(): ClockMode {
  // Written out in full so Next can replace these two reads in the browser bundle.
  const value = process.env.APP_CLOCK;
  const source = process.env.DATA_SOURCE;
  if (value === undefined || value === '') return source === 'db' ? 'real' : 'demo';
  if (value === 'demo' || value === 'real') return value;
  throw new Error(`APP_CLOCK must be "demo" or "real" (got "${value}").`);
}

const DAY_MS = 86_400_000;

/** Whole days from `a` to `b` (positive when b is later). Accepts dates or timestamps. */
export function daysBetween(a: IsoDate | IsoDateTime, b: IsoDate | IsoDateTime): number {
  return Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY_MS);
}

/** `date` plus `days` (may be negative), as an ISO date. */
export function addDays(date: IsoDate, days: number): IsoDate {
  return new Date(Date.parse(date.slice(0, 10)) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Three-letter month names. Fixed here so every runtime prints "Sep", never "Sept". */
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Formats an ISO date for display, e.g. "8 Mar 2027" (UTC).
 * Built by hand rather than through the locale API so the server render and
 * every browser produce identical text.
 */
export function formatDate(date: IsoDate | IsoDateTime | null, opts: { withYear?: boolean } = {}): string {
  if (date === null) return NOT_RECORDED;
  const d = new Date(date.length === 10 ? `${date}T00:00:00Z` : date);
  const dayAndMonth = `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}`;
  return opts.withYear === false ? dayAndMonth : `${dayAndMonth} ${d.getUTCFullYear()}`;
}
