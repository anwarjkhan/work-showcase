import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { AGENT_IDS } from '@/lib/agents/catalogue';
import { CATALOGUE_LIST } from '@/lib/slides/catalogue';
import { ROUTES, type RouteId } from './routes';
import {
  isSectionId,
  LINK_BLOCKS,
  NOT_SWITCHABLE,
  NOT_SWITCHABLE_PREFIXES,
  SECTION_IDS,
  SECTIONS,
  sectionById,
  SWITCHABLE_ID_PREFIXES,
  SWITCHABLE_TEST_IDS,
  type ScreenSectionId,
  type SectionDefinition,
  type SectionId,
} from './sections';
import { ID_PATTERN, scanSource } from './sections.scan';

describe('S01 a screen with no entry', () => {
  it('is a type error and a failing test', () => {
    // The type: every RouteId is a ScreenSectionId, so SCREEN_RULES (a Record<RouteId, ...>) cannot omit one.
    expectTypeOf<RouteId>().toExtend<ScreenSectionId>();
    // @ts-expect-error a Record over RouteId refuses a missing key
    const incomplete: Record<RouteId, true> = { portfolio: true };
    expect(incomplete).toBeDefined();
    // The list test: every route has an entry with the same id.
    for (const r of ROUTES) {
      const entry = SECTIONS.find((s) => s.id === r.id);
      expect(entry?.kind, `route ${r.id} has no entry`).toBe('screen');
    }
  });
});

// The parents and needs of packet 32, section 2, written out here on purpose: the list is
// checked against the packet, not against itself. Slide rules are the packet's, widened by
// the review (a slide goes with every part it repeats).
const SCREENS: Record<string, null> = Object.fromEntries(['portfolio', 'hierarchy', 'plan', 'global', 'lifecycle', 'workflow', 'roles', 'agents', 'deliverable', 'blueprint', 'evidence', 'slides', 'about', 'approvals'].map((id) => [id, null]));

const PARTS: Record<string, [parent: string | null, needs: string[]]> = {
  'portfolio.disagreements': ['portfolio', []],
  'portfolio.shape': ['portfolio', []],
  'portfolio.programmes': ['portfolio', []],
  'portfolio.stages': ['portfolio', ['lifecycle']],
  'portfolio.findings': ['portfolio', []],
  'portfolio.comparison': ['portfolio', []],
  'hierarchy.model': ['hierarchy', []],
  'hierarchy.explorer': ['hierarchy', []],
  'deliverable.outcomes': ['deliverable', []],
  'deliverable.work': ['deliverable', []],
  'deliverable.evidence': ['deliverable', []],
  'deliverable.raid': ['deliverable', []],
  'deliverable.milestones': ['deliverable', []],
  'deliverable.pod': ['deliverable', []],
  'deliverable.why': ['deliverable', []],
  'deliverable.status-report': ['deliverable', ['agent.status-reporting']],
  'plan.totals': ['plan', []],
  'plan.timeline': ['plan', []],
  'plan.dependencies': ['plan', []],
  'global.map': ['global', []],
  'global.list': ['global', []],
  'global.regions': ['global', []],
  'lifecycle.cross-cutting': ['lifecycle', []],
  'agents.catalogue': ['agents', []],
  'agents.run': ['agents', []],
  'workflow.agents': ['workflow', ['agents']],
  'workflow.history': ['workflow', []],
  'roles.seat-gaps': ['roles', []],
  'guided-demo': [null, []],
};

const SLIDES: Record<string, string[]> = {
  cover: [], contents: [], 'how-to-read': [], 'record-index': [], // fixed
  decisions: [],
  'portfolio-headline': [], 'portfolio-rag': [],
  'portfolio-disagreements': ['portfolio.disagreements'],
  'portfolio-programmes': ['portfolio.programmes'],
  'portfolio-stages': ['lifecycle', 'portfolio.stages'],
  'portfolio-findings': ['portfolio.findings'],
  'portfolio-quarter': ['plan', 'plan.dependencies'],
  'portfolio-hubs': ['global', 'global.regions'],
  'portfolio-brief': ['agent.executive-briefing'],
  'role-queue': ['roles', 'roles.seat-gaps'],
  'node-overview': [], 'node-deliverables': [],
  'node-plan': ['plan', 'plan.timeline', 'plan.dependencies', 'deliverable.milestones'],
  'node-risks': ['deliverable.raid', 'plan.dependencies', 'deliverable.why'],
  'node-disagreements': ['portfolio.disagreements'],
  'td-verdict': [],
  'td-readiness': ['deliverable.evidence'],
  'td-outcomes': ['deliverable.outcomes'],
  'td-findings': ['deliverable.why'],
  'td-plan': ['plan', 'deliverable.milestones', 'plan.dependencies'],
  'td-raid': ['deliverable.raid'],
  'td-pdlc': ['lifecycle', 'workflow.history'],
  'td-pod': ['deliverable.pod'],
  'td-jira-map': ['deliverable.work'],
  'td-status': ['agent.status-reporting', 'deliverable.status-report'],
  'outcome-summary': ['deliverable.outcomes'],
  'outcome-criteria': ['deliverable.outcomes'],
  'outcome-work': ['deliverable.outcomes', 'deliverable.work'],
  'outcome-evidence': ['deliverable.outcomes', 'deliverable.evidence'],
  ...Object.fromEntries(['templates', 'capabilities', 'hierarchy', 'mapping', 'fields', 'governance', 'workflows', 'autonomy', 'rollout'].map((k) => [`blueprint-${k}`, ['blueprint']])),
};

describe('S16 the real list', () => {
  const byId = new Map(SECTIONS.map((s) => [s.id as string, s]));

  it('has no duplicate id', () => {
    expect(new Set(SECTION_IDS).size).toBe(SECTION_IDS.length);
  });

  it('has every parent and every need', () => {
    for (const s of SECTIONS) {
      if (s.parent) expect(byId.has(s.parent), `${s.id} parent ${s.parent}`).toBe(true);
      for (const n of s.needs) expect(byId.has(n), `${s.id} needs ${n}`).toBe(true);
    }
  });

  it('has no loop in parents and needs', () => {
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (s: SectionDefinition, trail: string[]) => {
      if (done.has(s.id)) return;
      if (visiting.has(s.id)) throw new Error(`loop: ${[...trail, s.id].join(' > ')}`);
      visiting.add(s.id);
      for (const next of [s.parent, ...s.needs]) if (next) visit(byId.get(next)!, [...trail, s.id]);
      visiting.delete(s.id);
      done.add(s.id);
    };
    for (const s of SECTIONS) expect(() => visit(s, [])).not.toThrow();
  });

  it('has an entry for every slide kind and every agent', () => {
    for (const e of CATALOGUE_LIST) expect(byId.get(`slide.${e.kind}`)?.parent).toBe('slides');
    for (const id of AGENT_IDS) expect(byId.get(`agent.${id}`)?.parent).toBe('agents');
    expect(SECTIONS.filter((s) => s.kind === 'slide')).toHaveLength(CATALOGUE_LIST.length);
    expect(SECTIONS.filter((s) => s.kind === 'agent')).toHaveLength(AGENT_IDS.length);
  });

  it('puts always only on entries with no parent, and fixed only on the four slides', () => {
    for (const s of SECTIONS.filter((x) => x.always)) expect(s.parent).toBeNull();
    expect(SECTIONS.filter((s) => s.always).map((s) => s.id).sort()).toEqual(['approvals', 'portfolio']);
    expect(SECTIONS.filter((s) => s.fixed).map((s) => s.id).sort()).toEqual(['slide.contents', 'slide.cover', 'slide.how-to-read', 'slide.record-index']);
  });

  it('matches the packet table for every screen', () => {
    for (const id of Object.keys(SCREENS)) {
      const s = byId.get(id)!;
      expect([id, s.kind, s.parent, s.needs]).toEqual([id, 'screen', null, []]);
    }
    expect(SECTIONS.filter((s) => s.kind === 'screen').map((s) => s.id).sort()).toEqual(Object.keys(SCREENS).sort());
  });

  it('matches the packet table for every part', () => {
    for (const [id, [parent, needs]] of Object.entries(PARTS)) {
      const s = byId.get(id)!;
      expect([id, s.kind, s.parent, [...s.needs]]).toEqual([id, 'part', parent, needs]);
    }
    expect(SECTIONS.filter((s) => s.kind === 'part').map((s) => s.id).sort()).toEqual(Object.keys(PARTS).sort());
  });

  it('matches the table for every slide: parent slides, and the needs written above', () => {
    for (const [kind, needs] of Object.entries(SLIDES)) {
      const s = byId.get(`slide.${kind}`)!;
      expect([kind, s.parent, [...s.needs]]).toEqual([kind, 'slides', needs]);
    }
    expect(SECTIONS.filter((s) => s.kind === 'slide')).toHaveLength(Object.keys(SLIDES).length);
  });

  it('gives every agent the parent agents and no needs', () => {
    for (const s of SECTIONS.filter((x) => x.kind === 'agent')) expect([s.parent, [...s.needs]]).toEqual(['agents', []]);
  });

  it('marks the screens that hold decisions', () => {
    expect(sectionById('agents').waiting).toBe('proposals');
    expect(sectionById('workflow').waiting).toBe('reviews');
    expect(isSectionId('nope')).toBe(false);
  });

  it('gives every part a root id, and a root is never an id of another part', () => {
    const roots = SECTIONS.filter((s) => s.kind === 'part').flatMap((s) => (typeof s.rootTestId === 'string' ? [s.rootTestId] : s.rootTestId ?? []));
    expect(SECTIONS.filter((s) => s.kind === 'part' && !s.rootTestId).map((s) => s.id)).toEqual([]);
    expect(new Set(roots).size).toBe(roots.length);
  });
});

// ---------------------------------------------------------------------------
// Every block the screens render is switchable or has a reason.
// ---------------------------------------------------------------------------

const root = path.resolve(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [full] : [];
  });
}

/** The screens' own source: everything under app/ and components/. The generic ui kit is read for ids only. */
const scanned = [...sourceFiles(path.join(root, 'app')), ...sourceFiles(path.join(root, 'components'))]
  .map((f) => path.relative(root, f).replace(/\\/g, '/'))
  .map((f) => {
    const r = scanSource(f, readFileSync(path.join(root, f), 'utf8'));
    return { file: f, ids: r.ids, unmarked: f.startsWith('components/ui/') ? [] : r.unmarked };
  });
const ids = scanned.flatMap((s) => s.ids);
const unmarked = scanned.flatMap((s) => s.unmarked);

const listedIds = new Set<string>([...SWITCHABLE_TEST_IDS, ...Object.keys(NOT_SWITCHABLE), ...Object.keys(LINK_BLOCKS)]);
const listedPrefixes = new Set<string>([...SWITCHABLE_ID_PREFIXES, ...Object.keys(NOT_SWITCHABLE_PREFIXES)]);

/** What is wrong with the ids and blocks found by the scan, one line each. */
function problemsOf(found: { ids: typeof ids; unmarked: typeof unmarked }, idsListed: ReadonlySet<string>, prefixesListed: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const i of found.ids) {
    const where = `${i.file}:${i.line}`;
    if (i.kind === 'refused') out.push(`${where} id built from "${i.value}": use a literal or a template that starts with a listed prefix`);
    else if (i.kind === 'literal') {
      if (!ID_PATTERN.test(i.value)) out.push(`${where} id "${i.value}" must be lower case words joined by hyphens`);
      else if (!idsListed.has(i.value)) out.push(`${where} id "${i.value}" is in no list`);
    } else if (i.kind === 'prefix' && !prefixesListed.has(i.value)) out.push(`${where} id starting "${i.value}" has no listed prefix`);
  }
  for (const u of found.unmarked) out.push(`${u.file}:${u.line} <${u.tag}> ${u.title} has no id`);
  return out;
}

describe('the blocks the screens render', () => {
  it('finds the test ids in the source', () => {
    expect(ids.filter((i) => i.kind === 'literal').length).toBeGreaterThan(300);
  });

  it('are each in a switchable part, NOT_SWITCHABLE, LINK_BLOCKS or a listed prefix, and each top-level block has an id', () => {
    expect(problemsOf({ ids, unmarked }, listedIds, listedPrefixes)).toEqual([]);
  });

  it('are not listed twice', () => {
    const all = [...SWITCHABLE_TEST_IDS, ...Object.keys(NOT_SWITCHABLE), ...Object.keys(LINK_BLOCKS)];
    expect(all.filter((id, n) => all.indexOf(id) !== n)).toEqual([]);
  });

  it('are all still rendered, so the lists do not fill with old names', () => {
    const literal = new Set(ids.filter((i) => i.kind === 'literal').map((i) => i.value));
    expect([...listedIds].filter((id) => !literal.has(id)).sort()).toEqual([]);
    const prefixes = new Set(ids.filter((i) => i.kind === 'prefix').map((i) => i.value));
    expect([...listedPrefixes].filter((p) => !prefixes.has(p)).sort()).toEqual([]);
  });

  it('give every not-switchable block a reason', () => {
    for (const [id, reason] of Object.entries({ ...NOT_SWITCHABLE, ...NOT_SWITCHABLE_PREFIXES })) expect(reason.length, id).toBeGreaterThan(20);
  });

  it('point every link and following block at a real section', () => {
    for (const [id, b] of Object.entries(LINK_BLOCKS)) expect(isSectionId(b.kind === 'link' ? b.leadsTo : b.section), id).toBe(true);
  });
});

describe('the scan itself (a new block of each kind fails)', () => {
  const check = (source: string) => {
    const r = scanSource('components/x/XScreen.tsx', source);
    return problemsOf(r, listedIds, listedPrefixes);
  };
  const wrap = (inner: string) => `export function X() { return (<div data-testid="portfolio-screen">${inner}</div>); }`;

  it('refuses a Card at the top level of a screen with no id', () => {
    expect(check(wrap('<Card title="New" />'))).toEqual([expect.stringContaining('<Card> "New" has no id')]);
  });

  it('refuses a <section> at the top level of a screen with no id', () => {
    expect(check(wrap('<section><h2>New</h2></section>'))).toEqual([expect.stringContaining('<section>')]);
  });

  it('refuses a Section with no id', () => {
    expect(check(wrap('<Section title="New">x</Section>'))).toEqual([expect.stringContaining('<Section>')]);
  });

  it('accepts a block with a listed id, and blocks inside it', () => {
    expect(check(wrap('<Card title="a" data-testid="disagreements"><section>inner</section></Card>'))).toEqual([]);
  });

  it('refuses an id that is in no list', () => {
    expect(check(wrap('<Card data-testid="brand-new-block" />'))).toEqual([expect.stringContaining('"brand-new-block" is in no list')]);
  });

  it('refuses an id with capital letters', () => {
    expect(check(wrap('<Card data-testid="Disagreements" />'))).toEqual([expect.stringContaining('lower case')]);
    expect(check(wrap('<Card data-testid="disagreements_x" />'))).toEqual([expect.stringContaining('lower case')]);
  });

  it('refuses an id built from a variable or a condition', () => {
    expect(check(wrap('<Card data-testid={someId} />'))).toEqual([expect.stringContaining('someId')]);
    expect(check(wrap('<Card data-testid={open ? "disagreements" : "top-findings"} />'))).toEqual([expect.stringContaining('open ?')]);
    expect(check(wrap('<Card data-testid={`${kind}-block`} />'))).toEqual([expect.stringContaining('id built from')]);
  });

  it('accepts a template that starts with a listed prefix, and refuses one that does not', () => {
    expect(check(wrap('<div data-testid={`work-group-${g.id}`} />'))).toEqual([]);
    expect(check(wrap('<div data-testid={`brand-new-${g.id}`} />'))).toEqual([expect.stringContaining('"brand-new-"')]);
  });

  it('accepts a testId passed down, because the caller names the id', () => {
    expect(check(wrap('<div data-testid={testId} /><div data-testid={`${testId}-toggle`} />'))).toEqual([]);
  });
});
