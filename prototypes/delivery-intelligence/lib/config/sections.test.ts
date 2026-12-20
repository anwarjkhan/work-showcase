import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { AGENT_IDS } from '@/lib/agents/catalogue';
import { CATALOGUE_LIST } from '@/lib/slides/catalogue';
import { ROUTES, type RouteId } from './routes';
import { isSectionId, NOT_SWITCHABLE, SECTION_IDS, sectionById, SECTIONS, SWITCHABLE_TEST_IDS, type ScreenSectionId, type SectionDefinition } from './sections';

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

describe('S16 the real list', () => {
  const byId = new Map(SECTIONS.map((s) => [s.id, s]));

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

  it('has the parts the packet names, with the needs it names', () => {
    expect(sectionById('portfolio.stages').needs).toEqual(['lifecycle']);
    expect(sectionById('deliverable.status-report').needs).toEqual(['agent.status-reporting']);
    expect(sectionById('workflow.agents').needs).toEqual(['agents']);
    expect(sectionById('guided-demo').parent).toBeNull();
    expect(sectionById('slide.td-plan').needs).toEqual(['plan', 'deliverable.milestones']);
    expect(sectionById('slide.portfolio-brief').needs).toEqual(['agent.executive-briefing']);
    expect(sectionById('slide.td-status').needs).toEqual(['agent.status-reporting']);
    expect(sectionById('slide.blueprint-rollout').needs).toEqual(['blueprint']);
    expect(sectionById('slide.outcome-work').needs).toEqual(['deliverable.outcomes']);
    expect(isSectionId('nope')).toBe(false);
  });

  it('marks the screens that hold decisions', () => {
    expect(sectionById('agents').waiting).toBe('proposals');
    expect(sectionById('workflow').waiting).toBe('reviews');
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

const renderedTestIds = new Set(
  [...sourceFiles(path.join(root, 'app')), ...sourceFiles(path.join(root, 'components'))].flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(/(?:data-testid|testId)(?:=|'?:\s*)\{?\s*(['"])([a-z0-9-]+)\1/g)].map((m) => m[2]!);
  }),
);

describe('the blocks the screens render', () => {
  const switchable = new Set(SWITCHABLE_TEST_IDS);
  const fixedOnes = new Set(Object.keys(NOT_SWITCHABLE));

  it('finds the test ids in the source', () => {
    expect(renderedTestIds.size).toBeGreaterThan(150);
  });

  it('are each in a switchable part or in NOT_SWITCHABLE with a reason', () => {
    const forgotten = [...renderedTestIds].filter((id) => !switchable.has(id) && !fixedOnes.has(id)).sort();
    expect(forgotten).toEqual([]);
  });

  it('are not listed twice', () => {
    expect([...switchable].filter((id) => fixedOnes.has(id))).toEqual([]);
    expect(SWITCHABLE_TEST_IDS.length).toBe(switchable.size);
  });

  it('are all still rendered, so the lists do not fill with old names', () => {
    const stale = [...switchable, ...fixedOnes].filter((id) => !renderedTestIds.has(id)).sort();
    expect(stale).toEqual([]);
  });

  it('each have a reason', () => {
    for (const [id, reason] of Object.entries(NOT_SWITCHABLE)) expect(reason.length, id).toBeGreaterThan(20);
  });
});
