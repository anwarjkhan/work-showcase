/**
 * Row checkers for the PTS CSV feed: one pure function per file. A checker looks
 * at one row only. It checks required columns, types, enum values, lengths,
 * patterns and rules between columns of the same row, reports every failing
 * column, and never throws. References between files, uniqueness and the
 * one-request-per-target rule need the whole extract and belong to the importer.
 *
 * Spec: "PTS CSV feed" in the Jira Cloud data model spec.
 */
import type { ActivityRisk, PmNodeLevel, RagStatus } from '@/lib/types';
import type {
  InvestmentRequestLinkRecord,
  InvestmentRequestRecord,
  InvestmentRequestRoute,
  InvestmentRequestStatus,
  LinkTargetType,
  ManifestRecord,
  PortfolioNodeRecord,
  ReportedStatusRecord,
  ReportedStatusTargetType,
} from './records';

export type RowErrorCode = 'missing-required' | 'bad-type' | 'bad-enum' | 'too-long' | 'bad-pattern' | 'bad-email' | 'rule';

export interface RowError {
  column: string;
  code: RowErrorCode;
  /** The value as it arrived (trimmed text columns aside), or null when the cell was empty. */
  value: string | null;
  message: string;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: RowError[] };

/** One parsed row. The parser has already turned an empty cell into null. */
export type RawRow = Readonly<Record<string, string | null>>;

// ---------------------------------------------------------------------------
// Allowed values. Each is one constant so a change from the PTS owner is one line.
// ---------------------------------------------------------------------------

export const ACTIVITY_RISK_VALUES = ['low', 'moderate', 'high'] as const satisfies readonly ActivityRisk[];

/** Placeholder until the PTS owner confirms the route values (spec, "To confirm"). */
export const ROUTE_VALUES = ['formal', 'standalone'] as const satisfies readonly InvestmentRequestRoute[];

/** Placeholder until the PTS owner confirms the status values (spec, "To confirm"). */
export const STATUS_VALUES = ['proposed', 'approved', 'in-delivery', 'closed'] as const satisfies readonly InvestmentRequestStatus[];

/** Statuses that mean the request is approved: `approved_on` is required for these and empty before. */
export const APPROVED_STATUSES: readonly InvestmentRequestStatus[] = ['approved', 'in-delivery', 'closed'];

export const LINK_TARGET_TYPE_VALUES = ['initiative', 'deliverable', 'node'] as const satisfies readonly LinkTargetType[];
export const STATUS_TARGET_TYPE_VALUES = ['investment_request', 'initiative', 'deliverable', 'node'] as const satisfies readonly ReportedStatusTargetType[];
export const RAG_VALUES = ['red', 'amber', 'green'] as const satisfies readonly RagStatus[];
export const NODE_LEVEL_VALUES = ['initiative', 'programme', 'project'] as const satisfies readonly PmNodeLevel[];

/** The route a low-risk request takes. Any other activity risk takes the other route. */
export const STANDALONE_ROUTE: InvestmentRequestRoute = 'standalone';

/** RAG values that need a commentary. */
export const COMMENTARY_REQUIRED_RAG: readonly RagStatus[] = ['red', 'amber'];

export const TITLE_MAX_LENGTH = 255;
export const NAME_MAX_LENGTH = 255;

/** A Jira issue key, for an initiative target. */
export const JIRA_KEY_PATTERN = /^[A-Z][A-Z0-9]+-\d+$/;
export const DELIVERABLE_ID_PATTERN = /^TD-\d+$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const isRealDate = (y: number, m: number, d: number): boolean => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

const cell = (row: RawRow, column: string): string | null => {
  const v = row[column];
  return v === undefined || v === null ? null : v;
};

/** True when the cell holds something other than whitespace. */
const filled = (row: RawRow, column: string): boolean => (cell(row, column) ?? '').trim() !== '';

class Collector {
  readonly errors: RowError[] = [];

  add(column: string, code: RowErrorCode, value: string | null, message: string): void {
    this.errors.push({ column, code, value, message });
  }

  /** Free text. `trim` for single-line columns; multi-line columns keep their text. */
  text(row: RawRow, column: string, opts: { required: boolean; max?: number; trim?: boolean }): string | null {
    const raw = cell(row, column);
    const value = raw === null ? null : opts.trim === false ? raw : raw.trim();
    if (value === null || value.trim() === '') {
      if (opts.required) this.add(column, 'missing-required', raw, `${column} is required`);
      return null;
    }
    const length = [...value].length; // Unicode code points, not UTF-16 units
    if (opts.max !== undefined && length > opts.max) {
      this.add(column, 'too-long', length > 60 ? `${[...value].slice(0, 57).join('')}...` : value, `${column} is ${length} characters; the limit is ${opts.max}`);
      return null;
    }
    return value;
  }

  enumValue<T extends string>(row: RawRow, column: string, allowed: readonly T[], required = true): T | null {
    const raw = cell(row, column);
    const value = raw === null ? null : raw.trim();
    if (value === null || value === '') {
      if (required) this.add(column, 'missing-required', raw, `${column} is required`);
      return null;
    }
    const found = allowed.find((a) => a === value);
    if (found === undefined) {
      this.add(column, 'bad-enum', value, `${column} must be one of: ${allowed.join(', ')}`);
      return null;
    }
    return found;
  }

  email(row: RawRow, column: string): string | null {
    const raw = cell(row, column);
    const value = raw === null ? null : raw.trim().toLowerCase();
    if (value === null || value === '') {
      this.add(column, 'missing-required', raw, `${column} is required`);
      return null;
    }
    const at = value.indexOf('@');
    const domain = at < 0 ? '' : value.slice(at + 1);
    const ok = at > 0 && value.indexOf('@', at + 1) < 0 && !/\s/.test(value) && domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
    if (!ok) {
      this.add(column, 'bad-email', raw, `${column} is not a valid email address`);
      return null;
    }
    return value;
  }

  date(row: RawRow, column: string, required: boolean): string | null {
    const raw = cell(row, column);
    const value = raw === null ? null : raw.trim();
    if (value === null || value === '') {
      if (required) this.add(column, 'missing-required', raw, `${column} is required`);
      return null;
    }
    const m = DATE_PATTERN.exec(value);
    if (!m) {
      this.add(column, 'bad-type', value, `${column} must be a date as YYYY-MM-DD`);
      return null;
    }
    if (!isRealDate(Number(m[1]), Number(m[2]), Number(m[3]))) {
      this.add(column, 'bad-type', value, `${column} is not a real calendar date`);
      return null;
    }
    return value;
  }

  timestamp(row: RawRow, column: string): string | null {
    const raw = cell(row, column);
    const value = raw === null ? null : raw.trim();
    if (value === null || value === '') {
      this.add(column, 'missing-required', raw, `${column} is required`);
      return null;
    }
    const m = TIMESTAMP_PATTERN.exec(value);
    if (!m) {
      this.add(column, 'bad-type', value, `${column} must be a UTC timestamp as YYYY-MM-DDTHH:MM:SSZ`);
      return null;
    }
    const [h, min, s] = [Number(m[4]), Number(m[5]), Number(m[6])];
    if (!isRealDate(Number(m[1]), Number(m[2]), Number(m[3])) || h > 23 || min > 59 || s > 59) {
      this.add(column, 'bad-type', value, `${column} is not a real date and time`);
      return null;
    }
    return value;
  }

  done<T>(build: () => T): Checked<T> {
    return this.errors.length > 0 ? { ok: false, errors: this.errors } : { ok: true, value: build() };
  }
}

/** Runs a checker body and turns an unexpected throw into a failed row. A checker never throws. */
const guarded = <T>(body: (c: Collector) => Checked<T>): Checked<T> => {
  const c = new Collector();
  try {
    return body(c);
  } catch (error) {
    return { ok: false, errors: [{ column: '(row)', code: 'rule', value: null, message: `row could not be checked: ${error instanceof Error ? error.message : String(error)}` }] };
  }
};

// ---------------------------------------------------------------------------
// investment_requests.csv
// ---------------------------------------------------------------------------

export function checkInvestmentRequestRow(row: RawRow): Checked<InvestmentRequestRecord> {
  return guarded((c) => {
    const irRef = c.text(row, 'ir_ref', { required: true, trim: true });
    const title = c.text(row, 'title', { required: true, max: TITLE_MAX_LENGTH, trim: true });
    const objective = c.text(row, 'objective', { required: false, trim: false });
    const ownerEmail = c.email(row, 'owner_email');
    const activityRisk = c.enumValue(row, 'activity_risk', ACTIVITY_RISK_VALUES);
    const route = c.enumValue(row, 'route', ROUTE_VALUES);
    const status = c.enumValue(row, 'status', STATUS_VALUES);
    const approvedOn = c.date(row, 'approved_on', false);
    const ptsUpdatedAt = c.timestamp(row, 'pts_updated_at');
    const theme = c.text(row, 'theme', { required: false, trim: true });

    if (activityRisk !== null && route !== null && (route === STANDALONE_ROUTE) !== (activityRisk === 'low')) {
      c.add('route', 'rule', route, route === STANDALONE_ROUTE ? `route is ${STANDALONE_ROUTE} only when activity_risk is low` : `activity_risk low must take the ${STANDALONE_ROUTE} route`);
    }
    if (status !== null) {
      const approved = APPROVED_STATUSES.includes(status);
      const hasApprovedOn = filled(row, 'approved_on');
      if (approved && !hasApprovedOn) c.add('approved_on', 'rule', null, `approved_on is required when status is ${status}`);
      if (!approved && hasApprovedOn) c.add('approved_on', 'rule', cell(row, 'approved_on'), `approved_on must be empty when status is ${status}`);
    }

    return c.done(() => ({
      irRef: irRef!,
      title: title!,
      objective,
      ownerEmail: ownerEmail!,
      activityRisk: activityRisk!,
      route: route!,
      status: status!,
      approvedOn,
      ptsUpdatedAt: ptsUpdatedAt!,
      theme,
    }));
  });
}

// ---------------------------------------------------------------------------
// investment_request_links.csv
// ---------------------------------------------------------------------------

/** Checks `target_ref` against the form its `target_type` needs. `bad-pattern` when it does not fit. */
function checkTargetRef(c: Collector, ref: string | null, type: string | null, column: string): void {
  if (ref === null || type === null) return;
  if (type === 'initiative' && !JIRA_KEY_PATTERN.test(ref)) {
    c.add(column, 'bad-pattern', ref, `${column} for an initiative must be a Jira issue key such as ABC-123`);
  } else if (type === 'deliverable' && !DELIVERABLE_ID_PATTERN.test(ref)) {
    c.add(column, 'bad-pattern', ref, `${column} for a deliverable must be a Deliverable ID such as TD-123`);
  }
}

export function checkInvestmentRequestLinkRow(row: RawRow): Checked<InvestmentRequestLinkRecord> {
  return guarded((c) => {
    const irRef = c.text(row, 'ir_ref', { required: true, trim: true });
    const targetType = c.enumValue(row, 'target_type', LINK_TARGET_TYPE_VALUES);
    const targetRef = c.text(row, 'target_ref', { required: true, trim: true });
    checkTargetRef(c, targetRef, targetType, 'target_ref');
    return c.done(() => ({ irRef: irRef!, targetType: targetType!, targetRef: targetRef! }));
  });
}

// ---------------------------------------------------------------------------
// reported_status.csv
// ---------------------------------------------------------------------------

export function checkReportedStatusRow(row: RawRow): Checked<ReportedStatusRecord> {
  return guarded((c) => {
    const targetType = c.enumValue(row, 'target_type', STATUS_TARGET_TYPE_VALUES);
    const targetRef = c.text(row, 'target_ref', { required: true, trim: true });
    const periodEnd = c.date(row, 'period_end', true);
    const rag = c.enumValue(row, 'rag', RAG_VALUES);
    const commentary = c.text(row, 'commentary', { required: false, trim: false });
    const forecastEnd = c.date(row, 'forecast_end', false);
    const reportedByEmail = c.email(row, 'reported_by_email');
    const reportedAt = c.timestamp(row, 'reported_at');
    checkTargetRef(c, targetRef, targetType, 'target_ref');

    if (rag !== null && COMMENTARY_REQUIRED_RAG.includes(rag) && !filled(row, 'commentary')) {
      c.add('commentary', 'rule', cell(row, 'commentary'), `commentary is required when rag is ${rag}`);
    }

    return c.done(() => ({
      targetType: targetType!,
      targetRef: targetRef!,
      periodEnd: periodEnd!,
      rag: rag!,
      commentary,
      forecastEnd,
      reportedByEmail: reportedByEmail!,
      reportedAt: reportedAt!,
    }));
  });
}

// ---------------------------------------------------------------------------
// portfolio_nodes.csv
// ---------------------------------------------------------------------------

export function checkPortfolioNodeRow(row: RawRow): Checked<PortfolioNodeRecord> {
  return guarded((c) => {
    const nodeRef = c.text(row, 'node_ref', { required: true, trim: true });
    const level = c.enumValue(row, 'level', NODE_LEVEL_VALUES);
    const name = c.text(row, 'name', { required: true, max: NAME_MAX_LENGTH, trim: true });
    const parentRef = c.text(row, 'parent_ref', { required: false, trim: true });
    const ownerEmail = c.email(row, 'owner_email');
    const plannedStart = c.date(row, 'planned_start', false);
    const plannedEnd = c.date(row, 'planned_end', false);

    if (plannedStart !== null && plannedEnd !== null && plannedEnd < plannedStart) {
      c.add('planned_end', 'rule', plannedEnd, 'planned_end must be on or after planned_start');
    }

    return c.done(() => ({ nodeRef: nodeRef!, level: level!, name: name!, parentRef, ownerEmail: ownerEmail!, plannedStart, plannedEnd }));
  });
}

// ---------------------------------------------------------------------------
// manifest.csv
// ---------------------------------------------------------------------------

export function checkManifestRow(row: RawRow): Checked<ManifestRecord> {
  return guarded((c) => {
    const extractId = c.text(row, 'extract_id', { required: true, trim: true });
    const asOf = c.timestamp(row, 'as_of');
    const file = c.text(row, 'file', { required: true, trim: true });
    const rowCount = checkRowCount(c, row);
    const sha256 = checkSha256(c, row);
    return c.done(() => ({ extractId: extractId!, asOf: asOf!, file: file!, rowCount: rowCount!, sha256: sha256! }));
  });
}

function checkRowCount(c: Collector, row: RawRow): number | null {
  const raw = cell(row, 'row_count');
  const value = raw === null ? null : raw.trim();
  if (value === null || value === '') {
    c.add('row_count', 'missing-required', raw, 'row_count is required');
    return null;
  }
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    c.add('row_count', 'bad-type', value, 'row_count must be a non-negative integer');
    return null;
  }
  return Number(value);
}

function checkSha256(c: Collector, row: RawRow): string | null {
  const raw = cell(row, 'sha256');
  const value = raw === null ? null : raw.trim();
  if (value === null || value === '') {
    c.add('sha256', 'missing-required', raw, 'sha256 is required');
    return null;
  }
  if (!SHA256_PATTERN.test(value)) {
    c.add('sha256', 'bad-pattern', value, 'sha256 must be 64 lower-case hex characters');
    return null;
  }
  return value;
}
