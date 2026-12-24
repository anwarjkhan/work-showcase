/**
 * The acceptance check's fixture book, for its database tests only: the sync's fixture book with two Work Products,
 * loaded with the real sync and the real importer into a scratch Postgres, with a fake Jira. Tests only; nothing in
 * the app or the script imports this (test A21 walks only the files the script can reach).
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { JIRA_CONFIG } from '@/lib/config/jira';
import type { Database } from '@/lib/db/client';
import { CsvFolderFeed } from '@/lib/sync/portfolio/csv-folder-feed';
import { importExtract } from '@/lib/sync/portfolio/import';
import { ACCT, edit, productIssue } from '@/lib/sync/jira/normalise/test-input';
import { runJiraSync } from '@/lib/sync/jira/run';
import { sandboxDirectory, sandboxIssues } from '@/lib/sync/jira/sandbox-book';
import { CLOUD_ID, fakeJira } from '@/lib/sync/jira/test-fake';
import type { JiraIssue } from '@/lib/sync/jira/types';
import { emptySyncTables, type Scratch } from '@/lib/sync/test-db';
import { runAcceptance, type AcceptanceOptions } from './check';

export const ENV = { JIRA_POINTS_PER_HOUR: '100000000' };
export const PTS_FIXTURE = fileURLToPath(new URL('../sync/portfolio/fixtures/pts-20261127-0900', import.meta.url));

/** The issues: the sync's book and two Work Products under TD-1001, one complete (Ada's) and one drafted (Ben's). */
export function bookIssues(): JiraIssue[] {
  return [
    ...structuredClone(sandboxIssues),
    productIssue('Test results', 'Complete', 'DEMO-501'),
    edit(productIssue('Problem statement', 'Drafted', 'DEMO-502'), { assignee: ACCT.ben }),
  ];
}

/** Empties every table the sync, the importer and the check touch, for the next load. */
export async function emptyBook(scratch: Scratch) {
  await emptySyncTables(scratch.handle);
  await scratch.handle.db.execute(
    sql`truncate sync.held_slot, sync.withheld_ref, sync.scrub_marker, sync.field_map, sync.status_map, core.investment_request_link, core.investment_request cascade`,
  );
}

/** A folder outside the repository, for extracts and JSON files. */
export function tempFolder(prefix = 'di-accept-'): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

/**
 * A copy of an extract in a new folder named by its extract id, with `edit` applied to its files (name to text) and
 * the manifest made again to match, unless `keepManifest`.
 */
export function copyExtract(from: string, extractId: string, edit: (files: Record<string, string>) => void = () => {}, keepManifest = false): string {
  const root = tempFolder();
  const folder = path.join(root, extractId);
  cpSync(from, folder, { recursive: true });
  const files: Record<string, string> = {};
  for (const name of readdirSync(folder)) if (name !== 'manifest.csv') files[name] = readFileSync(path.join(folder, name), 'utf8');
  edit(files);
  for (const name of readdirSync(folder)) if (name !== 'manifest.csv' && !(name in files)) rmSync(path.join(folder, name));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(folder, name), text);
  if (!keepManifest) {
    const asOf = readFileSync(path.join(from, 'manifest.csv'), 'utf8').split(/\r?\n/)[1]!.split(',')[1]!;
    const lines = ['extract_id,as_of,file,row_count,sha256'];
    for (const [name, text] of Object.entries(files)) {
      const rows = countRows(text);
      lines.push([extractId, asOf, name, rows, createHash('sha256').update(text).digest('hex')].join(','));
    }
    writeFileSync(path.join(folder, 'manifest.csv'), lines.join('\n') + '\n');
  }
  return folder;
}

/** Data rows of a CSV text: records, not lines (a quoted cell may hold a line break). */
function countRows(text: string): number {
  let rows = 0;
  let quoted = false;
  let any = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    if (!quoted && c === '\n') {
      rows += 1;
      any = false;
    } else if (c !== '\r') any = true;
  }
  if (any) rows += 1;
  return rows - 1;
}

export type Fake = ReturnType<typeof fakeJira>;

/** Loads the book: the backfill, then the extract. */
export async function loadBook(scratch: Scratch, issues = bookIssues(), extract = PTS_FIXTURE, now: () => Date = () => new Date(Date.now() - 60_000)) {
  const fake = fakeJira();
  fake.state.issues = issues;
  const result = await runJiraSync({
    pointsPerHour: 100_000_000,
    cloudId: CLOUD_ID,
    config: JIRA_CONFIG,
    projectKeys: ['DEMO'],
    boardIds: [42],
    directory: sandboxDirectory,
    now,
    pool: scratch.handle.pool,
    client: fake.client,
    mode: 'backfill',
  });
  if (result.status !== 'succeeded') throw new Error('The book did not load: ' + JSON.stringify(result.errors));
  const imported = await importExtract(scratch.handle.db, new CsvFolderFeed(extract), { now: () => new Date(Date.now() - 30_000) });
  if (imported.status !== 'succeeded') throw new Error('The extract did not load: ' + JSON.stringify(imported.errors));
  return fake;
}

/** The book's held slot (rule 7, A28): the UX Design Lead review of TD-1001's Design stage. */
export async function holdSlot(db: Database, kind: 'review' | 'work-product' = 'review', stageId = 'design-specifications', slot = 'ux-lead', ceiling = 'pending') {
  await db.execute(sql`insert into sync.held_slot (pdlc_run_id, stage_id, slot_kind, slot, ceiling, held_at) values ('jira-20003', ${stageId}, ${kind}, ${slot}, ${ceiling}, now())`);
}

/** The check over a fake Jira that answers from `fake`'s state, with a client of its own. */
export function check(scratch: Scratch, fake: Fake, over: Partial<AcceptanceOptions> = {}) {
  return runAcceptance({
    client: fake.another(),
    pool: scratch.handle.pool,
    cloudId: CLOUD_ID,
    projectKeys: ['DEMO'],
    extractFolder: PTS_FIXTURE,
    env: ENV,
    seed: 'seed-one',
    ...over,
  });
}
