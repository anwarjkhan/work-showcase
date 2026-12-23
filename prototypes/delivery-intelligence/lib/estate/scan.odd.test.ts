/**
 * The scan against replies that are odd, cut short or empty, and against a lost lock or database (the review
 * of 08.4 and 08.5). Each reply is changed on its way back from the sample estate, so the real client reads it.
 */
import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { currentScan } from './current';
import { loadConfigurations } from './load';
import type { RawScheme } from './raw';
import { isDatabaseFault, type ScanResult } from './scan';
import { e31ProjectGone } from './sample/cases';
import { buildEstate } from './sample/estate';
import { SAMPLE_CLOUD_ID } from './sample/model';
import { scanHarness, tamper } from './sample/scan-harness';

type Reply = Record<string, unknown>;
type Values = { values: Reply[] };

describe.skipIf(!process.env.DATABASE_URL)('the estate scan, when Jira answers oddly', () => {
  const h = scanHarness('odd');
  const { clientOf, scan, world, projects, schemes, idOf } = h;
  const db = () => h.db;
  const notReadOf = async (runId: string) => (await loadConfigurations(db(), runId)).notRead;
  const units = (runId: string, kind: string) =>
    db()
      .select()
      .from(t.estateScanUnit)
      .where(and(eq(t.estateScanUnit.runId, runId), eq(t.estateScanUnit.kind, kind)))
      .orderBy(t.estateScanUnit.externalId);

  it('reads a transition with no end as a loop, and passes over a workflow no scheme uses (M1)', async () => {
    const odd = { id: '7f000000-0000-4000-8000-000000000001', name: 'Unused', statuses: [], transitions: [{ type: 'GLOBAL', links: [] }] };
    const fake = tamper(world(), /\/workflows\/search$/, (body: Values & Reply) => ({
      ...body,
      total: Number(body.total) + 1,
      values: [...body.values.map((w) => (w.name === 'Delivery' ? { ...w, transitions: [...(w.transitions as Reply[]), { name: 'Again', type: 'GLOBAL', links: [] }] } : w)), odd],
    }));
    const result = await scan(fake);
    expect(result).toMatchObject({ status: 'complete', errors: [] });
    expect(result.notRead).toHaveLength(5); // as with the sample as it is
    const delivery = (await schemes(result.runId, 'workflow')).find((w) => w.name === 'Delivery')!.raw as RawScheme['workflow'];
    expect(delivery.transitions).toContainEqual({ name: 'Again', type: 'GLOBAL', from: [], to: null });
    const loaded = await loadConfigurations(db(), result.runId);
    expect(loaded.configurations.some((c) => c.resolved.workflows.some((w) => w.transitions.some((x) => x.from === null && x.to === null)))).toBe(true);
  }, 60_000);

  it('records one workflow in an odd shape as not read, and goes on (M1)', async () => {
    const fake = tamper(world(), /\/workflows\/search$/, (body: Values & Reply) => ({ ...body, values: body.values.map((w) => (w.name === 'Delivery' ? { ...w, statuses: [] } : w)) }));
    const result = await scan(fake);
    expect(result.status).toBe('complete');
    const row = (await schemes(result.runId, 'workflow')).find((w) => w.name === 'Delivery')!;
    expect(row.raw).toBeNull();
    expect(await units(result.runId, 'workflow')).toEqual([expect.objectContaining({ externalId: row.externalId, state: 'not-read', reason: expect.stringContaining('it has no statuses') })]);
    const parts = (await notReadOf(result.runId)).flatMap((n) => n.parts).filter((p) => p.kind === 'workflow');
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) expect(p).toMatchObject({ id: row.externalId, dimensions: ['workflows'], reason: expect.stringContaining('it has no statuses') });
  }, 60_000);

  it('leaves out the types and workflows of team-managed projects, whatever their shape (M1)', async () => {
    const team = (x: Reply) => (x.scope as Reply | undefined)?.type === 'PROJECT';
    let fake = tamper(world(), /\/issuetype$/, (body: Reply[]) => body.map((x) => (team(x) ? { ...x, hierarchyLevel: 'odd' } : x)));
    fake = tamper(fake, /\/workflows\/search$/, (body: Values & Reply) => ({ ...body, values: body.values.map((w) => (team(w) ? { ...w, transitions: [{ type: 'ODD' }] } : w)) }));
    const result = await scan(fake);
    expect(result).toMatchObject({ status: 'complete', errors: [] });
    expect(result.notRead).toHaveLength(5);
  }, 60_000);

  it('records a site issue type in an odd shape as not read: its projects are not read and not counted (M1)', async () => {
    const fake = tamper(world(), /\/issuetype$/, (body: Reply[]) => body.map((x) => (x.name === 'Epic' && !x.scope ? { ...x, hierarchyLevel: null } : x)));
    const result = await scan(fake);
    expect(result.status).toBe('complete');
    const [unit] = await units(result.runId, 'issue-type');
    expect(unit).toMatchObject({ state: 'not-read', reason: expect.stringContaining('hierarchyLevel not in the expected form') });
    // Its Epic count would say 0, and make it Incompatible on a fact that was not read.
    expect((await projects(result.runId)).get('ALDER')).toMatchObject({ epicLevelCount: null, extraTypeCount: null });
    const alder = (await notReadOf(result.runId)).find((n) => n.projectId === idOf(fake, 'ALDER'))!;
    expect(alder.parts).toContainEqual({ kind: 'site', id: 'issue-types', dimensions: ['issue-types', 'hierarchy'], reason: expect.stringContaining(`Issue type ${unit!.externalId}`) });
  }, 60_000);

  it('records a template field in an odd shape as not read, and passes over another one (M1)', async () => {
    const fake = tamper(world(), /\/field\/search$/, (body: Values & Reply) => ({
      ...body,
      values: body.values.map((f) => (f.name === 'Risk Tier' ? { ...f, schema: 'odd' } : f.name === 'Cost Centre' ? { ...f, id: 'odd' } : f)),
    }));
    const result = await scan(fake);
    expect(result.status).toBe('complete');
    const risk = (await schemes(result.runId, 'field')).find((f) => f.name === 'Risk Tier')!;
    expect(risk.raw).toBeNull();
    expect(await units(result.runId, 'field')).toContainEqual(expect.objectContaining({ externalId: risk.externalId, state: 'not-read', reason: expect.stringContaining('schema not in the expected form') }));
    const alder = (await notReadOf(result.runId)).find((n) => n.projectId === idOf(fake, 'ALDER'))!;
    expect(alder.parts).toEqual([{ kind: 'field', id: risk.externalId, dimensions: ['fields'], reason: expect.stringContaining('schema not in the expected form') }]);
  }, 60_000);

  it('reads the link types as not read when one that could be a template one is odd, and passes over another', async () => {
    const template = tamper(world(), /\/issueLinkType$/, (body: { issueLinkTypes: Reply[] }) => ({ issueLinkTypes: body.issueLinkTypes.map((l, i) => (i === 0 ? { ...l, name: 5 } : l)) }));
    const result = await scan(template);
    expect(result.notRead).toContainEqual({ kind: 'list', id: 'link-types', reason: expect.stringContaining('a link type was not in the expected form') });
    const other = tamper(world(), /\/issueLinkType$/, (body: { issueLinkTypes: Reply[] }) => ({ issueLinkTypes: [...body.issueLinkTypes, { name: 'Mentions', inward: 5 }] }));
    const passed = await scan(other);
    expect(passed.notRead.filter((u) => u.id === 'link-types')).toEqual([]);
    expect((await schemes(passed.runId, 'site')).find((s) => s.externalId === 'link-types')!.raw).not.toBeNull();
  }, 60_000);

  it('says a workflow may be unlisted when one came without a name', async () => {
    const fake = tamper(world(), /\/workflows\/search$/, (body: Values & Reply) => ({ ...body, values: body.values.map((w) => (w.name === 'Delivery' ? { ...w, name: 5 } : w)) }));
    const result = await scan(fake);
    const delivery = (await schemes(result.runId, 'workflow')).find((w) => w.name === 'Delivery')!;
    expect(delivery).toMatchObject({ externalId: 'name:Delivery', raw: null });
    expect(await units(result.runId, 'workflow')).toEqual([expect.objectContaining({ externalId: 'name:Delivery', reason: expect.stringContaining('whose name could not be read') })]);
  }, 60_000);

  it('copies a workflow its base read when a delta lists the workflows again', async () => {
    // The base lacks one workflow, so the delta must list them all again. It still copies the one it knows.
    const missing = tamper(world(), /\/workflows\/search$/, (body: Values & Reply) => ({ ...body, values: body.values.filter((w) => w.name !== 'Task') }));
    const full = await scan(missing);
    const edited = tamper(world(), /\/workflows\/search$/, (body: Values & Reply) => ({
      ...body,
      values: body.values.map((w) => (w.name === 'Delivery' ? { ...w, transitions: [...(w.transitions as Reply[]), { name: 'Again', type: 'GLOBAL', links: [] }] } : w)),
    }));
    const delta = await scan(edited, { kind: 'delta' });
    const hash = async (runId: string, name: string) => (await schemes(runId, 'workflow')).find((w) => w.name === name)?.contentHash ?? null;
    expect(await hash(delta.runId, 'Delivery')).toBe(await hash(full.runId, 'Delivery'));
    expect(await hash(full.runId, 'Task')).toBeNull();
    expect(await hash(delta.runId, 'Task')).not.toBeNull();
  }, 60_000);

  it('passes over an odd entry of an assignment list: only the projects it named are not read', async () => {
    let first = '';
    const fake = tamper(world(), /\/issuetypescheme\/project$/, (body: Values & Reply) => {
      first ||= String((body.values[0]!.projectIds as string[])[0]);
      return { ...body, values: body.values.map((a, i) => (i === 0 ? { ...a, projectIds: 'odd' } : a)) };
    });
    const result = await scan(fake);
    expect(result.status).toBe('complete');
    // The first entry of each batch of 50.
    expect(result.notRead.filter((u) => u.kind === 'assignments')).toEqual([1, 2].map(() => expect.objectContaining({ reason: expect.stringContaining('1 of the entries') })));
    const missing = (await notReadOf(result.runId)).find((n) => n.projectId === first)!;
    expect(missing.parts).toContainEqual(expect.objectContaining({ kind: 'issue-type-scheme', id: null }));
  }, 60_000);

  it('reads an empty answer where Jira always has something as not read, never as nothing (S2)', async () => {
    const empty = (body: Values & Reply) => ({ ...body, values: [], total: 0, isLast: true });
    const cases: Array<[string, RegExp, (body: Values & Reply) => unknown, string]> = [
      ['issue-type-scheme', /\/issuetypescheme\/mapping$/, empty, 'Jira gave the issue-type-scheme no issue types'],
      ['field-scheme', /\/fieldschemes\/\d+\/fields$/, empty, 'Jira gave the field-scheme no fields'],
      ['list', /\/field\/search$/, empty, 'Jira listed no custom fields'],
      ['issue-type-screen-scheme', /\/issuetypescreenscheme\/mapping$/, empty, 'Jira gave the issue-type-screen-scheme no screen schemes'],
      ['screen', /\/screens\/\d+\/tabs$/, () => [], 'Jira gave the screen no tabs'],
      ['list', /\/issueLinkType$/, () => ({ issueLinkTypes: [] }), 'Jira listed no link types'],
      ['list', /\/issuetype$/, () => [], 'Jira listed no issue types'],
    ];
    for (const [kind, path, edit, reason] of cases) {
      const result = await scan(tamper(world(), path, edit));
      // A whole kind of scheme with nothing in it is a kind lost: the scan is partial and the last good view stays (review of 08.6, a1).
      if (['issue-type-scheme', 'field-scheme', 'issue-type-screen-scheme'].includes(kind)) {
        expect(result, reason).toMatchObject({ status: 'partial', errors: [{ text: expect.stringContaining(kind) }] });
        // Jira mends, and the same scan carries on to the end, so the next case starts clean.
        expect(await scan(world()), reason).toMatchObject({ runId: result.runId, status: 'complete' });
        continue;
      }
      expect(result.status, reason).toBe('complete');
      const loaded = await loadConfigurations(db(), result.runId);
      expect(loaded.configurations, reason).toEqual([]);
      expect(loaded.notRead, reason).toHaveLength(58);
      expect(result.notRead, reason).toContainEqual({ kind, id: expect.any(String), reason: expect.stringContaining(reason) });
    }
  }, 180_000);

  it('reads a context the project mapping leaves out, and a field scheme with its types in another form, as not read', async () => {
    let fake = tamper(world(), /\/context\/projectmapping$/, (body: Values & Reply) => ({ ...body, values: body.values.filter((m) => m.isGlobalContext === true), total: undefined }));
    let result = await scan(fake);
    expect(result.notRead.filter((u) => u.kind === 'field').map((u) => u.reason)).toContain('A context came without its projects, so the field was not used.');
    // One scheme only: all of them would lose a whole kind, which ends the scan partial (review of 08.6, a1).
    let first = true;
    fake = tamper(world(), /\/fieldschemes\/\d+\/fields$/, (body: Values & Reply) => {
      const odd = first;
      first = false;
      return { ...body, values: body.values.map((f, i) => (odd && i === 0 ? { ...f, restrictedToWorkTypes: '10001' } : f)) };
    });
    result = await scan(fake);
    const refused = result.notRead.filter((u) => u.kind === 'field-scheme');
    expect(refused.length).toBeGreaterThan(0);
    for (const u of refused) expect(u.reason).toContain('issue types in another form');
    // Left out altogether, it limits the field to no type.
    fake = tamper(world(), /\/fieldschemes\/\d+\/fields$/, (body: Values & Reply) => ({ ...body, values: body.values.map(({ restrictedToWorkTypes: _r, ...f }) => f) }));
    result = await scan(fake);
    expect(result.notRead.filter((u) => u.kind === 'field-scheme')).toEqual([]);
  }, 60_000);

  it('says why each workflow was not read when the workflow list is refused', async () => {
    const fake = world();
    fake.fail({ path: '/rest/api/3/workflows/search', status: 403 });
    const result = await scan(fake);
    expect(result.status).toBe('complete');
    const parts = (await notReadOf(result.runId)).flatMap((n) => n.parts).filter((p) => p.kind === 'workflow');
    expect(parts.length).toBeGreaterThan(0);
    for (const p of parts) expect(p.reason).toBe('Jira refused access (403).');
  }, 60_000);

  it('stops as partial on a project list shorter than its total, and marks nothing gone (S1)', async () => {
    const good = await scan(world());
    const fake = tamper(world(), /\/project\/search$/, (body: Values & Reply) => ({ ...body, values: body.values.slice(0, 10), isLast: true }));
    const cut = await scan(fake);
    expect(cut).toMatchObject({ status: 'partial', errors: [{ text: expect.stringContaining('incomplete') }] });
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(good.runId);
    expect(await projects(cut.runId)).toHaveProperty('size', 0);
  }, 60_000);

  it('fails, and keeps the last good view, when every list of schemes is refused (S4)', async () => {
    const good = await scan(world());
    const fake = world();
    for (const path of ['issuetypescheme/project', 'workflowscheme/project', 'config/fieldschemes/projects', 'issuetypescreenscheme/project']) fake.fail({ path: `/rest/api/3/${path}`, status: 403 });
    const refused = await scan(fake);
    expect(refused).toMatchObject({ status: 'failed', errors: [{ text: expect.stringContaining('none of the schemes') }] });
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(good.runId);
  }, 60_000);

  it('ends partial, and keeps the last good view, when one whole kind of scheme is refused (review of 08.6, a1)', async () => {
    const good = await scan(world());
    const fake = world();
    fake.fail({ path: '/rest/api/3/workflowscheme/project', status: 403 });
    const refused = await scan(fake);
    expect(refused).toMatchObject({ status: 'partial', errors: [{ text: expect.stringContaining('workflow-scheme') }] });
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(good.runId);
    // The permission is put right: the same scan carries on, asks again what was refused, and completes.
    fake.clearFaults();
    const mended = await scan(fake);
    expect(mended).toMatchObject({ runId: refused.runId, resumed: true, status: 'complete' });
    expect(mended.notRead).toHaveLength(5); // as with the sample as it is
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(mended.runId);
  }, 120_000);

  it('does not read a field as having no context when the mappings name contexts the list leaves out (review of 08.6, a2)', async () => {
    const fake = tamper(world(), /\/field\/[^/]+\/context$/, (body: Values & Reply) => ({ ...body, values: [], total: 0, isLast: true }));
    const result = await scan(fake);
    expect(result.status).toBe('complete');
    const fields = result.notRead.filter((u) => u.kind === 'field');
    expect(fields.length).toBeGreaterThan(0);
    for (const u of fields) expect(u.reason).toBe('A context was named by the project or issue type mapping but not listed, so the field was not used.');
    // No field is a field with no context: every configuration that uses one of them is not read.
    const loaded = await loadConfigurations(db(), result.runId);
    expect(loaded.configurations.flatMap((c) => c.resolved.fields.filter((f) => f.contexts.length === 0).map((f) => f.name))).toEqual([]);
  }, 60_000);

  it('does not mark gone a project a later scan has listed, when a full scan carries on (M2)', async () => {
    const fake = world(e31ProjectGone);
    await scan(fake);
    const stopped = await scan(fake, { requestBudget: 150 });
    expect(stopped.status).toBe('partial');
    fake.change(() => buildEstate()); // MAPLE is made
    const delta = await scan(fake, { kind: 'delta' });
    expect((await projects(delta.runId)).get('MAPLE')!.goneAt).toBeNull();
    let last: ScanResult;
    let runs = 0;
    do last = await scan(fake, { requestBudget: 150 });
    while (last.status === 'partial' && ++runs < 30);
    expect(last).toMatchObject({ runId: stopped.runId, status: 'complete' });
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(last.runId);
    expect([...(await projects(last.runId)).values()].filter((p) => p.goneAt !== null)).toEqual([]);
    // It is shown as the delta had it, and says it was not read.
    expect((await projects(last.runId)).get('MAPLE')).toMatchObject({ goneAt: null, name: 'Maple Core' });
    expect(last.notRead).toContainEqual({ kind: 'late-project', id: idOf(fake, 'MAPLE'), reason: expect.stringContaining('after this scan read its project list') });
    // A project that has gone since is still marked gone.
    fake.change(e31ProjectGone);
    const stoppedAgain = await scan(fake, { requestBudget: 150 });
    do last = await scan(fake, { requestBudget: 150 });
    while (last.status === 'partial' && ++runs < 60);
    expect(last.runId).toBe(stoppedAgain.runId);
    expect((await projects(last.runId)).get('MAPLE')?.goneAt ?? null).not.toBeNull();
  }, 240_000);

  it('fails when the project list it reads again to mark projects gone is empty', async () => {
    const fake = world();
    await scan(fake);
    const stopped = await scan(fake, { requestBudget: 150 });
    expect(stopped.status).toBe('partial');
    const emptied = tamper(fake, /\/project\/search$/, (body: Values & Reply) => ({ ...body, values: [], total: 0, isLast: true }));
    let last: ScanResult;
    let runs = 0;
    do last = await scan(emptied, { requestBudget: 150 });
    while (last.status === 'partial' && ++runs < 30);
    expect(last).toMatchObject({ runId: stopped.runId, status: 'failed', errors: [{ text: expect.stringContaining('lists no projects') }] });
    expect(await db().select().from(t.estateProject).where(and(eq(t.estateProject.runId, stopped.runId)))).toHaveLength(60);
  }, 120_000);

  it('says the budget is too small when a run finishes nothing', async () => {
    const fake = world();
    const options = {
      requestBudget: 1,
      createClient: (beforeRequest: () => void) => {
        const client = clientOf(fake)(beforeRequest);
        return { ...client, issueTypes: async () => (await client.linkTypes(), client.issueTypes()) };
      },
    };
    expect((await scan(fake, options)).errors).toEqual([{ code: 'budget', text: expect.stringContaining('carries on from here') }]);
    expect((await scan(fake, options)).errors).toEqual([{ code: 'budget', text: expect.stringContaining('raise the budget') }]);
  });
});

describe.skipIf(!process.env.DATABASE_URL)('the estate scan, when it loses its lock or its database', () => {
  const h = scanHarness('lost');
  const { clientOf, scan, world, run } = h;

  /** A scan whose link types are read only after `meanwhile` has run, with the lock already lost. */
  const cutOff = (meanwhile: () => Promise<unknown>, options: { quiet?: boolean } = {}) => {
    const fake = world();
    return scan(fake, {
      // A connection that dies without a word sends no event. The scan must find out by asking.
      connect: async () => {
        const connection = await h.connect();
        if (options.quiet) connection.on = (() => connection) as never;
        return connection;
      },
      createClient: (beforeRequest) => {
        const client = clientOf(fake)(beforeRequest);
        return {
          ...client,
          linkTypes: async () => {
            await h.killLock();
            await meanwhile();
            return client.linkTypes();
          },
        };
      },
    });
  };

  it('writes nothing more once its lock is lost: the scan that took over keeps its run (M3, stopped)', async () => {
    let second: ScanResult | undefined;
    const first = await cutOff(async () => {
      second = await scan(world(), { requestBudget: 40 });
    });
    expect(second).toMatchObject({ resumed: true, status: 'partial' });
    expect(first).toMatchObject({ runId: second!.runId, status: 'partial', errors: [{ code: 'lock-lost' }] });
    const row = await run(first.runId);
    expect(row).toMatchObject({ status: 'partial', errors: [{ code: 'budget' }] });
    const third = await scan(world());
    expect(third).toMatchObject({ runId: first.runId, resumed: true, status: 'complete', errors: [] });
  }, 60_000);

  it('writes nothing more once its lock is lost: the scan that took over completes (M3, completed)', async () => {
    let second: ScanResult | undefined;
    const first = await cutOff(async () => {
      second = await scan(world());
    });
    expect(second).toMatchObject({ resumed: true, status: 'complete' });
    expect(first).toMatchObject({ runId: second!.runId, status: 'partial', errors: [{ code: 'lock-lost' }] });
    const row = await run(first.runId);
    expect(row).toMatchObject({ status: 'complete', errors: [] });
    expect(row.requestCount).toBe((await run(second!.runId)).requestCount);
  }, 60_000);

  it('finds a lost lock without the connection saying so, while another holds it (M3)', async () => {
    const other = await h.connect();
    try {
      const first = await cutOff(async () => expect((await other.query('select pg_try_advisory_lock(727203) as ok')).rows).toEqual([{ ok: true }]), { quiet: true });
      expect(first).toMatchObject({ status: 'partial', errors: [{ code: 'lock-lost' }] });
      expect(await run(first.runId)).toMatchObject({ status: 'running' });
      expect((await h.db.select().from(t.estateScheme).where(eq(t.estateScheme.runId, first.runId))).map((s) => s.externalId)).toEqual(['issue-types']);
    } finally {
      await other.query('select pg_advisory_unlock_all()');
      other.release();
    }
  }, 60_000);

  /** The database as the scan sees it, with one transaction refused by the given error. */
  const failing = (error: Error, after: number) => {
    let calls = 0;
    return new Proxy(h.db, {
      get(target, key, receiver) {
        if (key === 'transaction' && ++calls === after)
          return async () => {
            throw error;
          };
        return Reflect.get(target, key, receiver);
      },
    });
  };

  it('stops as partial when the database goes away, and the next run carries on (S5)', async () => {
    const gone = Object.assign(new Error('terminating connection due to administrator command'), { code: '57P01' });
    await expect(scan(world(), { db: failing(gone, 30) })).rejects.toThrow('administrator');
    const [row] = await h.db.select().from(t.estateScanRun);
    expect(row).toMatchObject({ status: 'partial', errors: [{ code: 'database' }] });
    expect(await scan(world())).toMatchObject({ runId: row!.id, resumed: true, status: 'complete' });
  }, 60_000);

  it('fails on a fault of its own in the database, such as a broken rule', async () => {
    const broken = Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' });
    await expect(scan(world(), { db: failing(broken, 30) })).rejects.toThrow('duplicate key');
    const [row] = await h.db.select().from(t.estateScanRun);
    expect(row).toMatchObject({ status: 'failed', errors: [{ code: 'unexpected' }] });
  }, 60_000);
});

describe('isDatabaseFault', () => {
  it('knows a database that went away, inside the errors that wrap it, and nothing else', () => {
    const coded = (code: string) => Object.assign(new Error('x'), { code });
    for (const e of [coded('57P01'), coded('08006'), coded('40001'), coded('ECONNRESET'), coded('ECONNREFUSED'), new Error('Connection terminated unexpectedly'), new Error('outer', { cause: coded('57P01') })])
      expect(isDatabaseFault(e), String((e as { code?: string }).code ?? e.message)).toBe(true);
    for (const e of [coded('23505'), coded('42P01'), coded('57'), new Error('x'), 'a string', null]) expect(isDatabaseFault(e), String(e)).toBe(false);
  });
});
