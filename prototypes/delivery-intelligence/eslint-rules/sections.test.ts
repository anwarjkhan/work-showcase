import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import sections from './sections.mjs';

/** The rule's complaints about one piece of a screen's source. */
function complaints(code: string): string[] {
  const found = new Linter().verify(code, {
    files: ['**/*.tsx'],
    languageOptions: { parser: tseslint.parser as Linter.Parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { sections },
    rules: { 'sections/no-raw-navigation': 'error' },
  } as Linter.Config, 'screen.tsx');
  return found.map((m) => m.messageId ?? m.message);
}

const REFUSED: [string, string, string][] = [
  ['next/link', `import Link from 'next/link';`, 'link'],
  ['next/link.js', `import Link from 'next/link.js';`, 'link'],
  ['next/link brought in later', `const L = import('next/link');`, 'link'],
  ['next/link required', `const L = require('next/link');`, 'link'],
  ['next/link passed on', `export { default } from 'next/link';`, 'link'],
  ['next/link passed on whole', `export * from 'next/link';`, 'link'],
  ['a router', `import { useRouter } from 'next/navigation';`, 'router'],
  ['a router hook under another name', `import { useRouter as useNav } from 'next/navigation'; const { push } = useNav(); push(x);`, 'router'],
  ['the whole navigation module', `import * as nav from 'next/navigation';`, 'router'],
  ['redirect', `import { redirect } from 'next/navigation'; redirect(x);`, 'router'],
  ['a router passed on', `export { useRouter } from 'next/navigation';`, 'router'],
  ['window.location', `window.location = x;`, 'location'],
  ['window.location.href', `window.location.href = x;`, 'location'],
  ['location.href', `location.href = x;`, 'location'],
  ['location.assign', `window.location.assign(x);`, 'location'],
  ['location.replace', `location.replace(x);`, 'location'],
  ['an address written out', `const a = '/plan/';`, 'literal'],
  ['an address with a fragment', `const a = '/agents#run-raid-quality';`, 'literal'],
  ['a relative address', `const a = './plan/';`, 'literal'],
  ['a relative address from below', `const a = '../../plan';`, 'literal'],
  ['an address in a template', 'const a = `/deliverables/${id}/`;', 'literal'],
  ['an address after a prefix', 'const a = `${base}/plan/`;', 'literal'],
  ['a screen put in a template', 'const a = `/${screen}/`;', 'literal'],
  ['an address joined from pieces', `const a = '/' + 'plan' + '/';`, 'literal'],
  ['an address joined with a name', `const a = '/' + screen;`, 'literal'],
  ['a plain link to hrefs', `const a = <a href={hrefs.deliverable(id)}>x</a>;`, 'anchor'],
  ['a plain link to navHref', `const a = <a href={route.navHref}>x</a>;`, 'anchor'],
  ['a plain link to a constant from hrefs', `const to = hrefs.workflow(id); const a = <a href={to}>x</a>;`, 'anchor'],
  ['a plain link to a bare address', `const a = <a href="plan/">x</a>;`, 'anchor'],
  ['a window opened on hrefs', `window.open(hrefs.plan());`, 'location'],
  ['a window opened on an address', `window.open('/plan/', '_blank');`, 'literal'],
  ['history.pushState to hrefs', `history.pushState(null, '', hrefs.plan());`, 'location'],
  ['window.history.replaceState to hrefs', `window.history.replaceState(null, '', hrefs.deliverable(id));`, 'location'],
  ['a form sent to hrefs', `const a = <form action={hrefs.plan()}>x</form>;`, 'anchor'],
  ['an image map area to hrefs', `const a = <map><area href={hrefs.plan()} /></map>;`, 'anchor'],
];

const ALLOWED: [string, string][] = [
  ['the helpers', `import { SectionLink } from '@/components/sections/SectionLink'; const a = <SectionLink href={hrefs.deliverable(id)}>x</SectionLink>;`],
  ['reading the path', `import { usePathname, useSearchParams } from 'next/navigation';`],
  ['reading the fragment', `const h = window.location.hash.replace(/^#/, '');`],
  ['setting the fragment', `window.location.hash = 'basket';`],
  ['a link inside the page', `const a = <a href="#main">x</a>;`],
  ['a link to another site', 'const a = <a href="https://example.com/plan/">x</a>; const b = <a href={item.url}>y</a>;'],
  ['a module next door', `import { x } from '../plan/layout'; export { y } from './plan'; type T = import('./plan').T;`],
  ['a fraction, a date and a file', 'const a = `${done}/${total}`; const b = `${d}/plans.txt`; const c = "/planning/";'],
  ['an object of its own with a location', `hub.location = x;`],
  ['the fragment changed in place', 'window.history.replaceState(window.history.state, \'\', `${base}#hero`); history.replaceState(null, \'\', `${window.location.pathname}${hash}`);'],
  ['a window opened on another site', `window.open(item.url);`],
  ['a form handled in the page', `const a = <form onSubmit={save}>x</form>;`],
];

describe('the lint rule no-raw-navigation', () => {
  it.each(REFUSED)('refuses %s', (_name, code, message) => expect(complaints(code)).toContain(message));
  it.each(ALLOWED)('allows %s', (_name, code) => expect(complaints(code)).toEqual([]));
});

it('is on for the screens, the components and the .tsx files of lib, and off for the helpers', async () => {
  const eslint = new ESLint();
  const rule = async (file: string) => ((await eslint.calculateConfigForFile(file)) as Linter.Config).rules?.['sections/no-raw-navigation'];
  for (const file of ['app/plan/page.tsx', 'components/plan/PlanScreen.tsx', 'lib/slides/render/html.tsx']) expect(await rule(file), file).toEqual([2]);
  expect(await rule('components/sections/SectionLink.tsx')).toBeUndefined();
}, 60_000);
