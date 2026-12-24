/**
 * Rule 2 of packet 15: the check does not trust the code it checks. A21 walks the import graph from every file of
 * `lib/acceptance/` (its tests and test helpers aside, which load the book with the real sync) and from
 * `scripts/accept-check.mjs`, through every file it reaches, and fails when any of them is on the forbidden list. The
 * files the check names itself from `lib/`, outside `lib/acceptance/`, must be on the allowed list.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const APP = fileURLToPath(new URL('../../', import.meta.url));
const rel = (file: string) => path.relative(APP, file).split(path.sep).join('/');

/** Rule 2's forbidden list, as patterns on paths from the app folder. */
const FORBIDDEN: RegExp[] = [
  /^lib\/sync\/jira\/normalise[^/]*\.ts$/,
  /^lib\/sync\/jira\/normalise\//,
  /^lib\/sync\/jira\/(run|raw|fields|directory|pdlc-issues|retirements|purge)\.ts$/,
  /^lib\/db\/(upsert|write)\.ts$/,
  /^lib\/sync\/portfolio\//,
];
/** Rule 2's allowed list: what the check may import from `lib/` outside `lib/acceptance/`. */
const ALLOWED: RegExp[] = [
  /^lib\/sync\/jira\/(client|auth|env|errors|types|restricted|budget)\.ts$/,
  /^lib\/sync\/locks\.ts$/,
  /^lib\/config\/(jira|pdlc|portfolio-feed)\.ts$/,
  /^lib\/jira\/template\.ts$/,
  /^lib\/db\/schema(\/|\.ts$|\/index\.ts$)/,
  /^lib\/db\/client\.ts$/,
];
/** Allowed for types only (`import type`). */
const TYPES_ONLY = /^lib\/sync\/jira\/types\.ts$/;

interface Edge {
  from: string;
  to: string;
  typeOnly: boolean;
}

/** Every module specifier of a file, static, re-exported or dynamic, with whether it is a type-only import. */
function specifiers(source: string): Array<{ spec: string; typeOnly: boolean }> {
  const out: Array<{ spec: string; typeOnly: boolean }> = [];
  const text = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  for (const m of text.matchAll(/(?:^|[;\s])(import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?['"]([^'"]+)['"]/g))
    out.push({ spec: m[3]!, typeOnly: Boolean(m[2]) });
  for (const m of text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push({ spec: m[1]!, typeOnly: false });
  return out;
}

/** The project file a specifier names, or null for a package or a Node module. */
function resolveSpec(spec: string, from: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = path.join(APP, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const candidate of [base, base + '.ts', base + '.tsx', base + '.mjs', base + '.js', path.join(base, 'index.ts')])
    if (existsSync(candidate) && !candidate.endsWith(path.sep) && readdirSafe(candidate)) return candidate;
  throw new Error(`${rel(from)} imports ${spec}, which does not resolve`);
}
function readdirSafe(file: string): boolean {
  try {
    readdirSync(file);
    return false; // a folder
  } catch {
    return true;
  }
}

/** Every file reached from `roots`, and every edge. */
function walk(roots: string[]): { files: Set<string>; edges: Edge[] } {
  const files = new Set<string>();
  const edges: Edge[] = [];
  const queue = [...roots];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const { spec, typeOnly } of specifiers(readFileSync(file, 'utf8'))) {
      const to = resolveSpec(spec, file);
      if (!to) continue;
      edges.push({ from: rel(file), to: rel(to), typeOnly });
      queue.push(to);
    }
  }
  return { files, edges };
}

/** What rule 2 finds wrong in a walk: forbidden files reached, and direct imports from `lib/` off the allowed list. */
function breaches(roots: string[]): string[] {
  const { files, edges } = walk(roots);
  const own = new Set(roots.map(rel));
  const found: string[] = [];
  for (const f of [...files].map(rel).sort()) if (FORBIDDEN.some((p) => p.test(f))) found.push(`reaches ${f}`);
  for (const e of edges) {
    if (!own.has(e.from) || e.to.startsWith('lib/acceptance/') || !e.to.startsWith('lib/')) continue;
    if (!ALLOWED.some((p) => p.test(e.to))) found.push(`${e.from} imports ${e.to}, which is not on the allowed list`);
    else if (TYPES_ONLY.test(e.to) && !e.typeOnly) found.push(`${e.from} imports ${e.to} for more than types`);
  }
  return found;
}

/** The check's files: `lib/acceptance/` without its tests and test helpers, and the script. */
function checkFiles(): string[] {
  const folder = path.join(APP, 'lib', 'acceptance');
  return [
    ...readdirSync(folder)
      .filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts') && !n.startsWith('test-'))
      .map((n) => path.join(folder, n)),
    path.join(APP, 'scripts', 'accept-check.mjs'),
  ];
}

describe('the check imports only what rule 2 allows', () => {
  it('A21 nothing the check reaches, through every file, is forbidden, and what it names from lib/ is allowed', () => {
    const roots = checkFiles();
    expect(roots.map(rel)).toEqual(expect.arrayContaining(['lib/acceptance/check.ts', 'lib/acceptance/csv.ts', 'scripts/accept-check.mjs']));
    expect(breaches(roots)).toEqual([]);
    // The walk does go through other files: the client's own imports are reached too.
    const reached = [...walk(roots).files].map(rel);
    expect(reached).toEqual(expect.arrayContaining(['lib/sync/jira/client.ts', 'lib/sync/jira/budget.ts', 'lib/sync/locks.ts']));
  });

  it('A21 the walk finds a forbidden file reached through another file, and a direct import off the allowed list', () => {
    // The book's test helper loads the book with the real sync and importer: the walk must see both.
    const found = breaches([path.join(APP, 'lib', 'acceptance', 'test-book.ts')]);
    expect(found).toEqual(expect.arrayContaining(['reaches lib/sync/jira/run.ts', 'reaches lib/sync/portfolio/import.ts', 'reaches lib/db/upsert.ts']));
    expect(found.some((f) => /imports lib\/sync\/jira\/run\.ts, which is not on the allowed list/.test(f))).toBe(true);
  });

  it('A21 reads every form of import', () => {
    const specs = specifiers(
      [
        "import a from './a';",
        "import type { B } from '@/lib/b';",
        "export { c } from '../c';",
        "export * from './d';",
        "import './e';",
        'const f = await import("@/lib/f");',
        'import {',
        '  g,',
        "} from './g';",
        "// import h from './h';",
      ].join('\n'),
    );
    expect(specs).toEqual([
      { spec: './a', typeOnly: false },
      { spec: '@/lib/b', typeOnly: true },
      { spec: '../c', typeOnly: false },
      { spec: './d', typeOnly: false },
      { spec: './e', typeOnly: false },
      { spec: './g', typeOnly: false },
      { spec: '@/lib/f', typeOnly: false },
    ]);
  });
});
