/**
 * The pilot's measures and, once the pilot runs, what it measured.
 *
 * Until a baseline is measured, `PILOT_MEASUREMENTS` is empty and the Pilot
 * evidence screen draws each chart as an empty frame: the real axes, no values.
 * Nothing here is invented. To wire in the measured baseline, fill the fields
 * below as the pilot records them (weeks not yet measured stay `null`), and set
 * `source` and `measuredTo`. The screen then draws the measured values and
 * labels them as measured; `pilotProblems` (unit-tested) rejects values the
 * charts cannot show honestly.
 */
import type { IsoDate } from '@/lib/types';

/** The eight pilot weeks (design section 8). */
export const PILOT_WEEKS = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'] as const;

/** What happens in each week, for the pilot shape strip. */
export function pilotWeekPhase(index: number): 'connect' | 'assisted' | 'review' {
  return index < 2 ? 'connect' : index < 7 ? 'assisted' : 'review';
}

/** One value per pilot week, in order; `null` for a week not measured (yet). Shorter than eight is fine. */
export type PilotWeekly = readonly (number | null)[];

export type EffortReportId = 'status' | 'pack';

export interface EffortPair {
  /** Minutes as people work today, timed over two reporting cycles. */
  baseline: number | null;
  /** Minutes in the assisted weeks, for the same people and reports. */
  assisted: number | null;
}

export interface PilotMeasurements {
  /** Where the figures come from, e.g. "Pilot time log and usage records". Required once anything is filled. */
  source: string | null;
  /** The last day the figures cover. Required once anything is filled. */
  measuredTo: IsoDate | null;
  /** Minutes per report. */
  effort: Record<EffortReportId, EffortPair>;
  /** Open data-quality exceptions at the end of each week. */
  exceptions: PilotWeekly;
  /** Share of agent drafts accepted without edits, percent. */
  accepted: PilotWeekly;
  /** Programme managers using the tool that week. */
  users: PilotWeekly;
}

/** Nothing measured yet. Replace values here as the pilot measures them. */
export const PILOT_MEASUREMENTS: PilotMeasurements = {
  source: null,
  measuredTo: null,
  effort: {
    status: { baseline: null, assisted: null },
    pack: { baseline: null, assisted: null },
  },
  exceptions: [],
  accepted: [],
  users: [],
};

export const EFFORT_REPORTS: ReadonlyArray<{ id: EffortReportId; label: string }> = [
  { id: 'status', label: 'Weekly status report' },
  { id: 'pack', label: 'Governance pack' },
];

export type PilotMeasureId = 'effort' | 'exceptions' | 'accepted' | 'users';
export type WeeklyMeasureId = Exclude<PilotMeasureId, 'effort'>;

export interface PilotMeasureDefinition {
  id: PilotMeasureId;
  title: string;
  description: string;
  /** When and how the frame fills, shown inside the empty chart. */
  fills: string;
  /** Fixed top of the value axis, when the scale is known before any value is (percent, head count). */
  max?: number;
  ticks?: number;
  unit?: 'percent' | 'minutes';
}

export const PILOT_MEASURES: readonly PilotMeasureDefinition[] = [
  {
    id: 'effort',
    title: 'Minutes per report',
    description: 'Baseline against assisted, per weekly status report and per governance pack',
    fills: 'Baseline timed in W1 and W2; assisted from W3 to W7.',
    unit: 'minutes',
  },
  {
    id: 'exceptions',
    title: 'Exception counts over time',
    description: 'Open data-quality exceptions per pilot week',
    fills: 'One bar per week from W1, counted from the data-quality checks.',
  },
  {
    id: 'accepted',
    title: 'Drafts accepted without edits',
    description: 'Share of agent drafts a programme manager accepted unchanged',
    fills: 'One bar per week from W3, when drafts start.',
    max: 100,
    ticks: 4,
    unit: 'percent',
  },
  {
    id: 'users',
    title: 'Weekly users',
    description: 'Programme managers using the tool each week',
    fills: 'One bar per week from W1.',
    max: 6,
    ticks: 3,
  },
];

export type MeasureState = 'not-measured' | 'partly-measured' | 'measured';

const filled = (v: number | null | undefined): v is number => typeof v === 'number';

/** How much of a measure has values. */
export function measureState(id: PilotMeasureId, m: PilotMeasurements = PILOT_MEASUREMENTS): MeasureState {
  const values: (number | null | undefined)[] =
    id === 'effort'
      ? EFFORT_REPORTS.flatMap((r) => [m.effort[r.id].baseline, m.effort[r.id].assisted])
      : PILOT_WEEKS.map((_, i) => m[id][i]);
  const count = values.filter(filled).length;
  return count === 0 ? 'not-measured' : count === values.length ? 'measured' : 'partly-measured';
}

/** The weekly series padded to eight weeks, `null` where not measured. */
export function weeklySeries(id: WeeklyMeasureId, m: PilotMeasurements = PILOT_MEASUREMENTS): (number | null)[] {
  return PILOT_WEEKS.map((_, i) => {
    const v = m[id][i];
    return filled(v) ? v : null;
  });
}

/** True when the pilot has measured anything at all. */
export function anythingMeasured(m: PilotMeasurements = PILOT_MEASUREMENTS): boolean {
  return PILOT_MEASURES.some((d) => measureState(d.id, m) !== 'not-measured');
}

/** Values the charts cannot show honestly. Empty when the measurements are fit to show. */
export function pilotProblems(m: PilotMeasurements): string[] {
  const out: string[] = [];
  const bad = (n: number) => !Number.isFinite(n) || n < 0;
  for (const r of EFFORT_REPORTS) {
    for (const side of ['baseline', 'assisted'] as const) {
      const v = m.effort[r.id][side];
      if (filled(v) && bad(v)) out.push(`effort.${r.id}.${side} must be a non-negative number of minutes.`);
    }
    if (filled(m.effort[r.id].assisted) && !filled(m.effort[r.id].baseline)) out.push(`effort.${r.id}: an assisted figure needs its baseline first.`);
  }
  for (const d of PILOT_MEASURES) {
    if (d.id === 'effort') continue;
    const series = m[d.id];
    if (series.length > PILOT_WEEKS.length) out.push(`${d.id} has ${series.length} weeks; the pilot has ${PILOT_WEEKS.length}.`);
    series.forEach((v, i) => {
      if (!filled(v)) return;
      if (bad(v)) out.push(`${d.id} ${PILOT_WEEKS[i] ?? `week ${i + 1}`} must be a non-negative number.`);
      else if (d.max !== undefined && v > d.max) out.push(`${d.id} ${PILOT_WEEKS[i] ?? `week ${i + 1}`} is ${v}, above the chart's ${d.max}.`);
      else if (d.id !== 'accepted' && !Number.isInteger(v)) out.push(`${d.id} ${PILOT_WEEKS[i] ?? `week ${i + 1}`} must be a whole number.`);
    });
  }
  if (anythingMeasured(m)) {
    if (!m.source?.trim()) out.push('source is required once any figure is filled: say where the figures come from.');
    if (!m.measuredTo) out.push('measuredTo is required once any figure is filled.');
  }
  return out;
}
