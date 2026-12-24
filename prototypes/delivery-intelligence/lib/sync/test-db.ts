/**
 * A scratch database for the sync tests: a new database on the server `DATABASE_URL` names, migrated, and dropped
 * when the test file ends. Tests only; the app never imports this.
 */
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { createDb, type DbHandle } from '@/lib/db/client';

export interface Scratch {
  handle: DbHandle;
  name: string;
  /** The address of the scratch database. */
  url: string;
  /** A connection to the server's maintenance database, for terminating sessions and the like. Advisory locks are per database, so it cannot see the scratch database's locks. */
  admin: pg.Client;
  /** A connection to the scratch database itself: the one a test uses to look at its locks. */
  probe: pg.Client;
  close(): Promise<void>;
}

export async function openScratch(prefix = 'di_sync_', migrations = '../db/migrations'): Promise<Scratch> {
  const base = process.env.DATABASE_URL!;
  const name = prefix + randomUUID().replaceAll('-', '');
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query('create database ' + name);
  const address = new URL(base);
  address.pathname = '/' + name;
  const probe = new pg.Client({ connectionString: address.toString() });
  await probe.connect();
  const handle = createDb(address.toString());
  await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL(migrations, import.meta.url)) });
  return {
    handle,
    name,
    url: address.toString(),
    admin,
    probe,
    async close() {
      await probe.end().catch(() => {});
      await handle.close();
      try {
        await admin.query('drop database if exists ' + name + ' with (force)');
      } finally {
        await admin.end();
      }
    },
  };
}

/** Empties every table a sync run writes, and the run records. */
export async function emptySyncTables(handle: DbHandle) {
  await handle.db.execute(
    sql`truncate core.hub,core.portfolio,core.deliverable,core.pm_node,core.work_item,core.reported_status,core.sprint,raw.portfolio_import,raw.jira_issue,raw.jira_user,raw.jira_sprint,raw.jira_changelog,raw.jira_issue_link,sync.sync_cursor,sync.sync_run,sync.budget_use,sync.backfill_position cascade`,
  );
}
