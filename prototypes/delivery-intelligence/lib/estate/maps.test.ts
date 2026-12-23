/**
 * Suggested maps and their approval (work packet 08, sections 5, 7 and 10; review of 08.6, b5), through a real scan and a
 * real database. The hand-worked file in `sample/` is the referee for what is suggested and what each approval changes.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { assess, USAGE_NOT_MEASURED } from './assess';
import { approveMap, listSuggestions, requirePerson, withdrawMap, type MapChoice } from './maps';
import { EXPECTED_CLASS_COUNTS, EXPECTED_MAPS, EXPECTED_PROJECTS } from './sample/expected';
import { buildEstate } from './sample/estate';
import { createFakeJira } from './sample/fake-fetch';
import { SAMPLE_CLOUD_ID, type ConfigId } from './sample/model';
import { scanHarness } from './sample/scan-harness';

describe.skipIf(!process.env.DATABASE_URL)('suggested maps and their approval', () => {
  const h = scanHarness('maps');
  const fingerprint = new Map<ConfigId, string>();
  const scan = () => h.scan(createFakeJira(buildEstate(), { requireAuth: true }), { assess });
  const deliverableId = (config: ConfigId, candidate = 'Deliverable IDs'): MapChoice => ({ fingerprint: fingerprint.get(config)!, itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate });
  const approvals = () => h.db.select().from(t.estateApprovedMap);
  const stateOf = async (runId: string) => {
    const rows = await h.db.select().from(t.estateProject).where(eq(t.estateProject.runId, runId));
    return Object.fromEntries(rows.filter((p) => ['JASMINE', 'KALE'].includes(p.key)).map((p) => [p.key, p.class]));
  };

  beforeAll(async () => {
    const { runId } = await scan();
    const projects = await h.db.select().from(t.estateProject).where(eq(t.estateProject.runId, runId));
    const links = await h.db.select().from(t.estateProjectConfiguration).where(eq(t.estateProjectConfiguration.runId, runId));
    for (const e of EXPECTED_PROJECTS) {
      if (e.config === null) continue;
      const row = projects.find((p) => p.key === e.key)!;
      fingerprint.set(e.config, links.find((l) => l.projectId === row.projectId)!.fingerprint);
    }
  }, 600_000);

  describe('E07: a near-miss gets a suggestion that applies to nothing', () => {
    it('lists every suggestion of the hand-worked file, each still "suggested", with its match and the projects it touches', async () => {
      const { runId } = await scan();
      const list = await listSuggestions(h.db, runId);
      const statusRows = EXPECTED_MAPS.filter((m) => m.item === 'status').reduce((n, m) => n + m.issueTypes.length, 0);
      expect(list).toHaveLength(EXPECTED_MAPS.filter((m) => m.item !== 'status').length + statusRows);
      for (const m of EXPECTED_MAPS) {
        const rows = list.filter((s) => s.fingerprint === fingerprint.get(m.config) && s.itemKind === m.item && s.templateItem === m.template);
        expect(rows.map((s) => [s.candidate, s.match, s.state, s.approvedBy]), `${m.config} ${m.template}`).toEqual((m.item === 'status' ? m.issueTypes : [null]).map(() => [m.found, m.match, 'suggested', null]));
        expect(rows.every((s) => s.projects > 0 && s.shortId !== '')).toBe(true);
      }
    });
    it('changes no class and records no approval: scanning and reassessing never approve', async () => {
      const { runId } = await scan();
      await listSuggestions(h.db, runId);
      expect(await approvals()).toEqual([]);
      expect(await stateOf(runId)).toEqual({ JASMINE: 'remediable', KALE: 'remediable' });
    });
  });

  describe('E08: approving a map', () => {
    it('records the person and the time, works the classes out again with no new scan, and shows the map as approved', async () => {
      const { runId } = await scan();
      const runs = await h.db.select().from(t.estateScanRun);
      const done = await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01', now: '2026-12-22T09:00:00.000Z' });
      expect(done.classes).toEqual({ ...EXPECTED_CLASS_COUNTS, remediable: 20, mappable: 9 });
      expect(await h.db.select().from(t.estateScanRun)).toHaveLength(runs.length);
      expect(await stateOf(runId)).toEqual({ JASMINE: 'mappable', KALE: 'mappable' });
      const [row] = await approvals();
      expect(row).toMatchObject({ id: done.id, site: SAMPLE_CLOUD_ID, approvedBy: 'sample-account-01', lapsedAt: null, withdrawnBy: null, candidate: 'Deliverable IDs' });
      expect(new Date(row!.approvedAt).toISOString()).toBe('2026-12-22T09:00:00.000Z');
      const mine = (await listSuggestions(h.db, runId)).find((s) => s.fingerprint === fingerprint.get('H') && s.templateItem === 'Deliverable ID')!;
      expect(mine).toMatchObject({ state: 'approved', approvalId: done.id, approvedBy: 'sample-account-01', match: 'similar' });
    });
    it('approving the same map again changes nothing', async () => {
      const { runId } = await scan();
      const first = await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' });
      const second = await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-02' });
      expect(second).toEqual(first);
      expect(await approvals()).toHaveLength(1);
      expect((await approvals())[0]!.approvedBy).toBe('sample-account-01');
    });
    it('approves a status map for one issue type only, and a same-words or alias suggestion too', async () => {
      const { runId } = await scan();
      const list = await listSuggestions(h.db, runId);
      const peer = list.filter((s) => s.itemKind === 'status' && s.candidate === 'Peer Review');
      expect(peer.length).toBeGreaterThan(1);
      const one = peer[0]!;
      await approveMap(h.db, { ...one, runId, approvedBy: 'sample-account-01' });
      const after = await listSuggestions(h.db, runId);
      expect(after.filter((s) => s.state === 'approved').map((s) => s.issueType)).toEqual([one.issueType]);
      const f = list.find((s) => s.match === 'same-words')!;
      await approveMap(h.db, { ...f, runId, approvedBy: 'sample-account-01' });
      expect(await approvals()).toHaveLength(2);
    });
  });

  describe('nothing applies without a named person', () => {
    it('refuses a blank name and the names of automation, and records nothing', async () => {
      const { runId } = await scan();
      for (const who of ['', '   ', 'system', 'Automation', 'estate-scan', 'scanner@job', 'bot-17', 'cron'])
        await expect(approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: who }), who).rejects.toThrow(/person/);
      expect(await approvals()).toEqual([]);
      expect(requirePerson('  sample-account-01 ', 'x')).toBe('sample-account-01');
      expect(await stateOf(runId)).toEqual({ JASMINE: 'remediable', KALE: 'remediable' });
    });
    it('refuses a name that was never suggested for the item, and an item in another configuration', async () => {
      const { runId } = await scan();
      await expect(approveMap(h.db, { ...deliverableId('H', 'Epic Reference'), runId, approvedBy: 'sample-account-01' })).rejects.toThrow(/not suggested/);
      await expect(approveMap(h.db, { ...deliverableId('F', 'Deliverable IDs'), runId, approvedBy: 'sample-account-01' })).rejects.toThrow(/not suggested/);
      expect(await approvals()).toEqual([]);
    });
    it('refuses a scan that is not complete, and one that does not exist', async () => {
      const { runId } = await scan();
      await h.db.update(t.estateScanRun).set({ status: 'partial' }).where(eq(t.estateScanRun.id, runId));
      await expect(approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' })).rejects.toThrow(/partial/);
      await expect(approveMap(h.db, { ...deliverableId('H'), runId: '00000000-0000-4000-8000-000000000000', approvedBy: 'sample-account-01' })).rejects.toThrow(/no scan/);
      expect(await approvals()).toEqual([]);
    });
    it('records nothing when the classes cannot be worked out again', async () => {
      const { runId } = await scan();
      await h.db.update(t.estateScanRun).set({ templateVersion: '0.0.0' }).where(eq(t.estateScanRun.id, runId));
      await expect(approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' })).rejects.toThrow(/template/);
      expect(await approvals()).toEqual([]);
    });
    it('keeps one live map for each template item and each candidate', async () => {
      const { runId } = await scan();
      await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' });
      // Another candidate for the same item: the first must be withdrawn.
      await h.db.insert(t.estateSuggestedMap).values({ runId, fingerprint: fingerprint.get('H')!, itemKind: 'field', issueType: '', templateItem: 'Deliverable ID', candidate: 'Deliverable Id Number', match: 'similar' });
      await expect(approveMap(h.db, { ...deliverableId('H', 'Deliverable Id Number'), runId, approvedBy: 'sample-account-01' })).rejects.toThrow(/Withdraw/);
      // The same candidate for another item.
      await h.db.insert(t.estateSuggestedMap).values({ runId, fingerprint: fingerprint.get('H')!, itemKind: 'field', issueType: '', templateItem: 'Outcome ID', candidate: 'Deliverable IDs', match: 'similar' });
      await expect(approveMap(h.db, { ...deliverableId('H'), templateItem: 'Outcome ID', runId, approvedBy: 'sample-account-01' })).rejects.toThrow(/only one template item/);
      expect(await approvals()).toHaveLength(1);
    });
    it('only maps.ts writes the approved maps: no scan, assessment or other module inserts one', () => {
      const dir = fileURLToPath(new URL('.', import.meta.url));
      const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'maps.ts');
      expect(files.length).toBeGreaterThan(10);
      for (const f of files) {
        const src = readFileSync(dir + f, 'utf8');
        const names = ['t\\.estateApprovedMap', ...[...src.matchAll(/(?:const|let)\s+(\w+)\s*=\s*t\.estateApprovedMap\b/g)].map((m) => m[1]!)];
        for (const n of names) expect(src, `${f} inserts into approved_map as ${n}`).not.toMatch(new RegExp(`\\.insert\\(\\s*${n}\\s*\\)`));
      }
    });
  });

  describe('withdrawing a map', () => {
    it('records who withdrew it, keeps the row as a lapsed one, and goes back to Remediable', async () => {
      const { runId } = await scan();
      const { id } = await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' });
      const out = await withdrawMap(h.db, { runId, approvalId: id, withdrawnBy: 'sample-account-02', now: '2026-12-22T10:00:00.000Z' });
      expect(out.classes).toEqual(EXPECTED_CLASS_COUNTS);
      expect(await stateOf(runId)).toEqual({ JASMINE: 'remediable', KALE: 'remediable' });
      const [row] = await approvals();
      expect(row).toMatchObject({ approvedBy: 'sample-account-01', withdrawnBy: 'sample-account-02' });
      expect(new Date(row!.lapsedAt!).toISOString()).toBe('2026-12-22T10:00:00.000Z');
      expect((await listSuggestions(h.db, runId)).find((s) => s.templateItem === 'Deliverable ID' && s.fingerprint === fingerprint.get('H'))).toMatchObject({ state: 'suggested', approvalId: null });
      // It can be approved again, by another person, as a new row.
      await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-03' });
      expect((await approvals()).filter((a) => a.lapsedAt === null).map((a) => a.approvedBy)).toEqual(['sample-account-03']);
    });
    it('refuses automation, an unknown or already withdrawn approval', async () => {
      const { runId } = await scan();
      const { id } = await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' });
      await expect(withdrawMap(h.db, { runId, approvalId: id, withdrawnBy: 'scan-job' })).rejects.toThrow(/person/);
      expect((await approvals())[0]!.lapsedAt).toBeNull();
      await withdrawMap(h.db, { runId, approvalId: id, withdrawnBy: 'sample-account-02' });
      await expect(withdrawMap(h.db, { runId, approvalId: id, withdrawnBy: 'sample-account-02' })).rejects.toThrow(/no live approval/);
      await expect(withdrawMap(h.db, { runId, approvalId: '00000000-0000-4000-8000-000000000000', withdrawnBy: 'sample-account-02' })).rejects.toThrow(/no live approval/);
    });
    it('a map that lapsed because its configuration changed has no one who withdrew it', async () => {
      const { e36ConfigEdited } = await import('./sample/cases');
      const first = await scan();
      await approveMap(h.db, { ...deliverableId('H'), runId: first.runId, approvedBy: 'sample-account-01' });
      await h.scan(createFakeJira(e36ConfigEdited(buildEstate()), { requireAuth: true }), { assess });
      const [row] = await approvals();
      expect(row!.lapsedAt).not.toBeNull();
      expect(row!.withdrawnBy).toBeNull();
    });
  });

  describe('usage after an approval (review of 08.6, b5)', () => {
    const warning = async (runId: string) => {
      const [run] = await h.db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
      return run!.warnings.filter((w) => w.code === USAGE_NOT_MEASURED);
    };
    it('says the usage of a field made present by an approval is not measured, and goes when a scan has counted it', async () => {
      const { runId } = await scan();
      expect(await warning(runId)).toEqual([]);
      await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' });
      expect(await warning(runId)).toEqual([{ code: USAGE_NOT_MEASURED, text: expect.stringMatching(/"Deliverable ID".*2 projects.*Scan again/) }]);
      const counts = await h.db.select().from(t.estateUsageCount).where(eq(t.estateUsageCount.runId, runId));
      expect(counts.filter((c) => c.field === 'Deliverable ID' && ['JASMINE', 'KALE'].includes(c.projectId))).toEqual([]);
      // Withdrawn, nothing is waiting to be counted.
      const [a] = await approvals();
      await withdrawMap(h.db, { runId, approvalId: a!.id, withdrawnBy: 'sample-account-01' });
      expect(await warning(runId)).toEqual([]);
      // Approved, then a new scan counts it.
      await approveMap(h.db, { ...deliverableId('H'), runId, approvedBy: 'sample-account-01' });
      const next = await scan();
      expect(await warning(next.runId)).toEqual([]);
      const nextCounts = await h.db.select().from(t.estateUsageCount).where(eq(t.estateUsageCount.runId, next.runId));
      const nextProjects = await h.db.select().from(t.estateProject).where(eq(t.estateProject.runId, next.runId));
      for (const key of ['JASMINE', 'KALE']) expect(nextCounts.find((c) => c.field === 'Deliverable ID' && c.projectId === nextProjects.find((p) => p.key === key)!.projectId)?.total, key).not.toBeUndefined();
    });
    it('says nothing for a field no approval made present', async () => {
      const { runId } = await scan();
      // Counts missing for any other reason are not the approval's doing.
      await h.db.delete(t.estateUsageCount).where(eq(t.estateUsageCount.runId, runId));
      const peer = (await listSuggestions(h.db, runId)).find((s) => s.itemKind === 'status')!;
      await approveMap(h.db, { ...peer, runId, approvedBy: 'sample-account-01' });
      expect(await warning(runId)).toEqual([]);
    });
  });
});
