import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

/** Runs a script of the app folder with a clean set of the build's variables. */
function run(script: string, env: Record<string, string>, args: string[] = []) {
  const clean = { ...process.env, DATA_SOURCE: '', APP_CLOCK: '', NEXT_PUBLIC_SECTIONS_PROFILE: '', NEXT_PUBLIC_SECTIONS_PREVIEW: '' };
  const r = spawnSync(process.execPath, [path.join(root, script), ...args], { cwd: root, env: { ...clean, ...env }, encoding: 'utf8' });
  return { status: r.status, text: `${r.stdout}${r.stderr}` };
}

describe('the build and the slide command really make the section checks', () => {
  it('next.config.ts checks the profile and the preview flag and passes both to the bundle', () => {
    const text = read('next.config.ts');
    expect(text).toMatch(/import \{[^}]*sectionsProfile[^}]*\} from '\.\/scripts\/sections-profile\.mjs'/);
    expect(text).toMatch(/sectionsProfile\(dataSource\)/);
    expect(text).toMatch(/sectionsPreview\(\)/);
    expect(text).toMatch(/NEXT_PUBLIC_SECTIONS_PROFILE: sectionsProfileName/);
    expect(text).toMatch(/NEXT_PUBLIC_SECTIONS_PREVIEW: sectionsPreviewFlag/);
  });

  it('scripts/next.mjs runs the table check before a build starts', () => {
    const text = read('scripts/next.mjs');
    expect(text).toMatch(/process\.argv\[2\] === 'build'[\s\S]*sections-check\.mjs/);
    expect(text.indexOf('sections-check.mjs')).toBeLessThan(text.indexOf('const child = spawn('));
  });

  it('scripts/slides.mjs checks the profile, the preview flag and the table', () => {
    const text = read('scripts/slides.mjs');
    expect(text).toMatch(/sectionsProfile\(dataSource\)/);
    expect(text).toMatch(/sectionsPreview\(\)/);
    expect(text).toMatch(/await checkSectionSwitches\(profile\)/);
  });

  it('the table check passes for the default build and for each profile that may be used with sample data', () => {
    for (const profile of ['', 'sample', 'production', 'test']) {
      const r = run('scripts/sections-check.mjs', { NEXT_PUBLIC_SECTIONS_PROFILE: profile });
      expect(r.text, profile).toBe('');
      expect(r.status, profile).toBe(0);
    }
  });

  it('the table check stops for an unknown profile, and for a database build with no profile', () => {
    const unknown = run('scripts/sections-check.mjs', { NEXT_PUBLIC_SECTIONS_PROFILE: 'staging' });
    expect(unknown.status).toBe(1);
    expect(unknown.text).toContain('"staging"');
    const unset = run('scripts/sections-check.mjs', { DATA_SOURCE: 'db' });
    expect(unset.status).toBe(1);
    expect(unset.text).toContain('must be set when DATA_SOURCE is "db"');
    const test = run('scripts/sections-check.mjs', { DATA_SOURCE: 'db', NEXT_PUBLIC_SECTIONS_PROFILE: 'test' });
    expect(test.status).toBe(1);
  });

  it('the slide command refuses a database build, because it only reads the sample book', () => {
    const r = run('scripts/slides.mjs', { DATA_SOURCE: 'db', NEXT_PUBLIC_SECTIONS_PROFILE: 'production' }, ['--scope', 'portfolio']);
    expect(r.status).toBe(1);
    expect(r.text).toContain('synthetic sample book only');
    expect(r.text).toContain('pass sample data off as real');
  });

  it('the slide command refuses a bad profile and a bad preview value', () => {
    const bad = run('scripts/slides.mjs', { NEXT_PUBLIC_SECTIONS_PROFILE: 'staging' }, ['--scope', 'portfolio']);
    expect(bad.status).toBe(1);
    expect(bad.text).toContain('"staging"');
    const preview = run('scripts/slides.mjs', { NEXT_PUBLIC_SECTIONS_PREVIEW: 'yes' }, ['--scope', 'portfolio']);
    expect(preview.status).toBe(1);
    expect(preview.text).toContain('NEXT_PUBLIC_SECTIONS_PREVIEW');
  });
});
