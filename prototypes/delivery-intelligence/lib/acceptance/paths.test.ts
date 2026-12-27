/**
 * Where `--json` may go (packet 15, section 4, A20): never inside the repository, also through a link and in another
 * letter case on Windows, and never over a file that exists. Every file these tests write is in a temp folder outside
 * the repository.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { gitRoot, isInside, jsonRefusal } from './paths';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const ROOT = gitRoot(APP) ?? APP;
const outside = mkdtempSync(path.join(tmpdir(), 'di-accept-paths-'));
afterAll(() => rmSync(outside, { recursive: true, force: true }));

const INSIDE = /inside the repository/;

describe('the --json file', () => {
  it('A20 refuses a file inside the repository, at its root and below', () => {
    expect(jsonRefusal(path.join(ROOT, 'out.json'), ROOT)).toMatch(INSIDE);
    expect(jsonRefusal(path.join(APP, 'lib', 'out.json'), ROOT)).toMatch(INSIDE);
    expect(existsSync(path.join(APP, 'lib', 'out.json'))).toBe(false);
  });

  it('A20 refuses a file inside the repository reached through a link', () => {
    const link = path.join(outside, 'link-to-repo');
    // A junction needs no rights on Windows; elsewhere a folder link.
    symlinkSync(APP, link, process.platform === 'win32' ? 'junction' : 'dir');
    expect(jsonRefusal(path.join(link, 'out.json'), ROOT)).toMatch(INSIDE);
  });

  it.runIf(process.platform === 'win32')('A20 refuses a file inside the repository written in another letter case on Windows', () => {
    const flipped = APP.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
    expect(jsonRefusal(path.join(flipped, 'out.json'), ROOT)).toMatch(INSIDE);
  });

  it.runIf(process.platform === 'win32')('A20 refuses a file inside the repository named by its 8.3 short name on Windows', (ctx) => {
    // The short name, as cmd gives it; a volume with 8.3 names turned off gives the long name back.
    const short = spawnSync('cmd.exe', ['/d', '/c', 'for %I in ("' + APP.replace(/[\\/]+$/, '') + '") do @echo %~sI'], { encoding: 'utf8', windowsVerbatimArguments: true }).stdout.trim();
    if (!short || short.toLowerCase() === APP.replace(/[\\/]+$/, '').toLowerCase()) {
      ctx.skip('This volume gives no 8.3 short names.');
      return;
    }
    expect(short).toMatch(/~/);
    expect(jsonRefusal(path.join(short, 'out.json'), ROOT)).toMatch(INSIDE);
  });

  it('A20 compares letter case only on Windows, and needs the root plus a separator', () => {
    expect(isInside('C:\\Dev\\Repo\\out', 'c:\\dev\\repo', 'win32')).toBe(true);
    expect(isInside('C:/Dev/Repo/out', 'c:\\dev\\repo\\', 'win32')).toBe(true);
    expect(isInside('C:\\Dev\\Repo-copy\\out', 'c:\\dev\\repo', 'win32')).toBe(false);
    expect(isInside('C:\\out', 'C:\\', 'win32')).toBe(true);
    expect(isInside('/out', '/', 'linux')).toBe(true);
    expect(isInside('/srv/Repo/out', '/srv/repo', 'linux')).toBe(false);
    expect(isInside('/srv/repo/out', '/srv/repo', 'linux')).toBe(true);
    expect(isInside('/srv/repo', '/srv/repo', 'linux')).toBe(true);
    expect(isInside('/srv/repository-copy/out', '/srv/repo', 'linux')).toBe(false);
  });

  it('A20 refuses a file that already exists, and a folder that does not', () => {
    const file = path.join(outside, 'there.json');
    writeFileSync(file, '{}');
    expect(jsonRefusal(file, ROOT)).toMatch(/already exists/);
    expect(jsonRefusal(path.join(outside, 'no-such-folder', 'out.json'), ROOT)).toMatch(/does not exist/);
  });

  it('A20 allows a new file in a folder outside the repository', () => {
    expect(jsonRefusal(path.join(outside, 'new.json'), ROOT)).toBeNull();
  });

  it('A20 the command refuses a --json file inside the repository, and one that exists, before it reads anything', () => {
    const run = (json: string) =>
      spawnSync(process.execPath, [path.join(APP, 'scripts', 'accept-check.mjs'), '--extract', outside, '--json', json], {
        cwd: outside,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'test', JIRA_POINTS_PER_HOUR: '100000' },
        timeout: 60_000,
      });
    const inside = run(path.join(APP, 'refused.json'));
    expect(inside.status).toBe(1);
    expect(inside.stderr).toMatch(INSIDE);
    expect(existsSync(path.join(APP, 'refused.json'))).toBe(false);
    const file = path.join(outside, 'exists.json');
    writeFileSync(file, '{}');
    const existing = run(file);
    expect(existing.status).toBe(1);
    expect(existing.stderr).toMatch(/already exists/);
  }, 60_000);
});
