/** Task 12.1, packet 12-13 section 2.3: the three writes that changed shape. Database tests, one database of their own. */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { emptySyncTables, openScratch, type Scratch } from '../test-db';
import { edit, fixtureIssue, inwardLink, outwardLink } from './normalise/test-input';
import { saveMaps, writeLinks, writePage } from './raw';

const story = (n: number, project = 'DEMO', updated?: string) =>
  edit(fixtureIssue('DEMO-20'), { id: String(40000 + n), key: project + '-' + (2000 + n), parent: null, noLinks: true, fields: updated ? { updated } : {} });

describe.skipIf(!process.env.DATABASE_URL)('2.3 the shared writes', () => {
  let scratch: Scratch;
  beforeAll(async () => {
    scratch = await openScratch('di_raw_');
  }, 60000);
  afterAll(async () => {
    await scratch?.close();
  }, 30000);
  beforeEach(() => emptySyncTables(scratch.handle));
  const handle = new Proxy({} as Scratch['handle'], { get: (_, key) => scratch.handle[key as keyof Scratch['handle']] });
  const row = async (id: number) => (await handle.db.select().from(t.jiraIssue).where(eq(t.jiraIssue.jiraId, id)))[0]!;

  it('writePage: a run that read an older copy cannot overwrite a newer one written meanwhile', async () => {
    const old = story(1, 'DEMO', '2026-11-01T08:00:00.000Z');
    await writePage(handle.db, [old], '2026-11-01T09:00:00.000Z', new Set());
    // Run B moves the issue and holds the row. Run A has read the old copy and now writes its page: it waits for the row.
    const newer = edit(story(1, 'XYZ', '2026-11-02T08:00:00.000Z'), {});
    const holder = await handle.pool.connect();
    await holder.query('begin');
    await holder.query(
      `update raw.jira_issue set key = $1, project_key = 'XYZ', updated = $2 where jira_id = 40001`,
      [newer.key, newer.fields.updated],
    );
    const stale = edit(old, { fields: { summary: 'older copy' } });
    const writing = writePage(handle.db, [stale], '2026-11-01T10:00:00.000Z', new Set());
    await new Promise((resolve) => setTimeout(resolve, 300));
    await holder.query('commit');
    holder.release();
    await writing;
    expect(await row(40001)).toMatchObject({ key: 'XYZ-2001', projectKey: 'XYZ' });
    expect(new Date((await row(40001)).updated).toISOString()).toBe('2026-11-02T08:00:00.000Z');
  });

  it('writeLinks: a link is upserted by its id, and one that Jira no longer lists goes', async () => {
    const d1 = story(1),
      x1 = story(2, 'XYZ');
    await writePage(handle.db, [d1, x1], '2026-11-01T09:00:00.000Z', new Set());
    d1.fields.issuelinks = [outwardLink('Needs', '59001', { id: '40002', key: 'XYZ-2002' }), outwardLink('Needs', '59002', { id: '40002', key: 'XYZ-2002' })];
    await writeLinks(handle.db, [d1, x1], ['DEMO']);
    expect((await handle.db.select().from(t.jiraIssueLink)).map((l) => l.linkId).sort()).toEqual([59001, 59002]);
    // The link of the other project's issue is not touched by a run for DEMO that lists only its own.
    x1.fields.issuelinks = [inwardLink('Needs', '59001', { id: '40001', key: 'DEMO-2001' })];
    d1.fields.issuelinks = [outwardLink('Needs', '59001', { id: '40002', key: 'XYZ-2002' })];
    await writeLinks(handle.db, [d1, x1], ['DEMO']);
    expect((await handle.db.select().from(t.jiraIssueLink)).map((l) => l.linkId)).toEqual([59001]);
    // The mirror: link 59001 has its OUTWARD end in XYZ and its inward end in DEMO. A run for XYZ that no longer lists it removes it.
    x1.fields.issuelinks = [outwardLink('Needs', '59003', { id: '40001', key: 'DEMO-2001' })];
    await writeLinks(handle.db, [x1], ['XYZ']);
    expect((await handle.db.select().from(t.jiraIssueLink)).map((l) => l.linkId)).toEqual([59003]);
    d1.fields.issuelinks = [outwardLink('Needs', '59001', { id: '40002', key: 'XYZ-2002' })];
    await writeLinks(handle.db, [d1], ['DEMO']);
    // Writing the same links again changes nothing and does not fail on the key.
    await writeLinks(handle.db, [d1, x1], ['DEMO']);
    expect(await handle.db.select().from(t.jiraIssueLink)).toHaveLength(2);
  });

  it('saveMaps: rows are upserted and only the site\'s rows that are not in the new set go', async () => {
    const at = '2026-11-01T09:00:00.000Z';
    const fields = (...names: string[]) => names.map((logicalName) => ({ site: 's1', logicalName, fieldId: 'f-' + logicalName, fieldName: logicalName, resolvedAt: at }));
    const statuses = (...ids: string[]) => ids.map((statusId) => ({ site: 's1', statusId, statusName: 'S' + statusId, workflow: 'w', mapsTo: 'm', resolvedAt: at }));
    await saveMaps(handle.db, 's1', fields('a', 'b'), statuses('1', '2'));
    await saveMaps(handle.db, 'other', [{ site: 'other', logicalName: 'a', fieldId: 'x', fieldName: 'a', resolvedAt: at }], []);
    await saveMaps(handle.db, 's1', fields('b', 'c'), statuses('2', '3'));
    expect((await handle.db.select().from(t.fieldMap).where(eq(t.fieldMap.site, 's1'))).map((r) => r.logicalName).sort()).toEqual(['b', 'c']);
    expect((await handle.db.select().from(t.statusMap).where(eq(t.statusMap.site, 's1'))).map((r) => r.statusId).sort()).toEqual(['2', '3']);
    expect(await handle.db.select().from(t.fieldMap).where(eq(t.fieldMap.site, 'other'))).toHaveLength(1);
  });
});
