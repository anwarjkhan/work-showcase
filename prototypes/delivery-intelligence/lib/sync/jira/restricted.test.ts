/**
 * Packet 13, section 6: the JQL builder and the reduction of what is stored. No database, no network: the cases
 * that need Postgres are in `restricted.db.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { JIRA_CONFIG } from '@/lib/config/jira';
import { CUSTOM_FIELDS, type FieldDefinition } from '@/lib/jira/template';
import { bodyNamesLevel, JiraError } from './errors';
import * as fx from './fixtures';
import { ACCT, edit, fixtureIssue, FIELD_MAP_A, inwardLink, move, outwardLink, RUN_AT } from './normalise/test-input';
import {
  idScope,
  isRestricted,
  keepHistory,
  messageFor,
  openOnly,
  projectScope,
  reduceIssue,
  REFERENCE_FIELDS,
  restrictedQuery,
  scrubNotices,
  type Tokens,
} from './restricted';
import { dryRunJira, LEVEL_REFUSED, SEARCH_REFUSED } from './run';
import { sandboxDirectory } from './sandbox-book';
import { fakeJira } from './test-fake';
import type { JiraIssue } from './types';

const tokens = (ids: number[], keys: string[], refs: string[] = []): Tokens => ({ ids: new Set(ids), keys: new Set(keys), refs: new Set(refs) });
const LEVEL = { id: '10000', name: 'Restricted' };
const restricted = (issue: JiraIssue): JiraIssue => ({ ...issue, fields: { ...issue.fields, security: LEVEL } });

describe('R16: every query the sync sends, with the scope in brackets', () => {
  it('R16 builds the exact JQL for one, two and three projects, an id batch, idsInScope and a backfill resume', () => {
    expect(openOnly(projectScope(['A1']), 'updated')).toBe('(project in ("A1")) AND level is EMPTY ORDER BY updated ASC');
    expect(openOnly(projectScope(['A1', 'B2']), 'updated')).toBe('(project in ("A1", "B2")) AND level is EMPTY ORDER BY updated ASC');
    expect(openOnly(projectScope(['A1', 'B2', 'C3']), 'updated')).toBe('(project in ("A1", "B2", "C3")) AND level is EMPTY ORDER BY updated ASC');
    // An OR of cursor clauses: the filter applies to all of them, not only the last.
    expect(openOnly('(project = "A1" AND updated >= "-5m") OR (project = "B2")', 'updated')).toBe(
      '((project = "A1" AND updated >= "-5m") OR (project = "B2")) AND level is EMPTY ORDER BY updated ASC',
    );
    // A reconcile id batch, and idsInScope.
    expect(openOnly(projectScope(['A1']) + ' AND ' + idScope([1, 2]))).toBe('(project in ("A1") AND id in (1,2)) AND level is EMPTY');
    expect(openOnly(projectScope(['A1']))).toBe('(project in ("A1")) AND level is EMPTY');
    // A backfill resume (12.2 uses the order by id).
    expect(openOnly('project = "A1" AND id > 1234', 'id')).toBe('(project = "A1" AND id > 1234) AND level is EMPTY ORDER BY id ASC');
    expect(restrictedQuery(['A1', 'B2'])).toBe('project in ("A1", "B2") AND level is not EMPTY');
  });
  it('R16 refuses a key that is not a project key, an unsafe id, more than 100 ids and an empty scope', () => {
    expect(() => projectScope(['a1'])).toThrow(JiraError);
    expect(() => projectScope(['A1") OR project is not EMPTY OR ("'])).toThrow(JiraError);
    expect(() => projectScope([])).toThrow(JiraError);
    expect(() => idScope([0])).toThrow(JiraError);
    expect(() => idScope([1.5])).toThrow(JiraError);
    expect(() => idScope([Number.MAX_SAFE_INTEGER + 1])).toThrow(JiraError);
    expect(() => idScope(Array.from({ length: 101 }, (_, i) => i + 1))).toThrow(JiraError);
    expect(idScope(Array.from({ length: 100 }, (_, i) => i + 1))).toMatch(/^id in \(1,.*,100\)$/);
    expect(() => openOnly(' ')).toThrow(JiraError);
  });
});

describe('the arrival check', () => {
  it('a security value that is present and not null is restricted', () => {
    expect(isRestricted({ fields: { security: LEVEL } })).toBe(true);
    expect(isRestricted({ fields: { security: {} } })).toBe(true);
    expect(isRestricted({ fields: { security: null } })).toBe(false);
    expect(isRestricted({ fields: {} })).toBe(false);
    expect(isRestricted(undefined)).toBe(false);
  });
});

describe('reduceIssue', () => {
  const t = tokens([90001], ['DEMO-9001'], ['TD-987654321']);
  it('R08 removes a link to a restricted issue in both directions, and keeps only id, key and type of the others', () => {
    const story = edit(fixtureIssue('DEMO-20'), { noLinks: true });
    story.fields.issuelinks = [
      { ...outwardLink('Delivers', '59001', { id: '90001', key: 'DEMO-9001' }) },
      { ...inwardLink('Delivers', '59002', { id: '90001', key: 'DEMO-9001' }) },
      {
        ...outwardLink('Delivers', '59003', { id: '20021', key: 'DEMO-21' }),
        outwardIssue: { id: '20021', key: 'DEMO-21', fields: { summary: 'Secret words', status: { id: '1', name: 'Done' }, issuetype: { id: '1', name: 'Story', subtask: false, hierarchyLevel: 0 } } },
      },
    ];
    const reduced = reduceIssue(story, t, FIELD_MAP_A);
    expect(reduced.fields.issuelinks).toEqual([{ id: '59003', type: story.fields.issuelinks[2]!.type, outwardIssue: { id: '20021', key: 'DEMO-21', fields: { issuetype: { name: 'Story' } } } }]);
    expect(JSON.stringify(reduced)).not.toMatch(/DEMO-9001|Secret words|Done/);
  });
  it('removes a restricted parent, and keeps id, key and issue type of any other', () => {
    const child = edit(fixtureIssue('DEMO-20'), { parent: { id: '90001', key: 'DEMO-9001', fields: { summary: 'x', status: { id: '1', name: 'x' }, issuetype: { id: '1', name: 'Epic', subtask: false, hierarchyLevel: 1 } } } });
    expect(reduceIssue(child, t, FIELD_MAP_A).fields.parent).toBeUndefined();
    const other = fixtureIssue('DEMO-20');
    expect(reduceIssue(other, t, FIELD_MAP_A).fields.parent).toEqual({ id: other.fields.parent!.id, key: other.fields.parent!.key, fields: { issuetype: { name: other.fields.parent!.fields!.issuetype.name } } });
  });
  it('R22 clears an Outcome ID that names a restricted outcome as a string, an object { id, key } and in an array', () => {
    const field = FIELD_MAP_A.outcomeId!;
    for (const value of ['DEMO-9001', ' DEMO-9001 ', { id: '90001', key: 'X' }, { key: 'DEMO-9001' }])
      expect(reduceIssue(edit(fixtureIssue('DEMO-20'), { fields: { outcomeId: value } }), t, FIELD_MAP_A).fields[field]).toBeNull();
    expect(reduceIssue(edit(fixtureIssue('DEMO-20'), { fields: { outcomeId: [{ id: '90001', key: 'DEMO-9001' }, { id: '20040', key: 'DEMO-40' }] } }), t, FIELD_MAP_A).fields[field]).toEqual([
      { id: '20040', key: 'DEMO-40' },
    ]);
    expect(reduceIssue(edit(fixtureIssue('DEMO-20'), { fields: { outcomeId: ['DEMO-9001'] } }), t, FIELD_MAP_A).fields[field]).toBeNull();
    expect(reduceIssue(edit(fixtureIssue('DEMO-20'), { fields: { outcomeId: 'DEMO-40' } }), t, FIELD_MAP_A).fields[field]).toBe('DEMO-40');
  });
  it('clears a Deliverable ID that is a restricted ref, and any other field whose text is a restricted key or ref', () => {
    const epic = edit(fixtureIssue('DEMO-10'), { fields: { deliverableId: 'TD-987654321', sourceRef: 'DEMO-9001' } });
    const reduced = reduceIssue(epic, t, FIELD_MAP_A);
    expect(reduced.fields[FIELD_MAP_A.deliverableId!]).toBeNull();
    expect(reduced.fields[FIELD_MAP_A.sourceRef!]).toBeNull();
    expect(reduceIssue(reduced, t, FIELD_MAP_A)).toEqual(reduced);
  });
});

describe('keepHistory', () => {
  const t = tokens([90001], ['DEMO-9001', 'OLD-1'], ['TD-987654321']);
  it('R10 keeps only status, the fields of the field map and Key, and in them no value that names a restricted issue', () => {
    const h = move('81001', RUN_AT, ACCT.ada, 'Pending', 'Approved');
    h.items.push(
      { field: 'Link', fieldtype: 'jira', from: null, fromString: null, to: 'DEMO-9001', toString: 'This issue blocks DEMO-9001' },
      { field: 'Parent', fieldtype: 'jira', from: '90001', fromString: 'DEMO-9001', to: null, toString: null },
      { field: 'Epic Link', fieldtype: 'custom', from: null, fromString: null, to: '90001', toString: 'DEMO-9001' },
      { field: 'Outcome ID', fieldId: FIELD_MAP_A.outcomeId, fieldtype: 'custom', from: '90001', fromString: 'DEMO-9001', to: '20040', toString: 'DEMO-40' },
      { field: 'Key', fieldtype: 'jira', from: null, fromString: 'OLD-1', to: null, toString: 'DEMO-20' },
      // A status id may be the same number as a restricted issue id: it is not an issue.
      { field: 'status', fieldId: 'status', fieldtype: 'jira', from: '90001', fromString: 'Pending', to: '10101', toString: 'Approved' },
    );
    const kept = keepHistory(h, t, FIELD_MAP_A);
    expect(kept.items.map((i) => i.field)).toEqual(['status', 'Outcome ID', 'Key', 'status']);
    expect(kept.items[1]).toMatchObject({ from: null, fromString: null, to: '20040', toString: 'DEMO-40' });
    expect(kept.items[2]).toMatchObject({ fromString: null, toString: 'DEMO-20' });
    expect(kept.items[3]).toMatchObject({ from: '90001' });
    expect(JSON.stringify(kept)).not.toContain('DEMO-9001');
  });
});

describe('scrubNotices', () => {
  const t = tokens([90001], ['DEMO-9001'], ['TD-987654321']);
  it('drops token pairs, nested dependents and errors about a restricted issue, and rebuilds a changed message from its codes', () => {
    const out = scrubNotices(
      [
        { code: 'deletions', project: 'DEMO', issueKeys: ['DEMO-20', 'DEMO-9001'], issueIds: [20020, 90001], message: 'DEMO would lose 2 of 9 issues: DEMO-9001.' },
        { code: 'deletions', issueKeys: ['DEMO-9001'], issueIds: [90001], message: 'Only the restricted one.' },
        {
          code: 'retirements',
          table: 'outcome',
          issueKeys: ['DEMO-40'],
          issueIds: [20040],
          dependents: [
            { ofId: 90001, ofKey: 'DEMO-9001', table: 'evidence', issueIds: [20080], issueKeys: ['DEMO-80'] },
            { ofId: 20040, ofKey: 'DEMO-40', table: 'evidence', issueIds: [20081, 90001], issueKeys: ['DEMO-81', 'DEMO-9001'] },
          ],
          message: 'outcome would lose 1.',
        },
        { code: 'out-of-scope', issueKey: 'DEMO-9001', message: 'DEMO-9001 has a problem.' } as never,
        { code: 'invalid-pattern', issueKey: 'DEMO-20', value: 'see DEMO-9001', message: 'DEMO-20 has a problem with x (invalid-pattern): see DEMO-9001.' } as never,
        { code: 'DQ1', issueKeys: ['DEMO-5', 'DEMO-9001'], message: 'DEMO-5, DEMO-9001 both claim TD-987654321.' },
        { code: 'sprints-empty', message: 'Jira returned no sprints for board 42.' },
      ],
      t,
    );
    expect(out).toEqual([
      { code: 'deletions', project: 'DEMO', issueKeys: ['DEMO-20'], issueIds: [20020], message: 'DEMO-20 (deletions).' },
      {
        code: 'retirements',
        table: 'outcome',
        issueKeys: ['DEMO-40'],
        issueIds: [20040],
        dependents: [{ ofId: 20040, ofKey: 'DEMO-40', table: 'evidence', issueIds: [20081], issueKeys: ['DEMO-81'] }],
        message: 'DEMO-40 (retirements, outcome).',
      },
      { code: 'invalid-pattern', issueKey: 'DEMO-20', value: null, message: 'DEMO-20 (invalid-pattern).' },
      { code: 'DQ1', issueKeys: ['DEMO-5'], message: 'DEMO-5 (DQ1).' },
      { code: 'sprints-empty', message: 'Jira returned no sprints for board 42.' },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/DEMO-9001|90001|TD-987654321/);
    expect(messageFor({ code: 'x', table: 'y', issueKeys: [] })).toBe('(x, y).');
  });
  it('rebuilds a message that names a restricted key though its issue keys do not', () => {
    const out = scrubNotices([{ code: 'DQ5', issueKeys: ['DEMO-20'], message: 'DEMO-20 is under DEMO-9001, which has no Epic.' }], t);
    expect(out).toEqual([{ code: 'DQ5', issueKeys: ['DEMO-20'], message: 'DEMO-20 (DQ5).' }]);
  });
  it('does not take a longer key for a restricted one', () => {
    const out = scrubNotices([{ code: 'DQ5', issueKeys: ['DEMO-90011'], message: 'DEMO-90011 has no Epic.' }], tokens([], ['DEMO-9001']));
    expect(out).toEqual([{ code: 'DQ5', issueKeys: ['DEMO-90011'], message: 'DEMO-90011 has no Epic.' }]);
  });
});

describe('R26: the filter module stands alone', () => {
  it('R26 restricted.ts imports only node:crypto (for isWithheld, packet 15 P6), ./errors and types from ./types', () => {
    const source = readFileSync(fileURLToPath(new URL('./restricted.ts', import.meta.url)), 'utf8');
    // Every import and re-export, a bare `import 'x'` included.
    const imports = [...source.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)].map((m) => [m[1] ? 'type' : 'value', m[2]]);
    expect(imports).toEqual([
      ['value', 'node:crypto'],
      ['value', './errors'],
      ['type', './types'],
    ]);
    expect(source).not.toMatch(/\brequire\(|import\(/);
  });
});

describe('R30: reference fields', () => {
  /** A field that can hold a reference to an issue: an issue picker, or short text whose pattern is a key or a Deliverable ID. */
  const referenceLike = (f: FieldDefinition) =>
    f.kind === 'issue-picker' || (f.kind === 'short-text' && !!f.pattern && (/TD-/.test(f.pattern) || /\[A-Z\]\[A-Z0-9\]/.test(f.pattern) || /-\\d\+\$/.test(f.pattern)));
  const unlisted = (fields: readonly FieldDefinition[]) => fields.filter(referenceLike).map((f) => f.key).filter((k) => !(REFERENCE_FIELDS as readonly string[]).includes(k));
  it('R30 every template field that can hold an issue reference is in REFERENCE_FIELDS', () => {
    expect(unlisted(CUSTOM_FIELDS)).toEqual([]);
    expect([...REFERENCE_FIELDS].sort()).toEqual(['deliverableId', 'outcomeId']);
  });
  it('R30 fails, naming the field, when the template gains an issue picker or a key-shaped short text', () => {
    const added: FieldDefinition[] = [
      ...CUSTOM_FIELDS,
      { key: 'relatedIssue', name: 'Related Issue', kind: 'issue-picker', on: ['story'], writer: 'people', mapsTo: 'x', description: 'x' },
      { key: 'parentRef', name: 'Parent Ref', kind: 'short-text', on: ['story'], pattern: '^TD-\\d+$', writer: 'people', mapsTo: 'x', description: 'x' },
      { key: 'linkedKey', name: 'Linked Key', kind: 'short-text', on: ['story'], pattern: '^[A-Z][A-Z0-9]+-\\d+$', writer: 'people', mapsTo: 'x', description: 'x' },
    ];
    expect(unlisted(added)).toEqual(['relatedIssue', 'parentRef', 'linkedKey']);
  });
});

describe('the dry run', () => {
  const options = { pointsPerHour: 100_000_000, cloudId: '00000000-0000-0000-0000-000000000001', config: JIRA_CONFIG, projectKeys: ['DEMO'], boardIds: [42], directory: sandboxDirectory, now: RUN_AT };
  const MARKERS = ['DEMO-987001', 'Marker-title-987001', 'Marker-text-987001', 'TD-987654321'];
  /** The book, a restricted deliverable with a marker in its key, title, description and Deliverable ID, and an open story that links to it. */
  function book() {
    const secret = restricted(
      edit(fixtureIssue('DEMO-4'), {
        id: '987001',
        key: 'DEMO-987001',
        parent: null,
        noLinks: true,
        fields: { summary: 'Marker-title-987001', description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Marker-text-987001' }] }] }, deliverableId: 'TD-987654321' },
      }),
    );
    const story = edit(fixtureIssue('DEMO-20'), { noLinks: true });
    story.fields.issuelinks = [
      { ...outwardLink('Delivers', '59001', { id: '987001', key: 'DEMO-987001' }), outwardIssue: { id: '987001', key: 'DEMO-987001', fields: { summary: 'Marker-title-987001', status: { id: '1', name: 'x' }, issuetype: { id: '1', name: 'Tech Deliverable', subtask: false, hierarchyLevel: 1 } } } },
    ];
    return [...[...fx.searchPage1.issues, ...fx.searchPage2.issues].map((i) => (i.key === 'DEMO-20' ? story : structuredClone(i))), secret];
  }
  it('R14 filters and reduces the same way: the dry run and its --json report hold no marker', async () => {
    const { client, state } = fakeJira();
    state.issues = book();
    const result = await dryRunJira({ ...options, client });
    expect(result.status).toBe('succeeded');
    const json = JSON.stringify(result, null, 2);
    for (const marker of MARKERS) expect(json).not.toContain(marker);
    // Every search but the restricted query asks only for issues with no security level.
    expect(state.requests.filter((r) => !r.jql.endsWith('AND level is not EMPTY')).every((r) => r.jql.includes(') AND level is EMPTY'))).toBe(true);
  });
  it('R03 drops a restricted issue that a Jira ignoring the filter sends, before anything uses it', async () => {
    const { client, state } = fakeJira();
    state.issues = book();
    state.ignoreLevel = true;
    const result = await dryRunJira({ ...options, client });
    expect(result.status).toBe('succeeded');
    for (const marker of MARKERS) expect(JSON.stringify(result)).not.toContain(marker);
  });
  it('R12 Jira answers 400 to the filter: the run fails, and no search without the filter is sent', async () => {
    const { client, state } = fakeJira();
    state.rejectLevel = true;
    const result = await dryRunJira({ ...options, client });
    expect(result.status).toBe('failed');
    expect(result.errors).toEqual([{ code: 'JiraError', message: LEVEL_REFUSED }]);
    expect(state.requests.length).toBeGreaterThan(0);
    expect(state.requests.every((r) => /\blevel is (not )?EMPTY\b/.test(r.jql))).toBe(true);
  });
  it('R12 a 400 that is not about level (an unknown project, say) fails the run with a plain search error, and still never drops the filter', async () => {
    const { client, state } = fakeJira();
    state.rejectProject = true;
    const result = await dryRunJira({ ...options, client });
    expect(result.status).toBe('failed');
    expect(result.errors).toEqual([{ code: 'JiraError', message: SEARCH_REFUSED }]);
    expect(result.errors[0]!.message).not.toContain('issue security');
    expect(state.requests.every((r) => /\blevel is (not )?EMPTY\b/.test(r.jql))).toBe(true);
  });
  it('R12 a 400 names level only when its errorMessages or errors keys do', () => {
    expect(bodyNamesLevel(JSON.stringify({ errorMessages: ["Field 'level' does not exist or you do not have permission to view it."] }))).toBe(true);
    expect(bodyNamesLevel(JSON.stringify({ errors: { level: 'unknown' } }))).toBe(true);
    expect(bodyNamesLevel(JSON.stringify({ errorMessages: ["The value 'NOPE' does not exist for the field 'project'."] }))).toBe(false);
    expect(bodyNamesLevel(JSON.stringify({ errorMessages: ['Service level agreement field sla_levels is wrong'] }))).toBe(false);
    expect(bodyNamesLevel('not json')).toBe(false);
  });
  it('open question: a site with no issue security refuses `level`; the message says so plainly and the run reads nothing', async () => {
    const { client, state } = fakeJira();
    state.rejectLevel = true;
    const result = await dryRunJira({ ...options, client });
    expect(result.errors[0]!.message).toContain('This Jira site may have no issue security');
    expect(result.errors[0]!.message).toContain('refused a search that names the field level');
    expect(result.counts).toEqual({});
    expect(state.requests).toHaveLength(1);
  });
  it('R13 a site whose field list has no security field: the run fails with a clear message, before any search', async () => {
    const { client, state } = fakeJira();
    state.fields = state.fields.filter((f) => f.id !== 'security');
    const result = await dryRunJira({ ...options, client });
    expect(result.status).toBe('failed');
    expect(result.errors).toEqual([{ code: 'JiraError', message: 'This Jira site does not report security levels. The sync does not run without them.' }]);
    expect(state.requests).toHaveLength(0);
  });
});
