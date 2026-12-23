import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ESTATE_SCOPES } from './client';
import { readEstateEnv } from './env';

const CLOUD_ID = '00000000-0000-4000-8000-000000000001';
const good = {
  JIRA_DISCOVERY_CLOUD_ID: CLOUD_ID,
  JIRA_DISCOVERY_SCOPES: ESTATE_SCOPES.join(', '),
  JIRA_DISCOVERY_EMAIL: 'reader@example.invalid',
  JIRA_DISCOVERY_API_TOKEN: 'invented-token',
};
const sync = { JIRA_CLOUD_ID: CLOUD_ID, JIRA_PROJECT_KEYS: 'DEMO', JIRA_EMAIL: 'sync@example.invalid', JIRA_API_TOKEN: 'invented-sync-token', JIRA_AUTH: 'api-token' };
const message = (env: Record<string, string>) => {
  try {
    readEstateEnv(env);
    return '';
  } catch (e) {
    return (e as Error).message;
  }
};

describe('the settings of the estate scan (E42)', () => {
  it('reads its own sign-in', async () => {
    const env = readEstateEnv({ ...sync, ...good });
    expect(env).toMatchObject({ cloudId: CLOUD_ID, missingScopes: [] });
    expect(await env.auth.authorization()).toBe(`Basic ${btoa('reader@example.invalid:invented-token')}`);
    const { JIRA_DISCOVERY_EMAIL: _e, JIRA_DISCOVERY_API_TOKEN: _t, ...rest } = good;
    expect(readEstateEnv({ ...rest, JIRA_DISCOVERY_CLIENT_ID: 'id', JIRA_DISCOVERY_CLIENT_SECRET: 'secret' }).auth.kind).toBe('client-credentials');
  });

  it('never falls back to the sync\'s', () => {
    const text = message(sync);
    for (const name of ['JIRA_DISCOVERY_CLOUD_ID', 'JIRA_DISCOVERY_SCOPES', 'JIRA_DISCOVERY_EMAIL', 'JIRA_DISCOVERY_CLIENT_SECRET']) expect(text).toContain(name);
    for (const name of Object.keys(good)) expect(message({ ...sync, ...good, [name]: '' }), name).not.toBe('');
  });

  it('refuses a missing scope list, and any scope that does more than read', () => {
    for (const scopes of ['', ' , ']) expect(message({ ...good, JIRA_DISCOVERY_SCOPES: scopes })).toContain('JIRA_DISCOVERY_SCOPES');
    for (const scope of ['manage:jira-configuration', 'write:jira-work', 'delete:issue:jira', 'READ:project:jira', 'offline_access', 'read:', 'xread:project:jira']) {
      const text = message({ ...good, JIRA_DISCOVERY_SCOPES: `read:project:jira ${scope}` });
      expect(text, scope).toContain('JIRA_DISCOVERY_SCOPES is not valid');
      if (scope !== 'read:') expect(text).not.toContain(scope); // a value is never quoted
    }
  });

  it('says which scopes the list leaves out', () => {
    expect(readEstateEnv({ ...good, JIRA_DISCOVERY_SCOPES: ESTATE_SCOPES.slice(1).join(' ') }).missingScopes).toEqual([ESTATE_SCOPES[0]]);
  });
});

describe('npm run estate:scan', () => {
  const run = (args: string[], env: Record<string, string> = good) => {
    // Set but empty, so a .env file on this machine cannot fill them in.
    const blank = Object.fromEntries(['CLOUD_ID', 'SCOPES', 'AUTH', 'EMAIL', 'API_TOKEN', 'CLIENT_ID', 'CLIENT_SECRET'].map((n) => [`JIRA_DISCOVERY_${n}`, '']));
    const r = spawnSync(process.execPath, ['scripts/estate-scan.mjs', ...args], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      env: { ...process.env, ...blank, DATABASE_URL: '', ...env } as unknown as NodeJS.ProcessEnv,
      encoding: 'utf8',
    });
    return { code: r.status, text: r.stdout + r.stderr };
  };

  it('shows what it would send without calling Jira or needing a database', () => {
    const { code, text } = run(['--full', '--dry-run']);
    expect(text).toContain('Jira is not called');
    expect(text).toContain('POST /rest/api/3/search/approximate-count');
    expect(text).not.toMatch(/invented-token|reader@/);
    expect(code).toBe(0);
  }, 30_000);

  it('refuses to start without its settings or its database', () => {
    const scopes = run(['--full'], { ...good, JIRA_DISCOVERY_SCOPES: 'manage:jira-configuration' });
    expect([scopes.code, scopes.text]).toEqual([1, expect.stringContaining('JIRA_DISCOVERY_SCOPES is not valid')]);
    const db = run(['--delta']);
    expect([db.code, db.text]).toEqual([1, expect.stringContaining('DATABASE_URL is required')]);
  }, 30_000);

  it('says that a dry run saves no JSON report, rather than ignoring --json', () => {
    const { code, text } = run(['--full', '--dry-run', '--json', 'report.json']);
    expect([code, text]).toEqual([1, expect.stringContaining('--json is not used with --dry-run')]);
  }, 30_000);

  // Invented names: none of them may come back in what the command prints (review M4).
  const secrets = ['leakuser', 'leakpassword', 'leakdatabase'];
  const quiet = (text: string, parts: string[]) => {
    for (const part of [...secrets, ...parts].filter((p) => p !== '')) expect(text).not.toContain(part);
  };

  it('names no part of a database address it cannot reach', () => {
    const { code, text } = run(['--full'], { ...good, DATABASE_URL: 'postgres://leakuser:leakpassword@127.0.0.1:9/leakdatabase' });
    expect([code, text]).toEqual([1, expect.stringContaining('The database could not be reached')]);
    quiet(text, ['127.0.0.1', ':9']);
  }, 30_000);

  it.skipIf(!process.env.DATABASE_URL)('names no part of a database address that refuses the sign-in', () => {
    const real = new URL(process.env.DATABASE_URL!);
    const url = `postgres://leakuser:leakpassword@${real.host}/leakdatabase`;
    const { code, text } = run(['--full'], { ...good, DATABASE_URL: url });
    expect(code).toBe(1);
    expect(text).toMatch(/^The (database|estate scan)/m);
    quiet(text, [real.hostname, real.port]);
  }, 30_000);

  it('takes one kind of scan, and repeats no argument it does not know', () => {
    for (const args of [[], ['--full', '--delta'], ['--full', '--project', 'DEMO']]) expect(run(args), args.join(' ')).toMatchObject({ code: 1, text: expect.stringContaining('npm run estate:scan') });
    for (const args of [['--full', '--token=hunter2'], ['--full', 'hunter2'], ['--project', 'hunter2']]) {
      const { code, text } = run(args);
      expect(code).toBe(1);
      expect(text).not.toContain('hunter2');
    }
  }, 60_000);
});
