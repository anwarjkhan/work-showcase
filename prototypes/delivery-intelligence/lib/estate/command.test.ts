import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { ESTATE_SCOPES } from './client';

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

const run = (args: string[], env: Record<string, string> = good, record = false) => {
  const blank = Object.fromEntries(['CLOUD_ID', 'SCOPES', 'AUTH', 'EMAIL', 'API_TOKEN', 'CLIENT_ID', 'CLIENT_SECRET'].map((n) => [`JIRA_DISCOVERY_${n}`, '']));
  const r = spawnSync(process.execPath, [...(record ? ['--import', pathToFileURL(recorder).href] : []), 'scripts/estate-scan.mjs', ...args], {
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
    expect(readFileSync(join(cwd, 'README.md'), 'utf8')).toContain('npm run estate:scan -- --full');
  });

  it('prints help with every option and the settings it reads, needing none of them', () => {
    for (const flag of ['--help', '-h']) {
      const { code, text } = run([flag], {});
      expect(code, flag).toBe(0);
      for (const part of ['--full', '--delta', '--project KEY', '--dry-run', '--json <file>', 'JIRA_DISCOVERY_SCOPES', 'DATABASE_URL', 'Exit codes', 'carry on']) expect(text, part).toContain(part);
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
    ]);
    // A long bare word is a key, not a file name.
    cases.push(['--full', '--json', 'A'.repeat(40)]);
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
});
