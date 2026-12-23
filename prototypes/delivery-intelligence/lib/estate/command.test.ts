import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ESTATE_SCAN } from '@/lib/config/estate-scan';
import { createDb } from '@/lib/db/client';
import { estateScanRun } from '@/lib/db/schema';
import { TEMPLATE_VERSION } from '@/lib/jira/template';
import { ESTATE_SCOPES } from './client';
import { FINGERPRINT_VERSION } from './match';

const CLOUD_ID = '00000000-0000-4000-8000-000000000001';
const good = {
  JIRA_DISCOVERY_CLOUD_ID: CLOUD_ID,
  JIRA_DISCOVERY_SCOPES: ESTATE_SCOPES.join(', '),
  JIRA_DISCOVERY_EMAIL: 'reader@example.invalid',
  JIRA_DISCOVERY_API_TOKEN: 'invented-token',
};
const cwd = fileURLToPath(new URL('../../', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'estate-command-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Records every outbound fetch and every socket opened, then refuses it.
const recorder = join(dir, 'record.mjs');
const log = join(dir, 'calls.log');
writeFileSync(
  recorder,
  `import { appendFileSync } from 'node:fs';
import net from 'node:net';
const note = (what) => appendFileSync(process.env.CALL_LOG, what + '\\n');
globalThis.fetch = () => { note('fetch'); return Promise.reject(new Error('refused')); };
net.Socket.prototype.connect = function () { note('socket'); throw new Error('refused'); };
`,
);

const unavailable = join(dir, 'unavailable.mjs');
writeFileSync(unavailable, `globalThis.fetch = async () => new Response('{}', { status: 503, headers: { 'retry-after': '0' } });\n`);

const run = (args: string[], env: Record<string, string> = good, record: boolean | 'unavailable' = false) => {
  const blank = Object.fromEntries(['CLOUD_ID', 'SCOPES', 'AUTH', 'EMAIL', 'API_TOKEN', 'CLIENT_ID', 'CLIENT_SECRET'].map((n) => [`JIRA_DISCOVERY_${n}`, '']));
  const r = spawnSync(process.execPath, [...(record ? ['--import', pathToFileURL(record === 'unavailable' ? unavailable : recorder).href] : []), 'scripts/estate-scan.mjs', ...args], {
    cwd,
    env: { ...process.env, ...blank, DATABASE_URL: '', CALL_LOG: log, ...env } as unknown as NodeJS.ProcessEnv,
    encoding: 'utf8',
  });
  return { code: r.status, text: r.stdout + r.stderr };
};

describe('npm run estate:scan, the command', () => {
  it('is in package.json and the README', () => {
    const scripts = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).scripts;
    expect(scripts['estate:scan']).toBe('node scripts/estate-scan.mjs');
    const readme = readFileSync(join(cwd, 'README.md'), 'utf8');
    for (const part of ['npm run estate:scan -- --full', 'npm prints the command line', 'must be revoked', 'SYNC_DB_CONNECTION', 'ending in `.json`']) expect(readme, part).toContain(part);
    expect(readme).not.toContain('never printed');
  });

  it('prints help with every option and the settings it reads, needing none of them', () => {
    for (const flag of ['--help', '-h']) {
      const { code, text } = run([flag], {});
      expect(code, flag).toBe(0);
      for (const part of ['--full', '--delta', '--project KEY', '--dry-run', '--json <file>', 'JIRA_DISCOVERY_SCOPES', 'DATABASE_URL', 'Exit codes', 'carry on', 'SYNC_DB_CONNECTION', `within ${ESTATE_SCAN.carryOnDays} days`, ESTATE_SCAN.requestBudget.toLocaleString('en-US'), 'An argument that is not listed above, including a token, is refused', 'npm prints the command line', 'must be revoked', 'must end in .json']) expect(text, part).toContain(part);
    }
    expect(run(['--help', '--full']).code).toBe(0);
  }, 30_000);

  it('refuses a token given as an argument, and never prints it', () => {
    const tokens = ['hunter2', 'ATATT3xFfGF0abcdefghij'];
    const cases = tokens.flatMap((t) => [
      ['--full', `--token=${t}`],
      ['--full', '--api-token', t],
      ['--full', '--password', t],
      ['--full', t],
      ['--full', `--full=${t}`],
      ['--project', t],
      ...(t.startsWith('ATATT') ? [['--full', '--json', t]] : []),
      [`--project=${t}`],
      ['--full', `--json=${t}`],
    ]);
    // A long bare word is a key, not a file name.
    cases.push(['--full', '--json', 'A'.repeat(40)], ['--full', '--json', 'A'.repeat(31)], ['--full', '--json', 'A'.repeat(32)], ['--full', '--json', 'eyJhbGciOiJIUzI1NiJ9abcdefghij']);
    for (const args of cases) {
      const { code, text } = run(args);
      expect([args.join(' '), code]).toEqual([args.join(' '), 1]);
      for (const t of [...tokens, 'AAAAAAAA']) expect(text, args.join(' ')).not.toContain(t);
      expect(text).toContain('npm run estate:scan');
    }
  }, 120_000);

  it('a dry run calls neither Jira nor the database, even with both set', () => {
    rmSync(log, { force: true });
    const { code, text } = run(['--full', '--dry-run'], { ...good, DATABASE_URL: 'postgres://leakuser:leakpassword@127.0.0.1:9/leakdatabase' }, true);
    expect(code).toBe(0);
    expect(text).toContain('Jira is not called and nothing is saved');
    expect(text).not.toMatch(/leakuser|leakpassword|database could not/);
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toBe('');
    // The recorder does catch a real attempt: a scan reaches for the database.
    const scan = run(['--full'], { ...good, DATABASE_URL: 'postgres://leakuser:leakpassword@127.0.0.1:9/leakdatabase' }, true);
    expect(scan.code).toBe(1);
    expect(existsSync(log) ? readFileSync(log, 'utf8') : '').toContain('socket');
  }, 60_000);

  it('a dry run of each kind passes, and a dry run with a bad project key is refused', () => {
    for (const args of [['--delta', '--dry-run'], ['--project', 'DEMO', '--dry-run']]) expect(run(args).code, args.join(' ')).toBe(0);
    expect(run(['--project', 'demo', '--dry-run']).code).toBe(1);
  }, 60_000);

  it('exits 1 with the reason when the settings are wrong, in a dry run too', () => {
    const { code, text } = run(['--full', '--dry-run'], { ...good, JIRA_DISCOVERY_SCOPES: 'write:jira-work' });
    expect([code, text]).toEqual([1, expect.stringContaining('JIRA_DISCOVERY_SCOPES is not valid')]);
  }, 30_000);

  it('--json must end in .json: real paths pass, token shapes do not (S2)', () => {
    const accepted = ['reports/estate-scan-2026-12-23-full.json', '/var/tmp/estatescanjsonoutputfile.json', 'estate_scan_result_for_the_board.json', 'scan.JSON'];
    const refused = ['reports/estate-scan-2026-12-23-full', '/var/tmp/estatescanjsonoutputfile', 'estate_scan_result_for_the_board', 'abcdefghij0123456789wxyz', './ATATT3xFfGF0abcdefghijklmnop', './ATATT3xFfGF0abcdefghijklmnop.json', 'ATCTT3xabc.json', 'eyJhbGciOiJIUzI1NiJ9.json', 'Basic dXNlcjpwYXNz', 'user@host:secret', 'postgres://u:p@h/db', 'token'];
    for (const value of accepted) {
      const { text } = run(['--full', '--json', value]);
      expect(text, value).toContain('DATABASE_URL is required'); // past the check, stopped by the missing database
      expect(text, value).not.toContain('--json takes');
    }
    for (const value of refused) {
      const { code, text } = run(['--full', '--json', value]);
      expect([value, code, text.includes('--json takes a file name ending in .json')]).toEqual([value, 1, true]);
      expect(text, value).not.toContain(value);
    }
  }, 120_000);

  it('SYNC_DB_CONNECTION: a transaction pooler is refused, in a dry run too', () => {
    for (const value of ['transaction-pooler', 'foo']) {
      for (const args of [['--full', '--dry-run'], ['--full']]) {
        const { code, text } = run(args, { ...good, SYNC_DB_CONNECTION: value, DATABASE_URL: 'postgres://leakuser:leakpassword@127.0.0.1:9/leakdatabase' });
        expect([value, args.join(' '), code, text.includes('SYNC_DB_CONNECTION is not valid')]).toEqual([value, args.join(' '), 1, true]);
        expect(text).not.toContain(value);
      }
    }
    for (const value of ['direct', 'session-pooler']) expect(run(['--full', '--dry-run'], { ...good, SYNC_DB_CONNECTION: value }).code, value).toBe(0);
  }, 120_000);

  // A Jira that answers 503 to everything stops the scan as partial (packet 08, section 8).
  describe.skipIf(!process.env.DATABASE_URL)('a partial run, against the test database (S3)', () => {
    // Its own scratch database, migrated here, so the result does not depend on which other test file ran first.
    const scratch = `di_estate_command_${process.pid}`;
    let admin: pg.Client | undefined;
    let scratchUrl = '';
    beforeAll(async () => {
      admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await admin.connect();
      await admin.query(`drop database if exists ${scratch} with (force)`);
      await admin.query(`create database ${scratch}`);
      const u = new URL(process.env.DATABASE_URL!);
      u.pathname = `/${scratch}`;
      scratchUrl = u.toString();
      const h = createDb(scratchUrl);
      try {
        await migrate(h.db, { migrationsFolder: fileURLToPath(new URL('../db/migrations', import.meta.url)) });
      } finally {
        await h.close();
      }
    }, 60_000);
    afterAll(async () => {
      await admin?.query(`drop database if exists ${scratch} with (force)`);
      await admin?.end();
    });
    const site = () => ({ ...good, JIRA_DISCOVERY_CLOUD_ID: crypto.randomUUID(), DATABASE_URL: scratchUrl });

    it('--full ends partial: exit 1, the carry-on sentence, and the JSON file', () => {
      const file = join(dir, 'partial.json');
      const { code, text } = run(['--full', '--json', file], site(), 'unavailable');
      expect(code).toBe(1);
      expect(text).toContain(`Run the same command within ${ESTATE_SCAN.carryOnDays} days to carry on.`);
      expect(text).not.toContain('A delta cannot notice');
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ status: 'partial' });
      if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    }, 120_000);

    it('--delta prints the line that a delta cannot notice an edit inside a known scheme', async () => {
      // A delta starts from a complete scan of the same site, made with this template and these matching rules.
      const env = site();
      const handle = createDb(env.DATABASE_URL);
      try {
        await handle.db.insert(estateScanRun).values({
          site: env.JIRA_DISCOVERY_CLOUD_ID,
          kind: 'full',
          status: 'complete',
          finishedAt: new Date().toISOString(),
          templateVersion: TEMPLATE_VERSION,
          fingerprintVersion: FINGERPRINT_VERSION,
          requestBudget: 1,
        });
      } finally {
        await handle.close();
      }
      const { code, text } = run(['--delta'], env, 'unavailable');
      expect(code).toBe(1);
      expect(text).toContain('A delta cannot notice an edit inside a scheme it already knows. A full scan does.');
    }, 120_000);
  });
});
