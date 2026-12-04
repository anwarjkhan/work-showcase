/**
 * Database schema tests. They run the committed migrations against PGlite
 * (Postgres compiled to WebAssembly, in process), so no Docker or server is needed.
 *
 * 1. The migrations apply cleanly to an empty database.
 * 2. The whole synthetic portfolio loads into core without breaking a constraint,
 *    and every array lands with the right row count. This is the write half of the
 *    phase 1 contract test; the read half arrives with DbSource.
 * 3. The rules the database itself enforces actually refuse bad rows.
 * 4. The role script runs and gives each role the access the spec describes.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, describe, expect, it } from 'vitest';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { writePortfolio } from './load-portfolio';
import * as schema from './schema';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('database schema', () => {
  const client = new PGlite();
  const db = drizzle({ client, schema });
  const data = createSyntheticPortfolio();

  /** Row count of a fully qualified table. */
  const count = async (table: string): Promise<number> => {
    const r = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
    return r.rows[0]?.n ?? -1;
  };

  /** Expects a statement to be refused by the database, naming the constraint or error. */
  const refuses = async (statement: string, match: RegExp): Promise<void> => {
    await expect(client.exec(statement)).rejects.toThrow(match);
  };

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: path.join(here, 'migrations') });
    await writePortfolio(db as never, data);
  }, 60_000);

  it('creates the four schemas', async () => {
    const r = await client.query<{ nspname: string }>(
      `SELECT nspname FROM pg_namespace WHERE nspname IN ('raw', 'core', 'app', 'sync') ORDER BY nspname`,
    );
    expect(r.rows.map((x) => x.nspname)).toEqual(['app', 'core', 'raw', 'sync']);
  });

  it('holds every array of the synthetic portfolio', async () => {
    expect(await count('core.hub')).toBe(data.hubs.length);
    expect(await count('core.pod')).toBe(data.pods.length);
    expect(await count('core.person')).toBe(data.people.length);
    expect(await count('core.agent_identity')).toBe(data.agentIdentities.length);
    expect(await count('core.sprint')).toBe(data.sprints.length);
    expect(await count('core.portfolio')).toBe(data.portfolios.length);
    expect(await count('core.investment_request')).toBe(data.investmentRequests.length);
    expect(await count('core.pm_node')).toBe(data.pmNodes.length);
    expect(await count('core.deliverable')).toBe(data.deliverables.length);
    expect(await count('core.deliverable_epic')).toBe(data.deliverables.flatMap((d) => d.epicKeys).length);
    expect(await count('core.deliverable_core_seat')).toBe(data.deliverables.flatMap((d) => Object.keys(d.coreTeam)).length);
    expect(await count('core.outcome')).toBe(data.outcomes.length);
    expect(await count('core.acceptance_criterion')).toBe(data.criteria.length);
    expect(await count('core.work_item')).toBe(data.workItems.length);
    expect(await count('core.evidence')).toBe(data.evidence.length);
    expect(await count('core.raid_item')).toBe(data.raid.length);
    expect(await count('core.dependency')).toBe(data.dependencies.length);
    expect(await count('core.milestone')).toBe(data.milestones.length);
    expect(await count('core.pdlc_run')).toBe(data.pdlcRuns.length);
    expect(await count('core.pdlc_stage_state')).toBe(data.pdlcRuns.length * 5);
    expect(await count('core.pdlc_move')).toBe(data.pdlcRuns.flatMap((r) => r.moves).length);
    expect(await count('core.pdlc_review_decision')).toBe(
      data.pdlcRuns.flatMap((r) => Object.values(r.stages).flatMap((st) => st.reviews.flatMap((rv) => rv.decisions))).length,
    );
  });

  it('keeps the dangling Jira references the engine rules look for', async () => {
    // Rule R14: work items whose Deliverable ID points at no deliverable. The synthetic data plants some.
    const planted = data.workItems.filter((w) => w.deliverableId && !data.deliverables.some((d) => d.id === w.deliverableId)).length;
    const r = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM core.work_item w
       WHERE w.deliverable_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM core.deliverable d WHERE d.id = w.deliverable_id)`,
    );
    expect(r.rows[0]?.n).toBe(planted);
  });

  it('reads dates and timestamps back as strings', async () => {
    const [d] = await db.select().from(schema.deliverable).where(sql`${schema.deliverable.id} = ${data.deliverables[0]!.id}`);
    expect(d?.plannedStart).toBe(data.deliverables[0]!.plannedStart);
    const [w] = await db.select().from(schema.workItem).limit(1);
    expect(typeof w?.created).toBe('string');
  });

  describe('rules the database enforces', () => {
    it('refuses a Jira write other than a comment without an approval', async () => {
      await refuses(
        `INSERT INTO app.jira_write (target_key, op, payload, idempotency_key) VALUES ('CCR-1', 'field-edit', '{}', 'k1')`,
        /jira_write_approval_ck/,
      );
    });

    it('accepts an agent-run comment without an approval', async () => {
      await client.exec(`INSERT INTO app.jira_write (target_key, op, payload, idempotency_key) VALUES ('CCR-1', 'comment', '{}', 'k2')`);
      expect(await count('app.jira_write')).toBe(1);
    });

    it('refuses an accepted criterion with no named acceptor', async () => {
      const c = data.criteria[0]!;
      await refuses(
        `INSERT INTO core.acceptance_criterion (id, outcome_id, text, state, source) VALUES ('x-crit', '${c.outcomeId}', 't', 'accepted', 'synthetic')`,
        /criterion_accepted_ck/,
      );
    });

    it('refuses a second request claiming the same Jira target', async () => {
      const ir = data.investmentRequests[0]!.id;
      await client.exec(
        `INSERT INTO core.investment_request_link (investment_request_id, target_type, target_ref, source) VALUES ('${ir}', 'deliverable', 'TD-9001', 'portfolio-csv')`,
      );
      await refuses(
        `INSERT INTO core.investment_request_link (investment_request_id, target_type, target_ref, source) VALUES ('${ir}', 'deliverable', 'TD-9001', 'portfolio-csv')`,
        /investment_request_link_target_uq/,
      );
    });

    it('refuses a red or amber reported status without commentary', async () => {
      await refuses(
        `INSERT INTO core.reported_status (target_type, target_ref, period_end, rag, reported_by_email, reported_at, source)
         VALUES ('deliverable', 'TD-1001', '2027-03-31', 'amber', 'a@example.com', now(), 'portfolio-csv')`,
        /reported_status_commentary_ck/,
      );
    });

    it('refuses a value outside an enum', async () => {
      await refuses(`UPDATE core.deliverable SET reported_rag = 'purple' WHERE id = '${data.deliverables[0]!.id}'`, /invalid input value for enum/);
    });

    it('refuses a Deliverable ID that is not TD-number', async () => {
      await refuses(`UPDATE core.deliverable SET ref = 'XYZ' WHERE id = '${data.deliverables[0]!.id}'`, /deliverable_ref_ck/);
    });
  });

  describe('roles', () => {
    beforeAll(async () => {
      await client.exec(readFileSync(path.join(here, 'sql', 'roles.sql'), 'utf8'));
    });

    const can = async (role: string, table: string, privilege: string): Promise<boolean> => {
      const r = await client.query<{ ok: boolean }>(`SELECT has_table_privilege($1, $2, $3) AS ok`, [role, table, privilege]);
      return r.rows[0]?.ok ?? false;
    };

    it('lets the sync worker write core but not approvals', async () => {
      expect(await can('di_sync', 'core.work_item', 'INSERT')).toBe(true);
      expect(await can('di_sync', 'app.approval', 'INSERT')).toBe(false);
    });

    it('lets the app write approvals but not core', async () => {
      expect(await can('di_app', 'app.approval', 'INSERT')).toBe(true);
      expect(await can('di_app', 'core.work_item', 'INSERT')).toBe(false);
      expect(await can('di_app', 'core.work_item', 'SELECT')).toBe(true);
    });

    it('keeps the audit trail append-only for the app', async () => {
      expect(await can('di_app', 'app.audit_event', 'INSERT')).toBe(true);
      expect(await can('di_app', 'app.audit_event', 'UPDATE')).toBe(false);
      expect(await can('di_app', 'app.audit_event', 'DELETE')).toBe(false);
    });

    it('hides the OAuth credential from read-only users', async () => {
      expect(await can('di_readonly', 'core.deliverable', 'SELECT')).toBe(true);
      expect(await can('di_readonly', 'app.oauth_credential', 'SELECT')).toBe(false);
    });
  });
});
