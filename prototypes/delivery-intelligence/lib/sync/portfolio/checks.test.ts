import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_RISK_VALUES,
  APPROVED_STATUSES,
  ROUTE_VALUES,
  STATUS_VALUES,
  checkInvestmentRequestLinkRow,
  checkInvestmentRequestRow,
  checkManifestRow,
  checkPortfolioNodeRow,
  checkReportedStatusRow,
  type Checked,
  type RawRow,
  type RowError,
} from './checks';

/** Asserts the row failed with exactly these (column, code) pairs and no others. */
function expectErrors(result: Checked<unknown>, expected: Array<[string, RowError['code']]>): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  const got = result.errors.map((e) => `${e.column}:${e.code}`).sort();
  expect(got).toEqual(expected.map(([c, k]) => `${c}:${k}`).sort());
}

const sha = 'a'.repeat(64);

// ---------------------------------------------------------------------------
// investment_requests.csv
// ---------------------------------------------------------------------------

const validRequest: RawRow = {
  ir_ref: 'IR-1042',
  title: 'FRTB SA capital uplift',
  objective: 'Move SA calculation to the strategic engine,\nretiring the tactical spreadsheet',
  owner_email: 'j.smith@example.com',
  activity_risk: 'high',
  route: 'formal',
  status: 'approved',
  approved_on: '2026-09-15',
  pts_updated_at: '2026-11-24T09:12:00Z',
  theme: 'Market risk capital',
};
const req = (over: Record<string, string | null>): RawRow => ({ ...validRequest, ...over });

describe('checkInvestmentRequestRow', () => {
  it('accepts a fully valid row', () => {
    expect(checkInvestmentRequestRow(validRequest)).toEqual({
      ok: true,
      value: {
        irRef: 'IR-1042',
        title: 'FRTB SA capital uplift',
        objective: 'Move SA calculation to the strategic engine,\nretiring the tactical spreadsheet',
        ownerEmail: 'j.smith@example.com',
        activityRisk: 'high',
        route: 'formal',
        status: 'approved',
        approvedOn: '2026-09-15',
        ptsUpdatedAt: '2026-11-24T09:12:00Z',
        theme: 'Market risk capital',
      },
    });
  });

  it('accepts a row with only the required columns', () => {
    const r = checkInvestmentRequestRow({ ...validRequest, objective: null, theme: null, status: 'proposed', approved_on: null });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatchObject({ objective: null, theme: null, approvedOn: null });
  });

  it('accepts a row that has no theme or objective column at all', () => {
    const { objective: _o, theme: _t, ...rest } = validRequest;
    expect(checkInvestmentRequestRow(rest).ok).toBe(true);
  });

  it.each(['ir_ref', 'title', 'owner_email', 'activity_risk', 'route', 'status', 'pts_updated_at'])('reports %s as missing-required when empty', (column) => {
    expectErrors(checkInvestmentRequestRow(req({ [column]: null })), [[column, 'missing-required']]);
  });

  it('treats a whitespace-only required value as missing', () => {
    expectErrors(checkInvestmentRequestRow(req({ title: '   ' })), [['title', 'missing-required']]);
  });

  it('reports a title over 255 characters as too-long, and accepts exactly 255', () => {
    expectErrors(checkInvestmentRequestRow(req({ title: 'x'.repeat(256) })), [['title', 'too-long']]);
    expect(checkInvestmentRequestRow(req({ title: 'x'.repeat(255) })).ok).toBe(true);
  });

  it.each([
    ['activity_risk', 'critical'],
    ['route', 'express'],
    ['status', 'on-hold'],
  ])('reports %s %s as bad-enum', (column, value) => {
    // a bad activity_risk or route is not also run through the route rule, so only bad-enum is expected
    expectErrors(checkInvestmentRequestRow(req({ [column]: value })), [[column, 'bad-enum']]);
  });

  it('counts a title in Unicode characters, not UTF-16 units (255 emoji pass, 256 fail)', () => {
    expect(checkInvestmentRequestRow(req({ title: '🚀'.repeat(255) })).ok).toBe(true);
    expectErrors(checkInvestmentRequestRow(req({ title: '🚀'.repeat(256) })), [['title', 'too-long']]);
  });

  it('is exact about case in enum values', () => {
    expectErrors(checkInvestmentRequestRow(req({ activity_risk: 'High' })), [['activity_risk', 'bad-enum']]);
  });

  it.each(['not-an-email', 'a@b', 'two@@example.com', 'a b@example.com', '@example.com', 'a@.com'])('reports owner_email %s as bad-email', (value) => {
    expectErrors(checkInvestmentRequestRow(req({ owner_email: value })), [['owner_email', 'bad-email']]);
  });

  it('lower-cases and trims the email', () => {
    const r = checkInvestmentRequestRow(req({ owner_email: '  J.Smith@Example.COM ' }));
    expect(r.ok && r.value.ownerEmail).toBe('j.smith@example.com');
  });

  it('reports a date that is not a calendar date as bad-type (2026-02-30)', () => {
    expectErrors(checkInvestmentRequestRow(req({ approved_on: '2026-02-30' })), [['approved_on', 'bad-type']]);
  });

  it('reports a date in the wrong shape as bad-type', () => {
    expectErrors(checkInvestmentRequestRow(req({ approved_on: '15/09/2026' })), [['approved_on', 'bad-type']]);
  });

  it('reports a timestamp with an offset as bad-type', () => {
    expectErrors(checkInvestmentRequestRow(req({ pts_updated_at: '2026-11-24T09:12:00+01:00' })), [['pts_updated_at', 'bad-type']]);
  });

  it('reports a timestamp with no Z, or an impossible time, as bad-type', () => {
    expectErrors(checkInvestmentRequestRow(req({ pts_updated_at: '2026-11-24T09:12:00' })), [['pts_updated_at', 'bad-type']]);
    expectErrors(checkInvestmentRequestRow(req({ pts_updated_at: '2026-11-24T25:12:00Z' })), [['pts_updated_at', 'bad-type']]);
  });

  it('rule: a standalone route needs activity_risk low', () => {
    expectErrors(checkInvestmentRequestRow(req({ route: 'standalone' })), [['route', 'rule']]);
  });

  it('rule: activity_risk low must take the standalone route', () => {
    expectErrors(checkInvestmentRequestRow(req({ activity_risk: 'low', route: 'formal' })), [['route', 'rule']]);
  });

  it('accepts low with standalone', () => {
    expect(checkInvestmentRequestRow(req({ activity_risk: 'low', route: 'standalone' })).ok).toBe(true);
  });

  it.each(APPROVED_STATUSES)('rule: approved_on is required when status is %s', (status) => {
    expectErrors(checkInvestmentRequestRow(req({ status, approved_on: null })), [['approved_on', 'rule']]);
  });

  it('rule: approved_on must be empty when status is proposed', () => {
    expectErrors(checkInvestmentRequestRow(req({ status: 'proposed', approved_on: '2026-09-15' })), [['approved_on', 'rule']]);
  });

  it('keeps the placeholder value lists in step with lib/types.ts', () => {
    expect([...ACTIVITY_RISK_VALUES]).toEqual(['low', 'moderate', 'high']);
    expect([...ROUTE_VALUES].sort()).toEqual(['formal', 'standalone']);
    expect([...STATUS_VALUES].sort()).toEqual(['approved', 'closed', 'in-delivery', 'proposed']);
    expect(APPROVED_STATUSES.every((s) => (STATUS_VALUES as readonly string[]).includes(s))).toBe(true);
  });

  it('reports a row that breaks three rules at once with three errors', () => {
    // bad email, route rule (high risk but standalone), approved_on present while proposed
    const r = checkInvestmentRequestRow(req({ owner_email: 'nobody', route: 'standalone', status: 'proposed' }));
    expectErrors(r, [['owner_email', 'bad-email'], ['route', 'rule'], ['approved_on', 'rule']]);
  });

  it('never throws, and reports every required column of an empty row', () => {
    expect(() => checkInvestmentRequestRow({})).not.toThrow();
    expectErrors(checkInvestmentRequestRow({}), [
      ['ir_ref', 'missing-required'],
      ['title', 'missing-required'],
      ['owner_email', 'missing-required'],
      ['activity_risk', 'missing-required'],
      ['route', 'missing-required'],
      ['status', 'missing-required'],
      ['pts_updated_at', 'missing-required'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// investment_request_links.csv
// ---------------------------------------------------------------------------

const validLink: RawRow = { ir_ref: 'IR-1042', target_type: 'deliverable', target_ref: 'TD-1001' };
const link = (over: Record<string, string | null>): RawRow => ({ ...validLink, ...over });

describe('checkInvestmentRequestLinkRow', () => {
  it('accepts a fully valid row', () => {
    expect(checkInvestmentRequestLinkRow(validLink)).toEqual({ ok: true, value: { irRef: 'IR-1042', targetType: 'deliverable', targetRef: 'TD-1001' } });
  });

  it.each(['ir_ref', 'target_type', 'target_ref'])('reports %s as missing-required when empty', (column) => {
    expectErrors(checkInvestmentRequestLinkRow(link({ [column]: null })), [[column, 'missing-required']]);
  });

  it('reports an unknown target_type as bad-enum', () => {
    expectErrors(checkInvestmentRequestLinkRow(link({ target_type: 'epic' })), [['target_type', 'bad-enum']]);
  });

  it('accepts an initiative with a Jira key', () => {
    expect(checkInvestmentRequestLinkRow(link({ target_type: 'initiative', target_ref: 'DEMO-2' })).ok).toBe(true);
  });

  it.each(['demo-2', 'DEMO2', '2-DEMO', 'DEMO-', 'TD 1'])('reports initiative target_ref %s as bad-pattern', (value) => {
    expectErrors(checkInvestmentRequestLinkRow(link({ target_type: 'initiative', target_ref: value })), [['target_ref', 'bad-pattern']]);
  });

  it.each(['td-1001', 'TD1001', 'TD-', 'DEMO-2', 'TD-10a'])('reports deliverable target_ref %s as bad-pattern', (value) => {
    expectErrors(checkInvestmentRequestLinkRow(link({ target_ref: value })), [['target_ref', 'bad-pattern']]);
  });

  it('accepts any non-empty text for a node', () => {
    expect(checkInvestmentRequestLinkRow(link({ target_type: 'node', target_ref: 'anything at all 7' })).ok).toBe(true);
  });

  it('does not check the pattern when target_type is itself bad', () => {
    expectErrors(checkInvestmentRequestLinkRow(link({ target_type: 'epic', target_ref: 'x' })), [['target_type', 'bad-enum']]);
  });

  it('reports a row that breaks three rules at once with three errors', () => {
    expectErrors(checkInvestmentRequestLinkRow({ ir_ref: null, target_type: 'epic', target_ref: null }), [
      ['ir_ref', 'missing-required'],
      ['target_type', 'bad-enum'],
      ['target_ref', 'missing-required'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// reported_status.csv
// ---------------------------------------------------------------------------

const validStatus: RawRow = {
  target_type: 'deliverable',
  target_ref: 'TD-1001',
  period_end: '2026-11-30',
  rag: 'amber',
  commentary: 'Vendor test window slipped two weeks; recovery plan agreed',
  forecast_end: '2027-04-14',
  reported_by_email: 'j.smith@example.com',
  reported_at: '2026-11-25T14:30:00Z',
};
const stat = (over: Record<string, string | null>): RawRow => ({ ...validStatus, ...over });

describe('checkReportedStatusRow', () => {
  it('accepts a fully valid row', () => {
    expect(checkReportedStatusRow(validStatus)).toEqual({
      ok: true,
      value: {
        targetType: 'deliverable',
        targetRef: 'TD-1001',
        periodEnd: '2026-11-30',
        rag: 'amber',
        commentary: 'Vendor test window slipped two weeks; recovery plan agreed',
        forecastEnd: '2027-04-14',
        reportedByEmail: 'j.smith@example.com',
        reportedAt: '2026-11-25T14:30:00Z',
      },
    });
  });

  it('accepts green with no commentary and no forecast', () => {
    const r = checkReportedStatusRow(stat({ rag: 'green', commentary: null, forecast_end: null }));
    expect(r.ok && r.value).toMatchObject({ commentary: null, forecastEnd: null });
  });

  it.each(['target_type', 'target_ref', 'period_end', 'rag', 'reported_by_email', 'reported_at'])('reports %s as missing-required when empty', (column) => {
    expectErrors(checkReportedStatusRow(stat({ [column]: null })), [[column, 'missing-required']]);
  });

  it('reports an unknown target_type and an unknown rag as bad-enum', () => {
    expectErrors(checkReportedStatusRow(stat({ target_type: 'epic', target_ref: 'x' })), [['target_type', 'bad-enum']]);
    expectErrors(checkReportedStatusRow(stat({ rag: 'blue' })), [['rag', 'bad-enum']]);
  });

  it('accepts investment_request and node targets with any text', () => {
    expect(checkReportedStatusRow(stat({ target_type: 'investment_request', target_ref: 'IR-1077' })).ok).toBe(true);
    expect(checkReportedStatusRow(stat({ target_type: 'node', target_ref: 'NODE-1' })).ok).toBe(true);
  });

  it('reports a deliverable target_ref that is not TD-<digits> as bad-pattern', () => {
    expectErrors(checkReportedStatusRow(stat({ target_ref: 'DEMO-2' })), [['target_ref', 'bad-pattern']]);
  });

  it('reports an initiative target_ref that is not a Jira key as bad-pattern', () => {
    expectErrors(checkReportedStatusRow(stat({ target_type: 'initiative', target_ref: 'TD 1' })), [['target_ref', 'bad-pattern']]);
  });

  it('reports a bad email as bad-email', () => {
    expectErrors(checkReportedStatusRow(stat({ reported_by_email: 'j.smith' })), [['reported_by_email', 'bad-email']]);
  });

  it('reports dates that are not real as bad-type', () => {
    expectErrors(checkReportedStatusRow(stat({ period_end: '2026-02-30' })), [['period_end', 'bad-type']]);
    expectErrors(checkReportedStatusRow(stat({ forecast_end: '2027-13-01' })), [['forecast_end', 'bad-type']]);
  });

  it('reports a timestamp with an offset as bad-type', () => {
    expectErrors(checkReportedStatusRow(stat({ reported_at: '2026-11-25T14:30:00+00:00' })), [['reported_at', 'bad-type']]);
  });

  it.each(['red', 'amber'])('rule: commentary is required when rag is %s', (rag) => {
    expectErrors(checkReportedStatusRow(stat({ rag, commentary: null })), [['commentary', 'rule']]);
  });

  it('keeps line breaks in commentary', () => {
    const r = checkReportedStatusRow(stat({ commentary: 'line one\nline two' }));
    expect(r.ok && r.value.commentary).toBe('line one\nline two');
  });

  it('reports a row that breaks three rules at once with three errors', () => {
    expectErrors(checkReportedStatusRow(stat({ rag: 'red', commentary: null, period_end: '2026-02-30', reported_by_email: 'nobody' })), [
      ['commentary', 'rule'],
      ['period_end', 'bad-type'],
      ['reported_by_email', 'bad-email'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// portfolio_nodes.csv
// ---------------------------------------------------------------------------

const validNode: RawRow = {
  node_ref: 'NODE-2',
  level: 'project',
  name: 'Ledger export',
  parent_ref: 'NODE-1',
  owner_email: 'a.patel@example.com',
  planned_start: '2026-01-12',
  planned_end: '2027-04-14',
};
const node = (over: Record<string, string | null>): RawRow => ({ ...validNode, ...over });

describe('checkPortfolioNodeRow', () => {
  it('accepts a fully valid row', () => {
    expect(checkPortfolioNodeRow(validNode)).toEqual({
      ok: true,
      value: { nodeRef: 'NODE-2', level: 'project', name: 'Ledger export', parentRef: 'NODE-1', ownerEmail: 'a.patel@example.com', plannedStart: '2026-01-12', plannedEnd: '2027-04-14' },
    });
  });

  it('accepts a top node with no parent and no dates', () => {
    const r = checkPortfolioNodeRow(node({ parent_ref: null, planned_start: null, planned_end: null }));
    expect(r.ok && r.value).toMatchObject({ parentRef: null, plannedStart: null, plannedEnd: null });
  });

  it.each(['node_ref', 'level', 'name', 'owner_email'])('reports %s as missing-required when empty', (column) => {
    expectErrors(checkPortfolioNodeRow(node({ [column]: null })), [[column, 'missing-required']]);
  });

  it('reports a level outside the PmNode levels as bad-enum', () => {
    expectErrors(checkPortfolioNodeRow(node({ level: 'theme' })), [['level', 'bad-enum']]);
  });

  it('reports a name over 255 characters as too-long', () => {
    expectErrors(checkPortfolioNodeRow(node({ name: 'n'.repeat(256) })), [['name', 'too-long']]);
  });

  it('reports a bad email as bad-email', () => {
    expectErrors(checkPortfolioNodeRow(node({ owner_email: 'a.patel' })), [['owner_email', 'bad-email']]);
  });

  it('reports dates that are not real as bad-type', () => {
    expectErrors(checkPortfolioNodeRow(node({ planned_start: '2026-02-30' })), [['planned_start', 'bad-type']]);
    expectErrors(checkPortfolioNodeRow(node({ planned_end: 'soon' })), [['planned_end', 'bad-type']]);
  });

  it('rule: planned_end is on or after planned_start', () => {
    expectErrors(checkPortfolioNodeRow(node({ planned_start: '2027-05-01', planned_end: '2027-04-14' })), [['planned_end', 'rule']]);
    expect(checkPortfolioNodeRow(node({ planned_start: '2027-04-14', planned_end: '2027-04-14' })).ok).toBe(true);
  });

  it('does not run the date rule when a date is itself bad', () => {
    expectErrors(checkPortfolioNodeRow(node({ planned_start: '2026-02-30', planned_end: '2026-01-01' })), [['planned_start', 'bad-type']]);
  });

  it('reports a row that breaks three rules at once with three errors', () => {
    expectErrors(checkPortfolioNodeRow(node({ level: 'theme', owner_email: 'x', planned_start: '2027-05-01', planned_end: '2027-04-14' })), [
      ['level', 'bad-enum'],
      ['owner_email', 'bad-email'],
      ['planned_end', 'rule'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// manifest.csv
// ---------------------------------------------------------------------------

const validManifest: RawRow = { extract_id: 'pts-20261126-1730', as_of: '2026-11-26T17:30:00Z', file: 'investment_requests.csv', row_count: '10', sha256: sha };
const man = (over: Record<string, string | null>): RawRow => ({ ...validManifest, ...over });

describe('checkManifestRow', () => {
  it('accepts a fully valid row', () => {
    expect(checkManifestRow(validManifest)).toEqual({
      ok: true,
      value: { extractId: 'pts-20261126-1730', asOf: '2026-11-26T17:30:00Z', file: 'investment_requests.csv', rowCount: 10, sha256: sha },
    });
  });

  it('accepts a row_count of 0', () => {
    const r = checkManifestRow(man({ row_count: '0' }));
    expect(r.ok && r.value.rowCount).toBe(0);
  });

  it.each(['extract_id', 'as_of', 'file', 'row_count', 'sha256'])('reports %s as missing-required when empty', (column) => {
    expectErrors(checkManifestRow(man({ [column]: null })), [[column, 'missing-required']]);
  });

  it.each(['-1', '1.5', 'ten', '1e3', '0x10'])('reports row_count %s as bad-type', (value) => {
    expectErrors(checkManifestRow(man({ row_count: value })), [['row_count', 'bad-type']]);
  });

  it.each([['a'.repeat(63)], ['a'.repeat(65)], ['A'.repeat(64)], ['g'.repeat(64)]])('reports sha256 %s as bad-pattern', (value) => {
    expectErrors(checkManifestRow(man({ sha256: value })), [['sha256', 'bad-pattern']]);
  });

  it('reports as_of with an offset as bad-type', () => {
    expectErrors(checkManifestRow(man({ as_of: '2026-11-26T17:30:00+01:00' })), [['as_of', 'bad-type']]);
  });

  it('reports a row that breaks three rules at once with three errors', () => {
    expectErrors(checkManifestRow(man({ as_of: 'yesterday', row_count: '-2', sha256: 'abc' })), [
      ['as_of', 'bad-type'],
      ['row_count', 'bad-type'],
      ['sha256', 'bad-pattern'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// The sample extracts
// ---------------------------------------------------------------------------

const FIXTURES = path.join(__dirname, 'fixtures');

/** A strict RFC 4180 reader for the tests: throws on a quote inside an unquoted field or an unterminated quote. */
function parseCsv(text: string): RawRow[] {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;
  let quotedField = false;
  const endField = () => {
    record.push(field);
    field = '';
    quotedField = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else field += ch;
    } else if (ch === '"') {
      if (field !== '' || quotedField) throw new Error(`stray quote at offset ${i}`);
      inQuotes = true;
      quotedField = true;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\n') {
      endField();
      records.push(record);
      record = [];
    } else if (ch !== '\r') {
      if (quotedField) throw new Error(`text after closing quote at offset ${i}`);
      field += ch;
    }
  }
  if (inQuotes) throw new Error('unterminated quote');
  if (field !== '' || record.length > 0) {
    endField();
    records.push(record);
  }
  const [header, ...rows] = records;
  if (!header) return [];
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] === undefined || r[i] === '' ? null : r[i]!])));
}

const readExtract = (id: string, file: string): RawRow[] => parseCsv(fs.readFileSync(path.join(FIXTURES, id, file), 'utf8'));
const fileHash = (id: string, file: string): string => createHash('sha256').update(fs.readFileSync(path.join(FIXTURES, id, file))).digest('hex');

const checkers = {
  'investment_requests.csv': checkInvestmentRequestRow,
  'investment_request_links.csv': checkInvestmentRequestLinkRow,
  'reported_status.csv': checkReportedStatusRow,
  'portfolio_nodes.csv': checkPortfolioNodeRow,
} as const;

function failuresIn(id: string): Array<{ file: string; line: number; errors: RowError[] }> {
  const out: Array<{ file: string; line: number; errors: RowError[] }> = [];
  for (const [file, check] of Object.entries(checkers)) {
    if (!fs.existsSync(path.join(FIXTURES, id, file))) continue;
    readExtract(id, file).forEach((row, i) => {
      const r = check(row);
      if (!r.ok) out.push({ file, line: i + 2, errors: r.errors });
    });
  }
  return out;
}

describe('sample extracts', () => {
  const valid = ['pts-20261126-1730', 'pts-20261127-0900', 'pts-older', 'pts-mass-delete'];

  it.each(valid)('%s: every row passes its checker, and the manifest matches the files', (id) => {
    expect(failuresIn(id)).toEqual([]);
    const manifest = readExtract(id, 'manifest.csv');
    expect(manifest.length).toBeGreaterThan(0);
    for (const row of manifest) {
      const m = checkManifestRow(row);
      expect(m.ok).toBe(true);
      if (!m.ok) continue;
      expect(m.value.extractId).toBe(id);
      expect(m.value.sha256).toBe(fileHash(id, m.value.file));
      expect(m.value.rowCount).toBe(readExtract(id, m.value.file).length);
    }
  });

  it('the 1730 and 0900 extracts differ as described: one request removed, one status row replaced', () => {
    const refs = (id: string) => readExtract(id, 'investment_requests.csv').map((r) => r.ir_ref);
    expect(refs('pts-20261126-1730')).toHaveLength(10);
    expect(refs('pts-20261127-0900')).toEqual(refs('pts-20261126-1730').slice(0, 9));
    const key = (r: RawRow) => `${r.target_type}|${r.target_ref}|${r.period_end}`;
    const a = readExtract('pts-20261126-1730', 'reported_status.csv');
    const b = readExtract('pts-20261127-0900', 'reported_status.csv');
    expect(b.map(key)).toEqual(a.map(key));
    const changed = b.filter((r, i) => r.reported_at !== a[i]!.reported_at);
    expect(changed).toHaveLength(1);
    expect(changed[0]!.reported_at! > a[1]!.reported_at!).toBe(true);
  });

  it('pts-mass-delete drops 3 of the 10 requests', () => {
    const kept = readExtract('pts-mass-delete', 'investment_requests.csv').map((r) => r.ir_ref);
    const before = readExtract('pts-20261126-1730', 'investment_requests.csv').map((r) => r.ir_ref);
    expect(before.filter((r) => !kept.includes(r))).toHaveLength(3);
  });

  it('pts-older has an as_of earlier than pts-20261126-1730', () => {
    const asOf = (id: string) => readExtract(id, 'manifest.csv')[0]!.as_of!;
    expect(asOf('pts-older') < asOf('pts-20261126-1730')).toBe(true);
  });

  it('pts-bad-manifest has one sha256 that does not match its file', () => {
    const manifest = readExtract('pts-bad-manifest', 'manifest.csv');
    const mismatched = manifest.filter((r) => r.sha256 !== fileHash('pts-bad-manifest', r.file!));
    expect(mismatched.map((r) => r.file)).toEqual(['investment_request_links.csv']);
    expect(manifest.every((r) => checkManifestRow(r).ok)).toBe(true);
  });

  it('pts-bad-structure has a missing header and a stray quote, and its manifest is otherwise right', () => {
    const header = fs.readFileSync(path.join(FIXTURES, 'pts-bad-structure', 'investment_requests.csv'), 'utf8').split('\n')[0]!.split(',');
    expect(header).not.toContain('owner_email');
    expect(() => readExtract('pts-bad-structure', 'reported_status.csv')).toThrow(/stray quote/);
    for (const r of readExtract('pts-bad-structure', 'manifest.csv')) expect(r.sha256).toBe(fileHash('pts-bad-structure', r.file!));
  });

  it('pts-bad-rows has valid structure and exactly five failing rows of different kinds', () => {
    const failures = failuresIn('pts-bad-rows');
    expect(failures).toHaveLength(5);
    const kinds = failures.flatMap((f) => f.errors.map((e) => `${e.column}:${e.code}`)).sort();
    expect(kinds).toEqual(['approved_on:rule', 'commentary:rule', 'owner_email:bad-email', 'period_end:bad-type', 'route:rule']);
    for (const r of readExtract('pts-bad-rows', 'manifest.csv')) expect(r.sha256).toBe(fileHash('pts-bad-rows', r.file!));
  });

  it('pts-bad-rows has one target claimed by two requests and a link to an unknown ir_ref', () => {
    const links = readExtract('pts-bad-rows', 'investment_request_links.csv');
    expect(links.every((l) => checkInvestmentRequestLinkRow(l).ok)).toBe(true);
    const claims = links.filter((l) => l.target_ref === 'TD-2001');
    expect(new Set(claims.map((l) => l.ir_ref)).size).toBe(2);
    const refs = new Set(readExtract('pts-bad-rows', 'investment_requests.csv').map((r) => r.ir_ref));
    expect(links.filter((l) => !refs.has(l.ir_ref!)).map((l) => l.ir_ref)).toEqual(['IR-9999']);
  });
});
