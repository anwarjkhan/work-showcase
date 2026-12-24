// @vitest-environment jsdom
/** Work packet 32: which slides may be built, about which records, from which data. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddToSlides } from '@/components/slides/AddToSlides';
import { SlidesScreen } from '@/components/slides/SlidesScreen';
import type { SwitchTable } from '@/lib/config/section-switches';
import { HERO_DELIVERABLE_ID } from '@/lib/config/story';
import { makeSlideGate } from '@/lib/sections/slides';
import { portfolioOfDeliverable } from '@/lib/sections/scope';
import { computePlanExtras } from '@/lib/engine';
import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';
import { buildPack, buildPackDeck, buildSlides, planPack, type SlideScope } from '@/lib/slides';
import { slideEnv } from '@/lib/slides/extract';
import { SlidePreview } from '@/lib/slides/render/html';
import { renderPptx } from '@/lib/slides/render/pptx';
import { ALL_ON, exceptPortfolios, hasId, mountStore, renderPage, without, type Mounted } from './harness';
import { live } from './live';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
vi.setConfig({ testTimeout: 90_000 });
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/slides/', useSearchParams: () => new URLSearchParams() }));
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

function ctxOf(m: Mounted, scopeId = m.store.getState().scopeId) {
  const s = m.store.getState();
  return { data: s.data, result: s.results, drafts: s.drafts, clock: s.clock, gate: makeSlideGate(m.store.sections, scopeId, s.clock) };
}
const programmeOf = (m: Mounted, portfolio: string) => {
  const { data } = m.store.getState();
  const parent = new Map(data.pmNodes.map((n) => [n.id, n.parentId]));
  return data.pmNodes.find((n) => {
    if (n.level !== 'programme') return false;
    const under = data.deliverables.filter((d) => {
      for (let at: string | null | undefined = d.pmNodeId; at; at = parent.get(at)) if (at === n.id) return true;
      return false;
    });
    return under.length > 0 && under.every((d) => portfolioOfDeliverable(data, d.id) === portfolio);
  })!.id;
};

describe('a slide is judged by its subject, not by the scope in the switcher', () => {
  it('a programme by the portfolios beneath it', () => {
    const switches = exceptPortfolios('slide.node-overview', ['pf-ccr']);
    const m = mountStore(switches, undefined, 'pf-mrc');
    const ccr: SlideScope = { kind: 'pm-node', pmNodeId: programmeOf(m, 'pf-ccr') };
    const mrc: SlideScope = { kind: 'pm-node', pmNodeId: programmeOf(m, 'pf-mrc') };
    for (const scopeId of ['pf-mrc', 'pf-ccr', 'all']) {
      const ctx = ctxOf(m, scopeId);
      expect(ctx.gate.allowed('node-overview', ccr, ctx), scopeId).toBe(false);
      expect(ctx.gate.allowed('node-overview', mrc, ctx), scopeId).toBe(true);
    }
  });
  it('a deliverable by its own portfolio', () => {
    const switches = exceptPortfolios('slide.td-verdict', ['pf-ccr']);
    for (const scopeId of ['pf-mrc', 'pf-ccr', 'all']) {
      const ctx = ctxOf(mountStore(switches, undefined, scopeId));
      expect(ctx.gate.allowed('td-verdict', { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID }, ctx), scopeId).toBe(false);
      expect(ctx.gate.allowed('td-verdict', { kind: 'deliverable', deliverableId: 'td-1007' }, ctx), scopeId).toBe(true);
    }
  });
});

describe('the data of a slide', () => {
  it('is the caller\'s own with everything on, and leaves out what its entry leaves out', () => {
    const on = ctxOf(mountStore(ALL_ON));
    expect(on.gate.contextFor!('portfolio-headline', { kind: 'portfolio' }, on)).toBe(on);
    const m = mountStore(exceptPortfolios('slide.portfolio-headline', ['pf-ccr']));
    const ctx = ctxOf(m, 'all');
    const used = ctx.gate.contextFor!('portfolio-headline', { kind: 'portfolio' }, ctx);
    expect(used.data.deliverables.length).toBeLessThan(ctx.data.deliverables.length);
    expect(used.data.deliverables.some((d) => portfolioOfDeliverable(ctx.data, d.id) === 'pf-ccr')).toBe(false);
    expect(used.result.findings.length).toBeLessThan(ctx.result.findings.length);
    const slide = (c: typeof ctx) => JSON.stringify(buildSlides({ kind: 'portfolio' }, ['portfolio-headline'], c));
    expect(slide(ctx)).not.toBe(slide(on));
  });
});

describe('hidden slides are not built', () => {
  it('named one by one', () => {
    const ctx = ctxOf(mountStore(without('slide.td-verdict')));
    const scope: SlideScope = { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID };
    expect(buildSlides(scope, ['td-verdict'], ctx)).toEqual([]);
    expect(buildSlides(scope, ['td-verdict', 'td-plan'], ctx).map((s) => s.kind)).toEqual(['td-plan']);
  });
  it('a pack left with nothing but its frame has no slides', () => {
    let switches: SwitchTable = ALL_ON;
    for (const k of ['td-verdict', 'td-readiness', 'td-outcomes', 'td-findings', 'td-plan', 'td-raid', 'td-pdlc', 'td-pod', 'td-jira-map', 'td-status', 'decisions'] as const) switches = without(`slide.${k}`, switches);
    const ctx = ctxOf(mountStore(switches));
    const scope: SlideScope = { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID };
    expect(planPack('deliverable', scope, {}, ctx)).toEqual([]);
    expect(buildPack('deliverable', scope, {}, ctx)).toEqual([]);
    expect(buildPack('deliverable', scope, {}, ctxOf(mountStore(ALL_ON))).length).toBeGreaterThan(4);
  });
  it('the "Add to slides" button is not offered for a hidden kind', () => {
    const scope: SlideScope = { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID };
    const doc = (s: SwitchTable) => renderPage(<><AddToSlides kind="td-verdict" scope={scope} /></>, mountStore(s), s);
    expect(hasId(doc(ALL_ON), 'add-to-slides')).toBe(true);
    expect(hasId(doc(without('slide.td-verdict')), 'add-to-slides')).toBe(false);
    expect(hasId(doc(without('slide.td-plan')), 'add-to-slides')).toBe(true);
  });
});

describe('the slide builder', () => {
  it('offers no hidden kind to pick', () => {
    const pickable = (s: SwitchTable) => {
      live(<SlidesScreen />, mountStore(s), s);
      fireEvent.click(screen.getByTestId('mode-pick'));
      const out = [...screen.getByTestId('kind-list').querySelectorAll('[data-testid^="pick-"]')].map((e) => e.getAttribute('data-testid'));
      cleanup();
      return out;
    };
    const all = pickable(ALL_ON);
    expect(all).toContain('pick-portfolio-rag');
    expect(pickable(without('slide.portfolio-rag'))).toEqual(all.filter((k) => k !== 'pick-portfolio-rag'));
  });
  it('offers no record whose slides are hidden, and does not choose one for the presenter', () => {
    const switches = exceptPortfolios('slides', ['pf-ccr']);
    const m = mountStore(switches);
    const { data } = m.store.getState();
    live(<SlidesScreen />, m, switches);
    fireEvent.click(screen.getByTestId('scope-type-deliverable'));
    const offered = screen.getAllByTestId('entity-option').map((o) => o.textContent ?? '');
    const ccr = data.deliverables.filter((d) => portfolioOfDeliverable(data, d.id) === 'pf-ccr').map((d) => d.ref);
    expect(offered.length).toBe(data.deliverables.length - ccr.length);
    expect(offered.filter((t) => ccr.some((ref) => t.includes(ref)))).toEqual([]);
    // The record chosen is the first one offered, not td-1001.
    expect(screen.getByTestId('slides-section-preview').textContent).not.toContain(data.deliverables.find((d) => d.id === HERO_DELIVERABLE_ID)!.ref);
  });
  it('an address that names a hidden record says so', () => {
    window.location.hash = `#scope=deliverable:${HERO_DELIVERABLE_ID}`;
    const switches = exceptPortfolios('slides', ['pf-ccr']);
    live(<SlidesScreen />, mountStore(switches), switches);
    expect(screen.getByTestId('builder-problem').textContent).toBe('Slides about that record are not available here.');
  });
});

describe('npm run slides', () => {
  const root = path.resolve(__dirname, '../..');
  /** Runs the command with some slides hidden in the sample profile (a stand-in for a build that hides them). */
  function run(hidden: string[], args: string[]) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'slides-'));
    const wrapper = path.join(dir, 'run.mjs');
    const loader = path.join(root, 'scripts', 'ts-loader.mjs').replaceAll('\\', '/');
    const script = path.join(root, 'scripts', 'slides.mjs').replaceAll('\\', '/');
    writeFileSync(
      wrapper,
      [
        `import { registerTsLoader } from 'file:///${loader.replace(/^\//, '')}';`,
        `registerTsLoader(${JSON.stringify(root)}, (m) => { console.error(m); process.exit(1); });`,
        `const { SECTION_SWITCHES } = await import('@/lib/config/section-switches');`,
        `for (const id of ${JSON.stringify(hidden)}) SECTION_SWITCHES.sample[id] = { state: 'off' };`,
        `await import('file:///${script.replace(/^\//, '')}');`,
      ].join('\n'),
    );
    try {
      const out = execFileSync(process.execPath, [wrapper, ...args, '--out', path.join(dir, 'out')], { cwd: root, stdio: 'pipe', env: { ...process.env, NEXT_PUBLIC_SECTIONS_PROFILE: '' } });
      return { code: 0, text: String(out) };
    } catch (e) {
      const err = e as { status?: number; stderr?: Buffer; stdout?: Buffer };
      return { code: err.status ?? 1, text: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    }
  }
  const scope = ['--scope', `deliverable:${HERO_DELIVERABLE_ID}`];
  it('says when --kinds drops a hidden kind, and refuses a single hidden kind', () => {
    const some = run(['slide.td-verdict'], [...scope, '--kinds', 'td-verdict,td-plan']);
    expect(some.code, some.text).toBe(0);
    expect(some.text).toContain('1 slide was left out.');
    const one = run(['slide.td-verdict'], [...scope, '--kinds', 'td-verdict']);
    expect(one.code).toBe(1);
    expect(one.text).toContain('the slide "td-verdict" is not available for that scope in this build, so nothing was written.');
  });
  it('refuses a pack with no content left', () => {
    const kinds = ['td-verdict', 'td-readiness', 'td-outcomes', 'td-findings', 'td-plan', 'td-raid', 'td-pdlc', 'td-pod', 'td-jira-map', 'td-status', 'decisions'].map((k) => `slide.${k}`);
    const r = run(kinds, scope);
    expect(r.code).toBe(1);
    expect(r.text).toContain('every slide with content in the pack "deliverable" is left out of this build, so nothing was written.');
  });
});

describe('a narrowed slide', () => {
  const portfolio: SlideScope = { kind: 'portfolio' };
  const one = (switches: SwitchTable, kind: Parameters<typeof buildSlides>[1][number]) => {
    const slides = buildSlides(portfolio, [kind], ctxOf(mountStore(switches), 'all'));
    expect(slides.length).toBeGreaterThan(0);
    return JSON.stringify(slides);
  };
  const slipped = (json: string) => /(\d+) forecast to slip/.exec(json)?.[1];
  it('names what it leaves out, and never calls itself the whole portfolio', () => {
    const json = one(exceptPortfolios('slide.portfolio-headline', ['pf-ccr']), 'portfolio-headline');
    expect(json).toContain('leaving out Counterparty');
    expect(json).not.toContain('The whole portfolio');
    // With everything on it is as before.
    expect(one(ALL_ON, 'portfolio-headline')).toContain('The whole portfolio');
    expect(one(ALL_ON, 'portfolio-headline')).not.toContain('leaving out');
  });
  it('keeps the forecasts of the whole book: knock-on from a left-out portfolio still shows', () => {
    const risks = (json: string) => /(\d+) regulatory risks?/.exec(json)?.[1];
    const on = one(ALL_ON, 'portfolio-quarter');
    expect(slipped(on)).toBe('1'); // TD-1016, in pf-rdp
    expect(risks(on)).toBe('1'); // TD-1001's milestone, pushed by dep-01 from TD-1016
    const json = one(exceptPortfolios('plan.dependencies', ['pf-rdp']), 'portfolio-quarter');
    expect(json).toContain('leaving out Risk Data Platforms');
    expect(slipped(json)).toBe('0'); // TD-1016 is left out, and said to be
    expect(risks(json)).toBe('1');
    expect(json).toContain('knock-on from TD-1016');
  });
  it('leaves out the rows of the portfolio, and says so', () => {
    const json = one(exceptPortfolios('plan.dependencies', ['pf-ccr']), 'portfolio-quarter');
    expect(json).toContain('leaving out Counterparty');
    expect(json).not.toContain('TD-1001');
  });
  it('the contents slide of a pack says what its slides leave out', () => {
    const pack = (s: SwitchTable) => JSON.stringify(buildPack('portfolio', portfolio, {}, ctxOf(mountStore(s), 'all')).find((x) => x.kind === 'contents'));
    expect(pack(exceptPortfolios('slide.portfolio-headline', ['pf-ccr']))).toContain('Leaves out: Counterparty');
    expect(pack(ALL_ON)).not.toContain('Leaves out');
  });
  it('the cover of a pack says when some of its slides leave a part out', () => {
    const cover = (s: SwitchTable) => buildPack('portfolio', portfolio, {}, ctxOf(mountStore(s), 'all')).find((x) => x.kind === 'cover')!;
    expect(cover(exceptPortfolios('slide.portfolio-headline', ['pf-ccr'])).subtitle).toContain('some slides leave out Counterparty');
    expect(cover(ALL_ON).subtitle).toBe('Portfolio pack');
  });
});

describe('a slide built from a draft that a narrowed run wrote', () => {
  // Review 32.3, round three, MF-A: agents.run on except pf-ccr, everything else on, scope All.
  const switches = exceptPortfolios('agents.run', ['pf-ccr']);
  const portfolio: SlideScope = { kind: 'portfolio' };
  const briefed = (s: SwitchTable) => {
    const m = mountStore(s);
    expect(m.actions.startAgentRun('executive-briefing', { kind: 'portfolio' }).ok).toBe(true);
    return m;
  };
  it('the executive brief carries what the run left out, and its title says so', () => {
    const brief = briefed(switches).store.getState().drafts.at(-1)!;
    expect(brief.leftOut).toEqual(['Counterparty & Credit Risk']);
    expect(brief.title).toMatch(/^Executive brief: the portfolios in view, leaving out Counterparty & Credit Risk, /);
    const whole = briefed(ALL_ON).store.getState().drafts.at(-1)!;
    expect(whole.leftOut).toBeUndefined();
    expect(whole.title).toMatch(/^Executive brief: the portfolio, /);
  });
  it('a programme brief from the narrowed console says so in its title too', () => {
    const m = mountStore(switches);
    const pm = programmeOf(m, 'pf-mrc');
    expect(m.actions.startAgentRun('executive-briefing', { kind: 'programme', pmNodeId: pm }).ok).toBe(true);
    const brief = m.store.getState().drafts.at(-1)!;
    expect(brief.leftOut).toEqual(['Counterparty & Credit Risk']);
    expect(brief.title).toMatch(/ \(leaving out Counterparty & Credit Risk\)$/);
  });
  it('the portfolio-brief slide built from it is not called the whole portfolio', () => {
    const slide = buildSlides(portfolio, ['portfolio-brief'], ctxOf(briefed(switches), 'all'))[0]!;
    expect(slide.title).toBe('Executive brief (scripted agent draft)');
    expect(slide.subtitle).toBe('The portfolios in view, leaving out Counterparty & Credit Risk');
    const whole = buildSlides(portfolio, ['portfolio-brief'], ctxOf(briefed(ALL_ON), 'all'))[0]!;
    expect(whole.subtitle).toBe('The whole portfolio');
  });
  it('names it once when the slide\'s own entry leaves out the same portfolio', () => {
    const both = exceptPortfolios('slide.portfolio-brief', ['pf-ccr'], switches);
    const slide = buildSlides(portfolio, ['portfolio-brief'], ctxOf(briefed(both), 'all'))[0]!;
    expect(slide.subtitle).toBe('The portfolios in view, leaving out Counterparty & Credit Risk');
  });
  it('the cover and contents of the portfolio pack say so', () => {
    const slides = buildPack('portfolio', portfolio, {}, ctxOf(briefed(switches), 'all'));
    expect(slides.find((x) => x.kind === 'cover')!.subtitle).toContain('some slides leave out Counterparty & Credit Risk');
    expect(JSON.stringify(slides.find((x) => x.kind === 'contents'))).toContain('Leaves out: Counterparty & Credit Risk');
    const whole = buildPack('portfolio', portfolio, {}, ctxOf(briefed(ALL_ON), 'all'));
    expect(whole.find((x) => x.kind === 'cover')!.subtitle).toBe('Portfolio pack');
  });
  it('a weekly status slide says what its draft left out (a deliverable run reads the whole book, so it leaves out nothing)', () => {
    const scope: SlideScope = { kind: 'deliverable', deliverableId: HERO_DELIVERABLE_ID };
    const m = mountStore(switches);
    expect(m.actions.startAgentRun('status-reporting', scope).ok).toBe(true);
    const ctx = ctxOf(m, 'all');
    expect(ctx.drafts.at(-1)!.leftOut).toBeUndefined();
    expect(buildSlides(scope, ['td-status'], ctx)[0]!.subtitle).not.toContain('leaving out');
    // A status draft that does leave something out (a stored one, or a future route) is named on its slide.
    const narrowed = { ...ctx, drafts: ctx.drafts.map((d) => (d.kind === 'weekly-status' ? { ...d, leftOut: ['Risk Data Platforms'] } : d)) };
    expect(buildSlides(scope, ['td-status'], narrowed)[0]!.subtitle).toMatch(/ · leaving out Risk Data Platforms$/);
  });
});

describe('the plan a narrowed slide reads', () => {
  // Review 32.3, round three, m-C: forecasts and knock-on come from the whole book, rows from the narrowed one.
  it('has the forecasts of the whole book, and knock-on rows only for the deliverables it shows', () => {
    const portfolio: SlideScope = { kind: 'portfolio' };
    const ctx = ctxOf(mountStore(exceptPortfolios('plan.dependencies', ['pf-rdp'])), 'all');
    const narrowed = ctx.gate.contextFor('portfolio-quarter', portfolio, ctx);
    expect(narrowed).not.toBe(ctx);
    expect(narrowed.data.deliverables.some((d) => d.id === 'td-1016')).toBe(false);
    const env = slideEnv(narrowed);
    const whole = computePlanExtras(ctx.data, ctx.clock);
    // TD-1016 is in pf-rdp: only the whole book forecasts it.
    expect(computePlanExtras(narrowed.data, ctx.clock).forecasts.has('td-1016')).toBe(false);
    expect(env.forecasts.get('td-1016')).toEqual(whole.forecasts.get('td-1016'));
    expect(env.forecasts.size).toBe(whole.forecasts.size);
    const shown = new Set(narrowed.data.deliverables.map((d) => d.id));
    expect(env.knockOn.length).toBeGreaterThan(0);
    expect(env.knockOn.every((k) => shown.has(k.receiverId))).toBe(true);
    expect(env.knockOn).toEqual(whole.knockOn.filter((k) => shown.has(k.receiverId)));
  });
});

describe('a programme brief on the portfolio-brief slide is labelled as one (decision 19)', () => {
  const portfolio: SlideScope = { kind: 'portfolio' };
  const programmeBriefed = (s: SwitchTable) => {
    const m = mountStore(s);
    const pm = programmeOf(m, 'pf-mrc');
    expect(m.actions.startAgentRun('executive-briefing', { kind: 'programme', pmNodeId: pm }).ok).toBe(true);
    const node = m.store.getState().data.pmNodes.find((n) => n.id === pm)!;
    return { m, name: `${node.ref} ${node.title}` };
  };
  const portfolioBriefed = (s: SwitchTable) => {
    const m = mountStore(s);
    expect(m.actions.startAgentRun('executive-briefing', { kind: 'portfolio' }).ok).toBe(true);
    return m;
  };
  const NARROWED = exceptPortfolios('agents.run', ['pf-ccr']);

  it('with everything on, the slide names the programme and is not the whole portfolio', () => {
    const { m, name } = programmeBriefed(ALL_ON);
    const slide = buildSlides(portfolio, ['portfolio-brief'], ctxOf(m, 'all'))[0]!;
    expect(slide.subtitle).toBe(`Programme brief: ${name}`);
    expect(JSON.stringify(slide)).not.toContain('The whole portfolio');
  });
  it('the pack cover and contents say the brief is a programme brief, and the other slides stay whole-portfolio', () => {
    const { m, name } = programmeBriefed(ALL_ON);
    const slides = buildPack('portfolio', portfolio, {}, ctxOf(m, 'all'));
    expect(slides.find((x) => x.kind === 'cover')!.subtitle).toBe(`Portfolio pack · the executive brief is a programme brief, ${name}`);
    expect(JSON.stringify(slides.find((x) => x.kind === 'contents'))).toContain(`The executive brief is a programme brief: ${name}. It is not a brief of the whole portfolio.`);
    expect(slides.find((x) => x.kind === 'portfolio-headline')!.subtitle).toBe('The whole portfolio');
  });
  it('narrowed, the label and the "leaving out" note combine on the slide, the cover and the contents', () => {
    const { m, name } = programmeBriefed(NARROWED);
    const ctx = ctxOf(m, 'all');
    expect(buildSlides(portfolio, ['portfolio-brief'], ctx)[0]!.subtitle).toBe(`Programme brief: ${name}, leaving out Counterparty & Credit Risk`);
    const slides = buildPack('portfolio', portfolio, {}, ctx);
    const coverText = slides.find((x) => x.kind === 'cover')!.subtitle;
    expect(coverText).toContain('the executive brief is a programme brief,');
    expect(coverText).toContain('some slides leave out Counterparty & Credit Risk');
    const contents = JSON.stringify(slides.find((x) => x.kind === 'contents'));
    expect(contents).toContain('The executive brief is a programme brief');
    expect(contents).toContain('Leaves out: Counterparty & Credit Risk');
  });
  it('the narrowed note is not repeated when the slide\'s own entry leaves out the same portfolio', () => {
    const { m, name } = programmeBriefed(exceptPortfolios('slide.portfolio-brief', ['pf-ccr'], NARROWED));
    expect(buildSlides(portfolio, ['portfolio-brief'], ctxOf(m, 'all'))[0]!.subtitle).toBe(`Programme brief: ${name}, leaving out Counterparty & Credit Risk`);
  });
  it('a portfolio brief still reads as today, with everything on and narrowed', () => {
    const whole = buildSlides(portfolio, ['portfolio-brief'], ctxOf(portfolioBriefed(ALL_ON), 'all'))[0]!;
    expect(whole.subtitle).toBe('The whole portfolio');
    const narrowed = buildSlides(portfolio, ['portfolio-brief'], ctxOf(portfolioBriefed(NARROWED), 'all'))[0]!;
    expect(narrowed.subtitle).toBe('The portfolios in view, leaving out Counterparty & Credit Risk');
    const cover = buildPack('portfolio', portfolio, {}, ctxOf(portfolioBriefed(ALL_ON), 'all')).find((x) => x.kind === 'cover')!;
    expect(cover.subtitle).toBe('Portfolio pack');
  });
  it('the label reaches the .pptx and the HTML preview', async () => {
    const { m, name } = programmeBriefed(ALL_ON);
    const deck = buildPackDeck('portfolio', portfolio, {}, ctxOf(m, 'all'));
    const zip = await JSZip.loadAsync(await renderPptx(deck, PptxGenJS));
    const slideXml = await Promise.all(Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f)).map((f) => zip.file(f)!.async('string')));
    const esc = (s: string) => s.replace(/&/g, '&amp;');
    expect(slideXml.some((x) => x.includes(esc(`Programme brief: ${name}`)))).toBe(true);
    expect(slideXml.some((x) => x.includes(esc(`the executive brief is a programme brief, ${name}`)))).toBe(true);
    const brief = deck.slides.find((x) => x.kind === 'portfolio-brief')!;
    const { container } = render(<SlidePreview spec={brief} footer={deck.footer} number={1} />);
    expect(container.textContent).toContain(`Programme brief: ${name}`);
    expect(container.textContent).not.toContain('The whole portfolio');
  });
});

describe('decision 19 after review: the label travels with the draft, and a brief out of view is not shown', () => {
  const portfolio: SlideScope = { kind: 'portfolio' };
  const brief = (m: Mounted, pmNodeId?: string) => expect(m.actions.startAgentRun('executive-briefing', pmNodeId ? { kind: 'programme', pmNodeId } : { kind: 'portfolio' }).ok).toBe(true);
  const slideOf = (m: Mounted) => buildSlides(portfolio, ['portfolio-brief'], ctxOf(m, 'all'))[0]!;
  const MRC = 'Market Risk & Capital';
  const hideMrc = exceptPortfolios('slide.portfolio-brief', ['pf-mrc']);

  it('the draft stores the programme, its label and level, and the portfolios it draws on', () => {
    const m = mountStore(ALL_ON);
    brief(m, 'pm-frtb');
    const d = m.store.getState().drafts.at(-1)!;
    expect(d.subject).toEqual({ id: 'pm-frtb', label: 'PG-FRTB FRTB Capital Delivery', level: 'programme' });
    expect(d.covers).toEqual([MRC]);
  });
  it('the reviewer\'s case: the slide leaves out the programme\'s portfolio, so no brief is in view', () => {
    const m = mountStore(hideMrc);
    brief(m, 'pm-frtb');
    const slide = slideOf(m);
    expect(slide.title).toBe('Executive brief: none in view');
    expect(slide.subtitle).toBe(`The portfolios in view, leaving out ${MRC}`);
    expect(JSON.stringify(slide)).toContain(MRC);
    expect(JSON.stringify(slide)).not.toContain('PG-FRTB');
    const cover = buildPack('portfolio', portfolio, {}, ctxOf(m, 'all')).find((x) => x.kind === 'cover')!;
    expect(cover.subtitle).not.toContain('programme brief');
  });
  it('an older brief that is in view is used instead of a newer one that is not', () => {
    const m = mountStore(hideMrc);
    brief(m, 'pm-ccr');
    brief(m, 'pm-frtb');
    const slide = slideOf(m);
    expect(slide.subtitle).toMatch(/^Programme brief: PG-CCR Counterparty Credit Risk Modernisation, leaving out Market Risk & Capital$/);
    const slides = buildPack('portfolio', portfolio, {}, ctxOf(m, 'all'));
    expect(slides.find((x) => x.kind === 'cover')!.subtitle).toContain('programme brief, PG-CCR');
    expect(JSON.stringify(slides.find((x) => x.kind === 'contents'))).toContain('PG-CCR');
  });
  it('a portfolio brief that draws on a portfolio the slide leaves out is not shown either', () => {
    const m = mountStore(hideMrc);
    brief(m);
    expect(slideOf(m).title).toBe('Executive brief: none in view');
  });
  it('the latest brief wins, whichever kind it is', () => {
    const m = mountStore(ALL_ON);
    brief(m, 'pm-frtb');
    brief(m);
    expect(slideOf(m).subtitle).toBe('The whole portfolio');
    brief(m, 'pm-frtb');
    expect(slideOf(m).subtitle).toBe('Programme brief: PG-FRTB FRTB Capital Delivery');
  });
  it('a programme nested under an initiative is named by its own ref and title', () => {
    const m = mountStore(ALL_ON);
    brief(m, 'pm-ledger');
    expect(m.store.getState().drafts.at(-1)!.subject!.id).toBe('pm-ledger');
    expect(slideOf(m).subtitle).toBe('Programme brief: PG-LEDGER Finance Ledger Consolidation');
  });
  it('the speaker notes and the cover body say it is a programme brief', () => {
    const m = mountStore(ALL_ON);
    brief(m, 'pm-frtb');
    expect(slideOf(m).notes ?? JSON.stringify(slideOf(m))).toContain('a programme brief for PG-FRTB FRTB Capital Delivery, not the whole portfolio');
    const cover = buildPack('portfolio', portfolio, {}, ctxOf(m, 'all')).find((x) => x.kind === 'cover')!;
    expect(JSON.stringify(cover)).not.toContain('The whole portfolio');
    expect(JSON.stringify(cover)).toContain('executive brief for PG-FRTB FRTB Capital Delivery only');
  });
});
