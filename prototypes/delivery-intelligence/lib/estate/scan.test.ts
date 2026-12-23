/** The crawler against the sample estate, through the real transport and a real database (packet 08, section 11). */
import { eq, isNotNull, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as t from '@/lib/db/schema';
import { currentScan } from './current';
import { contextsFor, type RawScheme } from './raw';
import { COUNT_MISMATCH, WRITE_GATE } from './scan';
import { e27UnrelatedField, e29FiftyOnOneScheme, e31ProjectGone, e32EmptyProjectList } from './sample/cases';
import { buildEstate } from './sample/estate';
import { SAMPLE_CLOUD_ID } from './sample/model';
import { PERSONAL_MARKERS } from './sample/people';
import { DAY, scanHarness } from './sample/scan-harness';

describe.skipIf(!process.env.DATABASE_URL)('the estate scan', () => {
  const h = scanHarness('scan');
  const { clientOf, scan, world, projects, schemes, run, idOf } = h;
  const db = () => h.db;

  it('reads the whole sample estate once, and nothing twice (E29, E37)', async () => {
    const fake = world();
    const result = await scan(fake);
    expect(result).toMatchObject({ status: 'complete', resumed: false, left: 0, errors: [] });
    expect(result.requests).toBe(fake.calls.length);
    expect((await run(result.runId)).requestCount).toBe(fake.calls.length);
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(result.runId);
    const asked = fake.calls.map((c) => JSON.stringify([c.method, c.path, c.query, c.body]));
    expect(asked.filter((a, i) => asked.indexOf(a) !== i)).toEqual([]);

    const found = await projects(result.runId);
    expect(found.size).toBe(60);
    expect(found.get('ALDER')).toMatchObject({ name: 'Alder Ledger', style: 'company', silo: 'Harbour silo', archived: false, issueCount: 104, epicLevelCount: 14, extraTypeCount: 0, boardCount: 1, class: null, goneAt: null });
    expect(found.get('ALDER')!.leadAccountId).toMatch(/^sample-account-\d+$/);
    expect(found.get('HOLLY')!.archived).toBe(true);
    expect(found.get('ZEDOARY')).toMatchObject({ style: 'team', epicLevelCount: null, boardCount: 0 });
    expect(found.get('CYPRESS')).toMatchObject({ issueCount: 30, epicLevelCount: 0 }); // E16
    expect([found.get('WOAD')!.extraTypeCount, found.get('XERANTH')!.extraTypeCount]).toEqual([5, 0]); // E12
    // E24, and the total comes from the same issue types as the filled count.
    const usage = await db().select().from(t.estateUsageCount).where(eq(t.estateUsageCount.runId, result.runId));
    const of = (key: string) => usage.filter((x) => x.projectId === found.get(key)!.projectId).map((x) => [x.filled, x.total]);
    expect([of('FIR'), of('FIG'), of('BIRCH')]).toEqual([[[49, 100]], [[50, 100]], []]);
  });

  it('stores each scheme as it is, and which projects use it', async () => {
    const fake = world();
    const { runId } = await scan(fake);
    const site = fake.site();
    const uses = await db().select().from(t.estateProjectScheme).where(eq(t.estateProjectScheme.runId, runId));
    const kinds = { 'issue-type-scheme': 'its', 'workflow-scheme': 'ws', 'field-scheme': 'fs', 'issue-type-screen-scheme': 'itss' } as const;
    for (const row of site.projects.filter((p) => !p.project.team))
      for (const [kind, short] of Object.entries(kinds)) {
        const id = uses.find((u) => u.projectId === row.id && u.kind === kind)?.externalId;
        expect(id, `${row.project.key} ${kind}`).toBe(site.locators.get(row.schemes[short]!) ?? 'default');
      }
    const workflows = await schemes(runId, 'workflow');
    const changed = workflows.find((w) => w.name === 'PDLC (config M)')!.raw as RawScheme['workflow'];
    expect(changed.transitions.filter((x) => x.type === 'GLOBAL')).toEqual([{ name: 'Reset', type: 'GLOBAL', from: [], to: 'Ideation & Requirements' }]);
    expect((workflows.find((w) => w.name === 'Delivery')!.raw as RawScheme['workflow']).statuses).toContainEqual({ name: 'In review', category: 'IN_PROGRESS' });
    // VERBENA's scheme has no id, and arrives with the project.
    const fallback = (await schemes(runId, 'workflow-scheme')).find((s) => s.externalId === 'default')!;
    expect((fallback.raw as RawScheme['workflow-scheme']).defaultWorkflow).toBe('Task');
    // Configuration N has its own context for Risk Tier, without T4. ALDER has the global one.
    const risk = (await schemes(runId, 'field')).map((f) => f.raw as RawScheme['field']).find((f) => f.name === 'Risk Tier')!;
    const options = (key: string) => contextsFor(risk.contexts, idOf(fake, key)).map((c) => c.options);
    expect([options('UMBEL'), options('ALDER')]).toEqual([[['T1', 'T2', 'T3']], [['T1', 'T2', 'T3', 'T4']]]);
    expect(risk.contexts.every((c) => c.issueTypeIds === 'any')).toBe(true);
    // The short text field has no options to ask for, and unrelated fields are not read at all.
    expect(fake.calls.filter((c) => c.path.endsWith('/option')).length).toBeGreaterThan(0);
    const fields = (await schemes(runId, 'field')).map((f) => f.name);
    expect(fields).toContain('DELIVERABLE ID');
    expect(fields).not.toContain('Cost Centre');
    // Own types of a team-managed project are not the site's.
    const types = (await schemes(runId, 'site')).find((s) => s.externalId === 'issue-types')!.raw as Array<{ name: string }>;
    expect(types.filter((x) => x.name === 'Epic')).toHaveLength(1);
  });

  it('reads what the sample estate has no case of: an edit screen of its own, options out of use, options under an option', async () => {
    const fake = world();
    const usual = await scan(fake);
    const screens = (await schemes(usual.runId, 'screen')).map((s) => s.externalId);
    const changed = await scan(fake, {
      createClient: (beforeRequest) => {
        const client = clientOf(fake)(beforeRequest);
        return {
          ...client,
          screenScheme: async () => ({ id: 1, name: 'Split', screens: { default: 7, create: Number(screens[0]), edit: Number(screens[1]) } }),
          options: async () => [{ id: '1', value: 'Used' }, { id: '2', value: 'Retired', disabled: true }, { id: '3', value: 'Under', optionId: '1' }],
        };
      },
    });
    expect((await schemes(changed.runId, 'screen')).map((s) => s.externalId)).toEqual(screens.slice(0, 2)); // and not the default, which nothing falls back to
    expect((await schemes(changed.runId, 'screen-scheme'))[0]).toMatchObject({ name: 'Split', raw: { default: '7', create: screens[0], edit: screens[1] } });
    const options = (await schemes(changed.runId, 'field')).flatMap((f) => (f.raw as RawScheme['field']).contexts.map((c) => c.options)).filter((o) => o !== null);
    expect(new Set(options.map(String))).toEqual(new Set(['Used']));
  });

  it('records what it may not read, and goes on (E17, E18, E38 to E40)', async () => {
    const fake = world();
    const { runId, notRead } = await scan(fake);
    const site = fake.site();
    expect(notRead.filter((u) => u.kind === 'workflow-scheme').map((u) => u.id).sort()).toEqual(['ws:A:e17', 'ws:A:e18', 'ws:A:e38'].map((l) => site.locators.get(l)!).sort());
    expect(notRead.filter((u) => u.kind === 'counts')).toEqual(
      [
        { kind: 'counts', id: idOf(fake, 'GENTIAN'), reason: 'Jira refused access (403).' },
        { kind: 'counts', id: idOf(fake, 'HELIOTROPE'), reason: expect.stringMatching(`^${COUNT_MISMATCH}: the project reports 40 issues`) },
      ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
    expect(notRead).toHaveLength(5);
    const refused = (await schemes(runId, 'workflow-scheme')).filter((s) => s.raw === null);
    expect(refused).toHaveLength(3);
    expect(refused.every((s) => s.contentHash === null)).toBe(true);
    const found = await projects(runId);
    expect([found.get('FOXGLOVE')!.issueCount, found.get('FOXGLOVE')!.epicLevelCount]).toEqual([null, 14]);
    expect(found.get('HELIOTROPE')).toMatchObject({ issueCount: 40, epicLevelCount: null });
    // Nothing is counted in a project whose counts were not read, or that is set aside.
    const counted = new Set((await db().select().from(t.estateUsageCount)).map((u) => u.projectId));
    for (const key of ['GENTIAN', 'HELIOTROPE', 'FOXGLOVE', 'HOLLY', 'CEDAR', 'BIRCH', 'ZEDOARY']) expect(counted.has(idOf(fake, key)), key).toBe(false);
  });

  it('goes on when a whole list is refused', async () => {
    const fake = world();
    fake.fail({ path: '/rest/api/3/issueLinkType', status: 403 });
    fake.fail({ path: '/rest/agile/1.0/board', status: 403 });
    const { status, runId, notRead } = await scan(fake);
    expect(status).toBe('complete');
    expect(notRead.filter((u) => u.kind === 'list').map((u) => u.id)).toEqual(['boards', 'link-types']);
    expect((await projects(runId)).get('ALDER')!.boardCount).toBeNull();
  });

  it('goes on past one scheme it cannot use, but not past a list', async () => {
    const fake = world();
    const path = `/rest/api/3/workflowscheme/${fake.site().locators.get('ws:A:1')!}`;
    fake.fail({ path, status: 500 });
    const { status, notRead, runId } = await scan(fake);
    expect(status).toBe('complete');
    expect(notRead).toContainEqual({ kind: 'workflow-scheme', id: path.split('/').pop(), reason: expect.stringContaining('500') });
    expect((await schemes(runId, 'workflow-scheme')).find((s) => path.endsWith(`/${s.externalId}`))!.raw).toBeNull();
    for (const list of ['/rest/api/3/issuetype', '/rest/api/3/workflowscheme/project']) {
      const other = world();
      other.fail({ path: list, status: 500 });
      expect((await scan(other)).status, list).toBe('partial');
    }
  });

  it('stores no name, email, picture or personal board (E43)', async () => {
    const { runId } = await scan(world());
    expect(await projects(runId)).toHaveProperty('size', 60);
    const names = await db().execute<{ table_name: string }>(sql`select table_name from information_schema.tables where table_schema = 'estate' order by 1`);
    expect(names.rows.length).toBe(13);
    for (const { table_name } of names.rows) {
      const { rows } = await db().execute<{ text: string | null }>(sql`select string_agg(to_jsonb(x)::text, ' ') as text from ${sql.identifier('estate')}.${sql.identifier(table_name)} x`);
      for (const m of PERSONAL_MARKERS) expect(rows[0]!.text?.includes(m.marker) ?? false, `${table_name}: ${m.kind}`).toBe(false);
    }
  });

  it('stops at its budget, keeps the last complete scan in view, and carries on (E30)', async () => {
    const first = await scan(world());
    const fake = world(e31ProjectGone);
    let last;
    const ids = new Set<string>();
    let runs = 0;
    do {
      last = await scan(fake, { requestBudget: 150 });
      ids.add(last.runId);
      runs += 1;
      expect(last.requests).toBeLessThanOrEqual(150);
      expect(last.resumed).toBe(runs > 1);
      if (last.status === 'partial') {
        expect(last.errors).toEqual([{ code: 'budget', text: expect.stringContaining('150 requests') }]);
        expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(first.runId);
        expect((await projects(last.runId)).has('MAPLE')).toBe(false); // not listed, and not marked gone either
      }
    } while (last.status === 'partial' && runs < 20);
    expect(last.status).toBe('complete');
    expect(runs).toBeGreaterThan(2);
    expect(ids.size).toBe(1);
    expect(last.errors).toEqual([]);
    expect((await run(last.runId)).requestCount).toBe(fake.calls.length);
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(last.runId);
    expect((await projects(last.runId)).get('MAPLE')!.goneAt).not.toBeNull();
    // Only the unit that was cut short was asked again, once for each stop.
    const asked = fake.calls.map((c) => JSON.stringify([c.path, c.query, c.body]));
    expect(asked.length - new Set(asked).size).toBeLessThan(runs * 12);
    // It holds what a scan in one go holds.
    const whole = await scan(world(e31ProjectGone));
    const content = async (runId: string) => (await db().select().from(t.estateScheme).where(eq(t.estateScheme.runId, runId))).map((s) => `${s.kind} ${s.externalId} ${s.contentHash}`).sort();
    expect(await content(last.runId)).toEqual(await content(whole.runId));
  }, 120_000);

  it('starts again when the unfinished scan is over 7 days old, or was made with other rules', async () => {
    const old = await scan(world(), { requestBudget: 50 });
    h.later(7 * DAY - 120_000);
    expect((await scan(world(), { requestBudget: 50 })).runId).toBe(old.runId);
    h.later(200_000);
    const fresh = await scan(world(), { requestBudget: 50 });
    expect(fresh.resumed).toBe(false);
    expect(await run(old.runId)).toMatchObject({ status: 'failed', errors: [{ code: 'budget' }, { code: 'replaced' }] });
    const other = await scan(world(), { requestBudget: 50, templateVersion: '0.4.0' });
    expect(other.resumed).toBe(false);
    expect((await run(fresh.runId)).status).toBe('failed');
  });

  it('carries on a scan that was cut off without a word', async () => {
    const cut = await scan(world(), { requestBudget: 50 });
    await db().update(t.estateScanRun).set({ status: 'running', finishedAt: null, errors: [] }).where(eq(t.estateScanRun.id, cut.runId));
    const next = await scan(world());
    expect(next).toMatchObject({ runId: cut.runId, resumed: true, status: 'complete' });
  });

  it('marks a project gone in a full scan, and brings it back (E31)', async () => {
    const fake = world();
    await scan(fake);
    const maple = idOf(fake, 'MAPLE');
    fake.change(e31ProjectGone);
    const second = await scan(fake);
    const gone = (await projects(second.runId)).get('MAPLE')!;
    expect(gone).toMatchObject({ projectId: maple, name: 'Maple Core' });
    expect(gone.goneAt).not.toBeNull();
    expect([...(await projects(second.runId)).values()].filter((p) => p.goneAt !== null)).toHaveLength(1);
    const third = await scan(fake);
    expect((await projects(third.runId)).get('MAPLE')!.goneAt).toBe(gone.goneAt);
    fake.change(() => buildEstate());
    const fourth = await scan(fake);
    expect((await projects(fourth.runId)).get('MAPLE')!.goneAt).toBeNull();
    expect((await projects(fourth.runId)).size).toBe(60);
  }, 120_000);

  it('fails on an empty project list, a refused one and a refused sign-in (E32)', async () => {
    const good = await scan(world());
    const empty = await scan(world(e32EmptyProjectList));
    expect(empty).toMatchObject({ status: 'failed', errors: [{ text: expect.stringContaining('lists no projects') }] });
    const refused = world();
    refused.fail({ path: '/rest/api/3/project/search', status: 403 });
    expect((await scan(refused)).status).toBe('failed');
    const signedOut = world();
    signedOut.fail({ path: '/rest/api/3/issuetype', status: 401 });
    expect(await scan(signedOut)).toMatchObject({ status: 'failed', resumed: false });
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(good.runId);
    expect(await db().select().from(t.estateProject).where(isNotNull(t.estateProject.goneAt))).toEqual([]);
    expect((await scan(world(), { requestBudget: 20 })).resumed).toBe(false); // a failed scan is never carried on
  }, 120_000);

  it('stops as partial when Jira is down, and passes a fault of its own on', async () => {
    const down = world();
    down.fail({ path: '/rest/api/3/issueLinkType', status: 503 });
    const stopped = await scan(down);
    expect(stopped).toMatchObject({ status: 'partial', errors: [{ code: 'JiraUnavailableError' }] });
    await expect(scan(world(), { assess: async () => Promise.reject(new Error('a fault with a secret in it')) })).rejects.toThrow('a fault');
    const failed = await run(stopped.runId);
    expect(failed).toMatchObject({ status: 'failed', errors: [{ code: 'unexpected' }] });
    expect(JSON.stringify(failed)).not.toContain('secret');
  });

  it('runs one scan at a time (E33)', async () => {
    const fake = world();
    let second: Promise<unknown> | undefined;
    const first = await scan(fake, {
      requestBudget: 20,
      log: () => {
        second ??= scan(world()).then(
          () => 'ran',
          (e: Error) => e.message,
        );
      },
    });
    expect(await second).toBe('Another estate scan is running.');
    expect(first.status).toBe('partial');
    expect(await db().select().from(t.estateScanRun)).toHaveLength(1);
    // The lock is free again, after a scan that worked and after one that was refused.
    expect((await scan(world(), { requestBudget: 20 })).resumed).toBe(true);
  });

  it('stops when the connection that holds its lock is lost, writes nothing more, and is carried on', async () => {
    const fake = world();
    const result = await scan(fake, {
      createClient: (beforeRequest) => {
        const client = clientOf(fake)(beforeRequest);
        return {
          ...client,
          linkTypes: async () => {
            await h.killLock();
            return client.linkTypes();
          },
        };
      },
    });
    // Another scan could have started by now, so nothing more is written, its end included.
    expect(result).toMatchObject({ status: 'partial', errors: [{ code: 'lock-lost', text: expect.stringContaining('scan lock was lost') }] });
    expect((await schemes(result.runId, 'site')).map((s) => s.externalId)).toEqual(['issue-types']);
    expect(await run(result.runId)).toMatchObject({ status: 'running', errors: [] });
    expect(await scan(world())).toMatchObject({ runId: result.runId, resumed: true, status: 'complete' });
  });

  it('waits for a write of the scan before it that passed its lock check, so none lands after it began (review of 08.6, a3)', async () => {
    // The old scan's write: it took the gate, found the lock held, and has not committed yet.
    const writer = await h.connect();
    await writer.query('begin');
    await writer.query('select pg_advisory_xact_lock_shared($1)', [WRITE_GATE]);
    let started = false;
    const next = scan(world(), { requestBudget: 20 }).then((r) => {
      started = true;
      return r;
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(started).toBe(false);
    await writer.query('commit');
    writer.release();
    expect((await next).status).toBe('partial');
  });

  it('holds the write gate in every write, before it checks the lock (review of 08.6, a3)', async () => {
    let held: unknown;
    const result = await scan(world(), {
      assess: async (tx, run) => {
        const inner = await h.assess(tx, run);
        return {
          ...inner,
          write: async (w) => {
            const { rows } = await w.execute(sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and objid = ${WRITE_GATE} and mode = 'ShareLock' and granted and pid = pg_backend_pid()`);
            held = rows[0];
            await inner.write(w);
          },
        };
      },
    });
    expect(result.status).toBe('complete');
    expect(held).toEqual({ n: 1 });
  });

  it('frees the lock when a scan throws', async () => {
    await expect(scan(world(), { kind: 'delta' })).rejects.toThrow('Run a full scan first');
    await expect(scan(world(), { kind: 'project' })).rejects.toThrow('project key');
    await expect(scan(world(), { requestBudget: 0 })).rejects.toThrow('budget');
    expect((await scan(world(), { requestBudget: 20 })).status).toBe('partial');
    const { rows } = await db().execute(sql`select 1 from pg_locks where locktype = 'advisory' and objid = 727203 and database = (select oid from pg_database where datname = current_database())`);
    expect(rows).toEqual([]);
  });

  it('reads one project without becoming the current view (E44)', async () => {
    const full = await scan(world());
    const fake = world();
    const one = await scan(fake, { kind: 'project', projectKey: 'UMBEL' });
    expect(one.status).toBe('complete');
    expect([...(await projects(one.runId)).keys()]).toEqual(['UMBEL']);
    expect(await schemes(one.runId, 'workflow-scheme')).toHaveLength(1);
    expect((await currentScan(db(), SAMPLE_CLOUD_ID))?.id).toBe(full.runId);
    const none = await scan(world(), { kind: 'project', projectKey: 'NOBODY' });
    expect(none).toMatchObject({ status: 'failed', errors: [{ text: expect.stringContaining('no project NOBODY') }] });
  });

  it('fetches a scheme once, however many projects share it (E29)', async () => {
    const fake = world(e29FiftyOnOneScheme);
    await scan(fake);
    expect(fake.calls.filter((c) => /\/workflowscheme\/\d+$/.test(c.path))).toHaveLength(1);
    expect(fake.calls.filter((c) => c.path === '/rest/api/3/issuetypescheme/mapping')).toHaveLength(1);
  });

  it('leaves an unrelated field out of what it reads (E27)', async () => {
    const plain = await scan(world());
    const extra = await scan(world(e27UnrelatedField));
    const fields = async (id: string) => (await schemes(id, 'field')).map((f) => f.contentHash);
    expect(await fields(extra.runId)).toEqual(await fields(plain.runId));
  }, 60_000);
});
