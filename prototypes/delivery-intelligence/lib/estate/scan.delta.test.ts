/** A delta scan of the sample estate: what it reads again, what it copies, and when it may run. */
import { and, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { currentScan } from './current';
import { loadConfigurations } from './load';
import { contextsFor, type RawScheme } from './raw';
import { e31ProjectGone, removeProject } from './sample/cases';
import { buildEstate } from './sample/estate';
import { SAMPLE_CLOUD_ID } from './sample/model';
import { scanHarness, tamper } from './sample/scan-harness';

describe.skipIf(!process.env.DATABASE_URL)('a delta scan of the estate', () => {
  const h = scanHarness('delta');
  const { scan, world, projects, schemes, run, idOf } = h;
  const db = () => h.db;

  const schemePaths = /\/(workflowscheme\/\d+|issuetypescheme\/mapping|issuetypescreenscheme\/mapping|screenscheme|screens\/.*|fieldschemes\/\d+\/fields|workflows\/search|context|issuetypemapping|option)$/;

  it('reads projects and assignments again, and no scheme it knows', async () => {
    const fake = world();
    const full = await scan(fake);
    fake.resetCalls();
    const delta = await scan(fake, { kind: 'delta' });
    expect(delta.status).toBe('complete');
    expect(fake.calls.filter((c) => schemePaths.test(c.path) && c.status === 200)).toEqual([]);
    // Refused last time, so asked again, with the same answer.
    expect(fake.calls.filter((c) => /workflowscheme\/\d+$/.test(c.path)).map((c) => c.status)).toEqual([403, 403, 403]);
    // Nothing changed, so only the projects whose counts were not read are counted.
    const counted = new Set(fake.calls.filter((c) => c.method === 'POST').map((c) => /project = (\d+)/.exec(c.body!)![1]));
    expect(counted).toEqual(new Set(['FOXGLOVE', 'GENTIAN', 'HELIOTROPE'].map((k) => idOf(fake, k))));
    for (const table of [t.estateScheme, t.estateProjectScheme, t.estateUsageCount, t.estateProject] as const) {
      const rows = async (id: string) => (await db().select().from(table).where(eq(table.runId, id))).map((r) => JSON.stringify({ ...r, runId: '' })).sort();
      expect(await rows(delta.runId)).toEqual(await rows(full.runId));
    }
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(delta.runId);
    expect((await run(delta.runId)).basedOn).toBe(full.runId);
  }, 60_000);

  it('reads a new project, its new schemes and its place in a context', async () => {
    const fake = world((e) => removeProject('VERBENA')(removeProject('LOVAGE')(e)));
    await scan(fake);
    fake.change(() => buildEstate());
    fake.resetCalls();
    const delta = await scan(fake, { kind: 'delta' });
    const found = await projects(delta.runId);
    expect(found.get('LOVAGE')).toMatchObject({ epicLevelCount: 14, goneAt: null });
    const site = fake.site();
    const lovage = await schemes(delta.runId, 'workflow-scheme');
    expect(lovage.find((s) => s.externalId === site.locators.get('ws:I:1'))!.raw).not.toBeNull();
    expect(fake.calls.filter((c) => /workflowscheme\/\d+$/.test(c.path) && c.status === 200)).toHaveLength(1);
    // VERBENA is new in a context UMBEL already used: without reading that again it would seem to have T4.
    const risk = (await schemes(delta.runId, 'field')).map((f) => f.raw as RawScheme['field']).find((f) => f.name === 'Risk Tier')!;
    expect(contextsFor(risk.contexts, idOf(fake, 'VERBENA')).map((c) => c.options)).toEqual([['T1', 'T2', 'T3']]);
    const full = await scan(fake);
    const content = async (runId: string) => (await db().select().from(t.estateScheme).where(eq(t.estateScheme.runId, runId))).map((s) => `${s.kind} ${s.externalId} ${s.contentHash}`).sort();
    expect(await content(delta.runId)).toEqual(await content(full.runId));
  }, 60_000);

  it('keeps a project Jira does not list, without asking about it', async () => {
    const fake = world();
    const full = await scan(fake);
    const maple = idOf(fake, 'MAPLE');
    fake.change(e31ProjectGone);
    fake.resetCalls();
    const delta = await scan(fake, { kind: 'delta' });
    const row = (await projects(delta.runId)).get('MAPLE')!;
    expect(row).toEqual({ ...(await projects(full.runId)).get('MAPLE')!, runId: delta.runId });
    expect(delta.notRead).toContainEqual({ kind: 'unlisted-project', id: maple, reason: expect.stringContaining('until a full scan') });
    const rows = async (runId: string) =>
      (await db().select().from(t.estateProjectScheme).where(and(eq(t.estateProjectScheme.runId, runId), eq(t.estateProjectScheme.projectId, maple)))).map((u) => `${u.kind} ${u.externalId}`).sort();
    expect(await rows(delta.runId)).toEqual(await rows(full.runId));
    expect(await rows(delta.runId)).toHaveLength(4);
    const usage = await db().select().from(t.estateUsageCount).where(and(eq(t.estateUsageCount.runId, delta.runId), eq(t.estateUsageCount.projectId, maple)));
    expect(usage).toHaveLength(1);
    expect(fake.calls.some((c) => JSON.stringify([c.query, c.body]).includes(maple))).toBe(false);
    // A second delta keeps it too, and a full scan marks it gone.
    const again = await scan(fake, { kind: 'delta' });
    expect((await projects(again.runId)).get('MAPLE')!.goneAt).toBeNull();
    const last = await scan(fake);
    expect((await projects(last.runId)).get('MAPLE')!.goneAt).not.toBeNull();
    expect((await projects((await scan(fake, { kind: 'delta' })).runId)).get('MAPLE')!.goneAt).not.toBeNull();
  }, 120_000);

  it('keeps a project it does not see exactly as it was, its field contexts too (S3)', async () => {
    const fake = world();
    const full = await scan(fake);
    const umbel = idOf(fake, 'UMBEL');
    const risk = async (runId: string) => (await schemes(runId, 'field')).map((f) => f.raw as RawScheme['field']).find((f) => f.name === 'Risk Tier')!;
    const own = (await risk(full.runId)).contexts.find((c) => !c.global && c.projectIds.includes(umbel))!;
    const configOf = async (runId: string) => (await loadConfigurations(db(), runId)).configurations.find((c) => c.projects.some((p) => p.projectId === umbel))?.fingerprint;
    const was = await configOf(full.runId);
    expect(was).toBeDefined();
    // LOVAGE has only the global context of Risk Tier: it is kept on it, and never written into it.
    expect(contextsFor((await risk(full.runId)).contexts, idOf(fake, 'LOVAGE')).map((c) => c.global)).toEqual([true]);
    fake.change((e) => removeProject('LOVAGE')(removeProject('UMBEL')(e)));
    const delta = await scan(fake, { kind: 'delta' });
    expect(await configOf(delta.runId)).toBe(was);
    expect(contextsFor((await risk(delta.runId)).contexts, umbel)).toEqual([own]);
    // Its context is deleted too: it keeps it all the same, and no other project gains it.
    const drop = (body: { values: Array<{ id?: unknown; contextId?: unknown }> }) => ({ ...body, values: body.values.filter((c) => String(c.id ?? c.contextId) !== own.id), total: undefined });
    const gone = tamper(fake, /\/context(\/issuetypemapping|\/projectmapping)?$/, drop);
    const second = await scan(gone, { kind: 'delta' });
    expect(await configOf(second.runId)).toBe(was);
    const after = (await risk(second.runId)).contexts;
    expect(contextsFor(after, umbel).map((c) => [c.id, c.options, c.projectIds])).toEqual([[own.id, own.options, [umbel]]]);
    expect(contextsFor(after, idOf(fake, 'VERBENA')).map((c) => c.global)).toEqual([true]);
    // A project kept on a global context is not written into it.
    for (const f of await schemes(second.runId, 'field')) for (const c of (f.raw as RawScheme['field']).contexts) if (c.global) expect(c.projectIds, f.name!).toEqual([]);
    // Its context is still there, with other options, and Jira gives the field again: it keeps the options it had.
    const global = (await risk(full.runId)).contexts.find((c) => c.global)!;
    const changed = tamper(
      tamper(fake, /\/context(\/issuetypemapping|\/projectmapping)?$/, (body: { values: Array<{ id?: unknown; contextId?: unknown }> }) => ({ ...body, values: body.values.filter((c) => String(c.id ?? c.contextId) !== global.id), total: undefined })),
      new RegExp(`/context/${own.id}/option$`),
      (body: { values: Array<{ value: string }> }) => ({ ...body, values: body.values.slice(0, -1), total: undefined }),
    );
    const third = await scan(changed, { kind: 'delta' });
    expect(await configOf(third.runId)).toBe(was);
    expect(contextsFor((await risk(third.runId)).contexts, umbel).map((c) => c.options)).toEqual([own.options]);
  }, 120_000);

  it('lets a new project take the key of one that is no longer listed', async () => {
    const fake = world();
    await scan(fake);
    const maple = idOf(fake, 'MAPLE');
    // As if MAPLE had held the key JUNIPER when the base was read, and JUNIPER another.
    await db().execute(sql`update estate.project set key = 'OLDKEY' where key = 'JUNIPER'`);
    await db().execute(sql`update estate.project set key = 'JUNIPER' where project_id = ${maple}`);
    fake.change(e31ProjectGone);
    const delta = await scan(fake, { kind: 'delta' });
    expect(delta.status).toBe('complete');
    const rows = await db().select().from(t.estateProject).where(and(eq(t.estateProject.runId, delta.runId), eq(t.estateProject.key, 'JUNIPER')));
    expect(rows.map((r) => [r.projectId === maple, r.goneAt !== null]).sort()).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  it('counts a project again when its issues changed', async () => {
    const fake = world();
    await scan(fake);
    fake.change((e) => {
      const fir = e.projects.find((p) => p.key === 'FIR')!;
      fir.usage = { issues: { ...fir.usage.issues, Epic: 102 }, filled: { deliverableId: { Epic: 60 } } };
      return e;
    });
    const delta = await scan(fake, { kind: 'delta' });
    const [usage] = await db().select().from(t.estateUsageCount).where(and(eq(t.estateUsageCount.runId, delta.runId), eq(t.estateUsageCount.projectId, idOf(fake, 'FIR'))));
    expect([usage!.filled, usage!.total]).toEqual([60, 102]);
    expect((await projects(delta.runId)).get('FIR')!.epicLevelCount).toBe(106);
  }, 60_000);

  it('is dropped, not carried on, once another scan is the current one', async () => {
    const fake = world();
    await scan(fake);
    const stopped = await scan(fake, { kind: 'delta', requestBudget: 12 });
    expect(stopped.status).toBe('partial');
    await scan(fake);
    const next = await scan(fake, { kind: 'delta' });
    expect(next).toMatchObject({ status: 'complete', resumed: false });
    expect((await run(stopped.runId)).status).toBe('failed');
  }, 60_000);

  it('needs a complete scan with the same template', async () => {
    await scan(world());
    await expect(scan(world(), { kind: 'delta', templateVersion: '0.4.0' })).rejects.toThrow('Run a full scan first');
  });
});
