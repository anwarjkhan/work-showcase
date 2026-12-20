/**
 * The repository scanner (task 01.1). Every planted value is joined from parts, so the
 * scanner does not find this file.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scanRepository, scanText, termRules } from '../scripts/repo-scan.mjs';

const x = (n: number) => 'aB3'.repeat(Math.ceil(n / 3)).slice(0, n);
const planted: [string, string][] = [
  ['private-key', ['-----BEGIN RSA', 'PRIVATE KEY-----'].join(' ')],
  ['aws-key', 'AKIA' + 'ABCD1234'.repeat(2)],
  ['github-token', 'ghp' + '_' + x(36)],
  ['atlassian-token', 'ATATT' + '3x' + x(40)],
  ['slack-token', 'xoxb' + '-' + x(20)],
  ['google-key', 'AIza' + x(35)],
  ['model-key', 'sk' + '-' + x(30)],
  ['npm-token', 'npm' + '_' + x(36)],
  ['jwt', ['eyJ' + x(12), 'eyJ' + x(12), x(12)].join('.')],
  ['auth-header', 'Basic' + ' ' + x(32)],
  ['url-password', 'postgres://' + 'admin:hunter2' + '@db/x'],
  ['assigned-secret', 'client' + 'Secret: "' + x(16) + '"'],
  ['env-secret', 'JIRA_API_' + 'TOKEN=' + x(16)],
  ['email', 'someone' + '@' + 'bank.co.uk'],
  ['jira-site', 'acme' + '.atlassian.net'],
  ['jira-account', '712020' + ':1b2c3d4e-1111-2222-3333-444455556666'],
  ['home-folder', 'C:' + '\\Users\\' + 'jsmith'],
  ['private-address', ['10', '1', '2', '3'].join('.')],
  ['phone', '+44' + ' 20 7946 0958'],
];

describe('scanText', () => {
  it.each(planted)('finds a %s and never repeats it', (rule, value) => {
    const hits = scanText(`one\ntwo ${rule === 'env-secret' ? '\n' : ''}${value}\n`);
    expect(hits.map((h) => h.rule)).toContain(rule);
    expect(JSON.stringify(hits)).not.toContain(value);
  });

  it('gives the line number', () => {
    expect(scanText('a\nb\n' + planted[1]![1])[0]!.line).toBe(3);
  });

  it('leaves examples and empty settings alone', () => {
    for (const text of ['ada@example.com', 'git@github.com:a/b.git', 'JIRA_API_TOKEN=\nNEXT=1', 'your-site.atlassian.net', 'logo@2x.png', 'postgres://u:${PASSWORD}@h/d'])
      expect(scanText(text), text).toEqual([]);
  });

  it('finds listed names whole, in any case, and not inside other words', () => {
    const rules = termRules('# people\nAnn Lee\n');
    expect(scanText('ANN  LEE and Joann Leeson', rules)).toHaveLength(1);
  });
});

describe('scanRepository', () => {
  let dir = '';
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'scan-'));
    git('init', '-q', '-b', 'main');
    writeFileSync(path.join(dir, 'a.txt'), planted[1]![1]);
    git('add', '.');
    git('commit', '-qm', 'first');
    writeFileSync(path.join(dir, 'a.txt'), 'clean');
    writeFileSync(path.join(dir, 'b.png'), Buffer.from([0x89, 0x50, 0, 1]));
    git('add', '.');
    git('commit', '-qm', 'mention ' + planted[14]![1]);
    git('checkout', '-qb', 'side');
    writeFileSync(path.join(dir, 'c.txt'), planted[2]![1]);
    git('add', '.');
    git('commit', '-qm', 'side');
    git('checkout', '-q', 'main');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('finds a removed secret, another branch, and a commit message, and lists pictures', () => {
    const r = scanRepository(dir);
    expect(r.findings.map((f) => [f.rule, f.where.slice(0, 5), f.current])).toEqual([
      ['aws-key', 'a.txt', false],
      ['github-token', 'c.txt', false],
      ['jira-site', 'commi', false],
    ]);
    expect(r.unread).toEqual(['b.png']);
    expect(r.counts.commits).toBe(3);
  });

  it('marks an accepted match and reports an entry that matches nothing', () => {
    const [first] = scanRepository(dir).findings;
    const gone = { rule: 'email', print: 'nothing', reason: 'old' };
    const r = scanRepository(dir, { allow: [{ rule: first!.rule, print: first!.print, reason: 'invented' }, gone] });
    expect(r.findings[0]!.accepted).toBe('invented');
    expect(r.findings[1]!.accepted).toBeNull();
    expect(r.unusedAllow).toEqual([gone]);
  });
});
