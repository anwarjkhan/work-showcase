// Node command for slide packs (docs/SLIDES_PLAN.md section 6 and 12, S4).
//
//   npm run slides -- --scope deliverable:td-1001 [--pack deliverable] [--kinds td-verdict,td-plan] [--out <dir>]
//
// Scopes: portfolio | blueprint | deliverable:<id> | outcome:<id> | pm-node:<id> (also
// programme:<id>, project:<id>, initiative:<id>). With --kinds the named slide
// kinds are built; otherwise --pack (default: the pack for the scope). The file
// is written to --out (default out/slides, which is git-ignored; note that
// `npm run build` replaces out/).
//
// TypeScript runs here through scripts/ts-loader.mjs (Node's built-in type
// stripping; no new dependency).
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { dataSourceMode, loadDotEnv } from './data-source-alias.mjs';
import { checkSectionSwitches } from './sections-check.mjs';
import { sectionsPreview, sectionsProfile } from './sections-profile.mjs';
import { registerTsLoader } from './ts-loader.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The prototype never makes a network request; keep that true here too.
createRequire(import.meta.url)('./offline-guard.cjs');

function fail(message) {
  console.error(`slides: ${message}`);
  process.exit(1);
}

// The section-switch profile must be valid here too (32.3 makes this command follow the switches).
loadDotEnv(rootDir);
let profile;
try {
  const dataSource = dataSourceMode();
  // This command always reads the sample book, so a database build must not be passed off with it.
  if (dataSource !== 'synthetic') throw new Error('this command builds slides from the synthetic sample book only. With DATA_SOURCE=' + dataSource + ' it would pass sample data off as real, so it stops. Unset DATA_SOURCE to build sample slides.');
  profile = sectionsProfile(dataSource);
  sectionsPreview();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

// ---------------------------------------------------------------------------
// TypeScript loading
// ---------------------------------------------------------------------------

registerTsLoader(rootDir, fail);
try {
  await checkSectionSwitches(profile);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const { values: args } = parseArgs({
  options: {
    scope: { type: 'string' },
    pack: { type: 'string' },
    kinds: { type: 'string' },
    out: { type: 'string', default: path.join('out', 'slides') },
    'no-agent-narrative': { type: 'boolean', default: false },
    'role-queue': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
  strict: true,
});

const USAGE = 'usage: npm run slides -- --scope <portfolio|blueprint|deliverable:ID|outcome:ID|pm-node:ID> [--pack ID] [--kinds a,b] [--out DIR] [--no-agent-narrative] [--role-queue]';
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}
if (!args.scope) fail(`--scope is required.\n${USAGE}`);

function parseScope(text) {
  if (text === 'portfolio') return { kind: 'portfolio' };
  if (text === 'blueprint') return { kind: 'blueprint' };
  const at = text.indexOf(':');
  if (at < 1) fail(`cannot read scope "${text}".\n${USAGE}`);
  const kind = text.slice(0, at);
  const id = text.slice(at + 1);
  if (kind === 'deliverable') return { kind, deliverableId: id };
  if (kind === 'outcome') return { kind, outcomeId: id };
  if (['pm-node', 'programme', 'project', 'initiative'].includes(kind)) return { kind: 'pm-node', pmNodeId: id };
  fail(`unknown scope kind "${kind}".\n${USAGE}`);
}

const scope = parseScope(args.scope);
const kinds = args.kinds ? args.kinds.split(',').map((k) => k.trim()).filter(Boolean) : null;

// ---------------------------------------------------------------------------
// Build and write
// ---------------------------------------------------------------------------

const indexFile = path.join(rootDir, 'lib/slides/index.ts');
if (!existsSync(indexFile)) fail('lib/slides/index.ts is not there yet (the slide composer); nothing to build.');

const { createDemoStore } = await import('@/lib/store/store');
const slides = await import('@/lib/slides/index');
const { renderPptx } = await import('@/lib/slides/render/pptx');
const { default: PptxGenJS } = await import('pptxgenjs');

for (const name of ['buildDeck', 'buildPackDeck', 'buildSlides', 'defaultPackFor', 'packsFor']) {
  if (typeof slides[name] !== 'function') fail(`lib/slides/index.ts does not export ${name}.`);
}

// The same snapshot the app starts from: seeded data, engine results, drafts and the demo clock.
const store = createDemoStore();
const state = store.getState();
// The command reads the whole loaded book, so it asks the section rule about all portfolios at once.
const { makeSlideGate } = await import('@/lib/sections/slides');
const gate = makeSlideGate(store.sections, 'all', state.clock);
const ctx = { data: state.data, result: state.results, drafts: state.drafts, clock: state.clock, gate };
if (!gate.shown(scope, ctx)) fail('slides are not available for that scope in this build, so nothing was written.');
const options = { includeAgentNarrative: !args['no-agent-narrative'], includeRoleQueue: args['role-queue'] };

const sayLeftOut = (n) => n > 0 && console.log(`${n} ${n === 1 ? 'slide was' : 'slides were'} left out.`);

let deck;
try {
  if (kinds) {
    // Single slides: the named kinds, wrapped as a deck.
    const left = slides.slidesLeftOut(scope, kinds, ctx);
    if (left === kinds.length) fail(kinds.length === 1 ? `the slide "${kinds[0]}" is not available for that scope in this build, so nothing was written.` : 'none of those slides is available for that scope in this build, so nothing was written.');
    deck = slides.buildDeck(slides.buildSlides(scope, kinds, ctx, options), ctx, { scope });
    sayLeftOut(left);
  } else {
    const packId = args.pack ?? slides.defaultPackFor(scope, ctx);
    const accepted = slides.packsFor(scope, ctx);
    if (!accepted.includes(packId)) fail(`pack "${packId}" does not accept scope ${args.scope} (accepted: ${accepted.join(', ') || 'none'}).`);
    deck = slides.buildPackDeck(packId, scope, options, ctx);
    if (deck.slides.length === 0) fail(`every slide with content in the pack "${packId}" is left out of this build, so nothing was written.`);
    sayLeftOut(slides.packLeftOut(packId, scope, options, ctx));
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
if (!deck || !Array.isArray(deck.slides) || deck.slides.length === 0) fail('the composer returned no slides for that scope.');

const outDir = path.resolve(process.cwd(), args.out);
mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, deck.fileName);
const buffer = await renderPptx(deck, PptxGenJS, 'nodebuffer');
writeFileSync(file, buffer);
const shown = path.relative(process.cwd(), file);
console.log(`Wrote ${shown.startsWith('..') ? file : shown} (${deck.slides.length} slides, ${Math.round(buffer.length / 1024)} KB)`);
