/**
 * The repository scanner (task 01.1). Every planted value is joined from parts, so the
 * scanner does not find this file.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { globMatch, scanRepository, scanText, termRules } from '../scripts/repo-scan.mjs';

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

  it('finds a home folder after a lower-case drive letter, with either slash', () => {
    for (const p of ['c:' + '\\Users\\' + 'jsmith', 'c:' + '/Users/' + 'jsmith', 'D:' + '\\Users\\' + 'jsmith'])
      expect(scanText(p).map((h) => h.rule), p).toContain('home-folder');
    expect(scanText('see /Users/...')).toEqual([]);
  });

  it('keeps the case of a secret, and ignores the case of an address', () => {
    const secret = 'client' + 'Secret: "' + 'AbCdEfGh1234' + '"';
    expect(scanText(secret)[0]!.print).not.toBe(scanText(secret.toLowerCase())[0]!.print);
    const mail = 'someone' + '@' + 'bank.co.uk';
    expect(scanText(mail)[0]!.print).toBe(scanText(mail.toUpperCase())[0]!.print);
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
    const gone = { rule: 'email', print: 'nothing', paths: ['**'], reason: 'old' };
    const r = scanRepository(dir, { allow: [{ rule: first!.rule, print: first!.print, paths: ['**'], reason: 'invented' }, gone] });
    expect(r.findings[0]!.accepted).toBe('invented');
    expect(r.findings[1]!.accepted).toBeNull();
    expect(r.unusedAllow).toEqual([gone]);
  });
});

describe('globMatch', () => {
  it('matches a whole path, case counts, and an empty list matches nothing', () => {
    expect(globMatch(['a/**/*.test.ts'], 'a/b/c/x.test.ts')).toBe(true);
    expect(globMatch(['a/*.ts'], 'a/b/x.ts')).toBe(false);
    expect(globMatch(['a/x.ts'], 'a/X.ts')).toBe(false);
    expect(globMatch(['.env.example'], 'sub/.env.example')).toBe(false);
    expect(globMatch([], 'a')).toBe(false);
    expect(globMatch(undefined, 'a')).toBe(false);
  });
});

const zip = async (files: Record<string, string | Buffer>) => {
  const z = new JSZip();
  for (const [name, body] of Object.entries(files)) z.file(name, body);
  return z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};

describe('scanRepository: allow list, office files and authors', () => {
  let dir = '';
  const git = (env: Record<string, string>, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ...env } });
  const secret = 'client' + 'Secret: "' + 'AbCdEfGh1234' + '"';
  const key = 'AKIA' + 'ABCD1234'.repeat(2);
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'scan2-'));
    git({}, 'init', '-q', '-b', 'main');
    mkdirSync(path.join(dir, 'tests'));
    writeFileSync(path.join(dir, 'tests', 'a.test.ts'), secret);
    writeFileSync(path.join(dir, 'other.ts'), secret);
    writeFileSync(path.join(dir, 'upper.ts'), secret.replace('AbCdEfGh1234', 'ABCDEFGH1234'));
    // A key cut in two by Word's runs.
    writeFileSync(path.join(dir, 'letter.docx'), await zip({ 'word/document.xml': `<w:p><w:r><w:t>${key.slice(0, 8)}</w:t></w:r><w:r><w:t>${key.slice(8)}</w:t></w:r></w:p>` }));
    writeFileSync(path.join(dir, 'book.xlsx'), await zip({ 'xl/sharedStrings.xml': `<si><t>${planted[2]![1]}</t></si>` }));
    // A workbook embedded in a deck, next to a picture.
    const inner = await zip({ 'xl/sharedStrings.xml': `<si><t>${planted[4]![1]}</t></si>` });
    writeFileSync(path.join(dir, 'deck.pptx'), await zip({ 'ppt/slides/slide1.xml': '<a:t>hello</a:t>', 'ppt/embeddings/data.xlsx': inner, 'ppt/media/image1.png': Buffer.from([0x89, 0x50, 0, 1]) }));
    writeFileSync(path.join(dir, 'broken.xlsx'), 'version https://git-lfs.github.com/spec/v1\n');
    git({}, 'add', '.');
    git({ GIT_AUTHOR_EMAIL: planted[13]![1] }, 'commit', '-qm', 'files');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const entry = (print: string, paths: string[]) => ({ rule: 'assigned-secret', print, paths, reason: 'invented' });
  const printOf = (where: string) => scanRepository(dir).findings.find((f) => f.rule === 'assigned-secret' && f.where === where)!.print;

  it('accepts a value only in the files an entry names, and with the same case', () => {
    const print = printOf('tests/a.test.ts');
    expect(printOf('other.ts')).toBe(print);
    expect(printOf('upper.ts')).not.toBe(print);
    const r = scanRepository(dir, { allow: [entry(print, ['tests/**/*.test.ts'])] });
    const state = (where: string) => r.findings.find((f) => f.rule === 'assigned-secret' && f.where === where)!.accepted;
    expect(state('tests/a.test.ts')).toBe('invented');
    expect(state('other.ts')).toBeNull();
    expect(state('upper.ts')).toBeNull();
    expect(r.unusedAllow).toEqual([]);
  });

  it('does not accept a value for an entry with no paths, and reports the entry as unused', () => {
    const print = printOf('other.ts');
    const r = scanRepository(dir, { allow: [{ rule: 'assigned-secret', print, reason: 'old' }] });
    expect(r.findings.filter((f) => f.accepted)).toEqual([]);
    expect(r.unusedAllow).toHaveLength(1);
  });

  it('joins text that Word split across runs', () => {
    expect(scanRepository(dir).findings.some((f) => f.rule === 'aws-key' && f.where === 'letter.docx')).toBe(true);
  });

  it('reads an xlsx, and a workbook embedded in a deck, and lists what it skipped', () => {
    const r = scanRepository(dir);
    expect(r.findings.some((f) => f.rule === 'github-token' && f.where === 'book.xlsx')).toBe(true);
    expect(r.findings.some((f) => f.rule === 'slack-token' && f.where === 'deck.pptx')).toBe(true);
    expect(r.unread).toContain('deck.pptx!ppt/media/image1.png');
  });

  it('lists a damaged office file as unread and goes on', () => {
    const r = scanRepository(dir);
    expect(r.unread).toContain('broken.xlsx (damaged or not a zip file)');
    expect(r.findings.length).toBeGreaterThan(5);
  });

  it('reads the author of a commit', () => {
    expect(scanRepository(dir).findings.some((f) => f.rule === 'email' && f.where === 'commit authors')).toBe(true);
  });
});
