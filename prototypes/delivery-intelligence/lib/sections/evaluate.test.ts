import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Switch, SwitchTable } from '@/lib/config/section-switches';
import { evaluateSection, type SectionView } from './evaluate';
import type { SectionId } from '@/lib/config/sections';

const ON: Switch = { state: 'on', except: [] };
const OFF: Switch = { state: 'off' };
const PREVIEW: Switch = { state: 'preview' };
const except = (...p: string[]): Switch => ({ state: 'on', except: p });
const chosen = (...p: string[]): Switch => ({ state: 'chosen', portfolios: p });

const USER = { previews: false };
const TESTER = { previews: true };

function ev(id: SectionId, switches: SwitchTable, scope: string[], opts: { viewer?: { previews: boolean }; unassigned?: boolean } = {}): SectionView {
  return evaluateSection(id, switches, opts.viewer ?? USER, scope, opts.unassigned ?? false);
}
const ids = (s: ReadonlySet<string>) => [...s].sort();

describe('S02 a screen that is off', () => {
  it('is hidden with reason off, even for a viewer who sees previews', () => {
    const v = ev('global', { global: OFF }, ['A'], { viewer: TESTER });
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('off');
    expect(v.included.size).toBe(0);
  });
});

describe('S03 a screen on and one part off', () => {
  const sw: SwitchTable = { global: ON, 'global.map': OFF, 'global.list': ON };
  it('shows the screen and the list and hides the map', () => {
    expect(ev('global', sw, ['A']).visible).toBe(true);
    expect(ev('global.map', sw, ['A']).visible).toBe(false);
    expect(ev('global.list', sw, ['A']).visible).toBe(true);
  });
});

describe('S04 a part on under a screen that is off', () => {
  it('is hidden with reason parent', () => {
    const v = ev('global.map', { global: OFF, 'global.map': ON }, ['A']);
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('parent');
  });
});

describe('S05 a part on except for A, scope A', () => {
  const sw: SwitchTable = { global: ON, 'global.map': except('A') };
  it('hides the map as not-for-portfolio and keeps the screen', () => {
    const map = ev('global.map', sw, ['A']);
    expect(map.visible).toBe(false);
    expect(map.reason).toBe('not-for-portfolio');
    expect(ev('global', sw, ['A']).visible).toBe(true);
  });
});

describe('S06 a part on except for A, scope A and B', () => {
  it('shows the map for B and leaves out A', () => {
    const v = ev('global.map', { global: ON, 'global.map': except('A') }, ['A', 'B']);
    expect(v.visible).toBe(true);
    expect(ids(v.included)).toEqual(['B']);
    expect(ids(v.leftOut)).toEqual(['A']);
  });
});

describe('S07 a screen chosen for A, scope B', () => {
  it('is hidden', () => {
    const v = ev('plan', { plan: chosen('A') }, ['B']);
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('not-for-portfolio');
  });
});

describe('S08 a screen chosen for A, scope A, B and C', () => {
  it('includes A and leaves out B and C', () => {
    const v = ev('plan', { plan: chosen('A') }, ['A', 'B', 'C']);
    expect(v.visible).toBe(true);
    expect(ids(v.included)).toEqual(['A']);
    expect(ids(v.leftOut)).toEqual(['B', 'C']);
  });
});

describe('S09 a screen in preview', () => {
  it('is hidden for an ordinary viewer and visible, marked preview, for a previewer', () => {
    const sw: SwitchTable = { plan: PREVIEW };
    const ordinary = ev('plan', sw, ['A']);
    expect(ordinary.visible).toBe(false);
    expect(ordinary.preview).toBe(false);
    const tester = ev('plan', sw, ['A'], { viewer: TESTER });
    expect(tester.visible).toBe(true);
    expect(tester.preview).toBe(true);
    expect(tester.reason).toBe('preview');
    expect(ids(tester.included)).toEqual(['A']);
  });

  it('marks a part preview when only its screen is in preview', () => {
    const v = ev('plan.totals', { plan: PREVIEW, 'plan.totals': ON }, ['A'], { viewer: TESTER });
    expect(v.visible).toBe(true);
    expect(v.preview).toBe(true);
  });
});

describe('S10 the sets of a slide and the section it needs do not meet', () => {
  it('hides the slide with reason needs', () => {
    const sw: SwitchTable = { plan: except('A'), slides: ON, 'slide.portfolio-quarter': chosen('A') };
    const slide = ev('slide.portfolio-quarter', sw, ['A', 'B']);
    expect(slide.visible).toBe(false);
    expect(slide.reason).toBe('needs');
    expect(ids(ev('plan', sw, ['A', 'B']).included)).toEqual(['B']);
  });
});

describe('S11 lifecycle off', () => {
  const sw: SwitchTable = { lifecycle: OFF, slides: ON, 'slide.portfolio-stages': ON, 'slide.td-pdlc': ON, 'portfolio.stages': ON };
  it.each(['portfolio.stages', 'slide.portfolio-stages', 'slide.td-pdlc'] as const)('hides %s with reason needs', (id) => {
    const v = ev(id, sw, ['A']);
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('needs');
  });
});

describe('S12 deliverables in no portfolio', () => {
  it('are left out by a chosen switch and included by on', () => {
    const left = ev('plan', { plan: chosen('A') }, ['A', 'B'], { unassigned: true });
    expect(left.visible).toBe(true);
    expect(left.includesUnassigned).toBe(false);
    const incl = ev('plan', { plan: ON }, ['A', 'B'], { unassigned: true });
    expect(incl.includesUnassigned).toBe(true);
  });

  it('are included by preview only for a previewer', () => {
    const sw: SwitchTable = { plan: PREVIEW };
    expect(ev('plan', sw, ['A'], { unassigned: true, viewer: TESTER }).includesUnassigned).toBe(true);
    expect(ev('plan', sw, ['A'], { unassigned: true }).visible).toBe(false);
  });

  it('are narrowed by a parent that leaves them out', () => {
    const v = ev('plan.totals', { plan: chosen('A'), 'plan.totals': ON }, ['A'], { unassigned: true });
    expect(v.visible).toBe(true);
    expect(v.includesUnassigned).toBe(false);
  });

  it('can keep a part visible on their own when nothing else is included', () => {
    const v = ev('plan', { plan: except('A') }, ['A'], { unassigned: true });
    expect(v.visible).toBe(true);
    expect(v.included.size).toBe(0);
    expect(v.includesUnassigned).toBe(true);
  });
});

describe('S13 a scope with no portfolio at all', () => {
  it('shows a screen that is on', () => {
    expect(ev('plan', { plan: ON }, []).visible).toBe(true);
  });
});

describe('S14 an entry with no switch', () => {
  it('is off', () => {
    const v = ev('plan', {}, ['A'], { viewer: TESTER });
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('off');
  });
});

describe('S18 a chosen list that is empty', () => {
  it('is hidden for everyone', () => {
    for (const viewer of [USER, TESTER]) {
      const v = ev('plan', { plan: chosen() }, ['A'], { viewer });
      expect(v.visible).toBe(false);
      expect(v.reason).toBe('off');
    }
    expect(ev('plan', { plan: chosen() }, [], { viewer: TESTER }).visible).toBe(false);
  });
});

describe('S20 an empty scope', () => {
  const cases: Array<[string, Switch, boolean, boolean]> = [
    ['on', ON, false, true],
    ['on except A', except('A'), false, true],
    ['off', OFF, true, false],
    ['chosen A', chosen('A'), true, false],
    ['preview, ordinary viewer', PREVIEW, false, false],
    ['preview, previewer', PREVIEW, true, true],
  ];
  it.each(cases)('%s', (_name, sw, previews, visible) => {
    expect(ev('plan', { plan: sw }, [], { viewer: { previews } }).visible).toBe(visible);
  });
});

describe('S21 a fixed slide', () => {
  it('copies its parent, slides, each time', () => {
    const off = ev('slide.cover', { slides: OFF }, ['A']);
    expect(off.visible).toBe(false);
    expect(off.reason).toBe('parent');
    expect(ev('slide.cover', { slides: ON }, ['A']).visible).toBe(true);
    expect(ev('slide.cover', { slides: PREVIEW }, ['A']).visible).toBe(false);
    const preview = ev('slide.cover', { slides: PREVIEW }, ['A'], { viewer: TESTER });
    expect(preview.visible).toBe(true);
    expect(preview.preview).toBe(true);
    expect(ids(ev('slide.cover', { slides: chosen('A') }, ['A', 'B']).included)).toEqual(['A']);
  });
});

describe('S19 an agent under a screen in preview', () => {
  it('does not run for an ordinary viewer (the section is hidden) and may for a previewer', () => {
    const sw: SwitchTable = { agents: PREVIEW, 'agent.raid-quality': ON };
    const ordinary = ev('agent.raid-quality', sw, ['A']);
    expect(ordinary.visible).toBe(false);
    expect(ordinary.reason).toBe('parent');
    const tester = ev('agent.raid-quality', sw, ['A'], { viewer: TESTER });
    expect(tester.visible).toBe(true);
    expect(tester.preview).toBe(true);
  });
});

describe('always entries', () => {
  it('are visible with the whole scope whatever the table says', () => {
    for (const id of ['portfolio', 'approvals'] as const) {
      const v = ev(id, {}, ['A', 'B'], { unassigned: true });
      expect(v.visible).toBe(true);
      expect(ids(v.included)).toEqual(['A', 'B']);
      expect(v.includesUnassigned).toBe(true);
      expect(v.leftOut.size).toBe(0);
    }
  });
});

describe('reasons', () => {
  it('name the entry itself before its parent and its parent before its needs', () => {
    expect(ev('workflow.agents', { workflow: OFF, agents: OFF, 'workflow.agents': OFF }, ['A']).reason).toBe('off');
    expect(ev('workflow.agents', { workflow: OFF, agents: OFF, 'workflow.agents': ON }, ['A']).reason).toBe('parent');
    expect(ev('workflow.agents', { workflow: ON, agents: OFF, 'workflow.agents': ON }, ['A']).reason).toBe('needs');
  });

  it('keeps a part hidden when a need is hidden (status report needs its agent)', () => {
    const sw: SwitchTable = { deliverable: ON, 'deliverable.status-report': ON, agents: ON, 'agent.status-reporting': OFF };
    expect(ev('deliverable.status-report', sw, ['A']).reason).toBe('needs');
  });
});

describe('the scope argument', () => {
  it('is a list or a set of portfolio ids, and never a plain string', () => {
    type Scope = Parameters<typeof evaluateSection>[3];
    expectTypeOf<readonly string[]>().toExtend<Scope>();
    expectTypeOf<ReadonlySet<string>>().toExtend<Scope>();
    expectTypeOf<string>().not.toExtend<Scope>();
    // @ts-expect-error a string would be read letter by letter
    evaluateSection('plan', { plan: ON }, USER, 'pf-ccr', false);
  });

  it('accepts a set as well as a list', () => {
    expect(evaluateSection('plan', { plan: ON }, USER, new Set(['A']), false).visible).toBe(true);
  });
});

describe('a part in an empty scope', () => {
  it('is visible when it and its screen are on, and hidden when either is not', () => {
    expect(ev('plan.totals', { plan: ON, 'plan.totals': ON }, []).visible).toBe(true);
    expect(ev('plan.totals', { plan: ON, 'plan.totals': chosen('A') }, []).visible).toBe(false);
    expect(ev('plan.totals', { plan: chosen('A'), 'plan.totals': ON }, []).visible).toBe(false);
    expect(ev('plan.totals', { plan: OFF, 'plan.totals': ON }, []).reason).toBe('parent');
  });

  it('follows a previewed screen only for a previewer', () => {
    const sw: SwitchTable = { plan: PREVIEW, 'plan.totals': ON };
    expect(ev('plan.totals', sw, []).visible).toBe(false);
    const v = ev('plan.totals', sw, [], { viewer: TESTER });
    expect(v.visible).toBe(true);
    expect(v.preview).toBe(true);
  });
});

describe('a part that has only the unassigned deliverables', () => {
  it('is visible with nothing included and the unassigned flag set', () => {
    const v = ev('plan.totals', { plan: except('A'), 'plan.totals': ON }, ['A'], { unassigned: true });
    expect(v.visible).toBe(true);
    expect(v.included.size).toBe(0);
    expect(ids(v.leftOut)).toEqual(['A']);
    expect(v.includesUnassigned).toBe(true);
  });

  it('is hidden when its parent leaves them out as well', () => {
    const v = ev('plan.totals', { plan: chosen('B'), 'plan.totals': except('A') }, ['A'], { unassigned: true });
    expect(v.visible).toBe(false);
  });

  it('is hidden when a need leaves them out', () => {
    const sw: SwitchTable = { deliverable: except('A'), 'deliverable.status-report': except('A'), agents: ON, 'agent.status-reporting': chosen('A') };
    const v = ev('deliverable.status-report', sw, ['A'], { unassigned: true });
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('needs');
  });
});

describe('a hidden need in an empty scope', () => {
  it('hides the part with reason needs', () => {
    const sw: SwitchTable = { workflow: ON, 'workflow.agents': ON, agents: OFF };
    const v = ev('workflow.agents', sw, []);
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('needs');
  });

  it('does not hide it when the need is on', () => {
    expect(ev('workflow.agents', { workflow: ON, 'workflow.agents': ON, agents: ON }, []).visible).toBe(true);
  });
});

describe('a hidden view', () => {
  it('leaves out the whole scope and includes nothing', () => {
    const v = ev('plan', { plan: OFF }, ['A', 'B'], { unassigned: true });
    expect(ids(v.leftOut)).toEqual(['A', 'B']);
    expect(v.included.size).toBe(0);
    expect(v.includesUnassigned).toBe(false);
    expect(v.preview).toBe(false);
  });

  it('does so when the cause is a parent or a need as well', () => {
    expect(ids(ev('global.map', { global: OFF, 'global.map': ON }, ['A', 'B']).leftOut)).toEqual(['A', 'B']);
    expect(ids(ev('workflow.agents', { workflow: ON, 'workflow.agents': ON, agents: OFF }, ['A']).leftOut)).toEqual(['A']);
  });
});

describe('the reason when the sets do not meet', () => {
  const both: SwitchTable = { deliverable: chosen('A'), 'deliverable.status-report': ON, agents: ON, 'agent.status-reporting': chosen('B') };

  it('names the parent first when the parent leaves nothing', () => {
    const sw: SwitchTable = { ...both, 'deliverable.status-report': chosen('B') };
    const v = ev('deliverable.status-report', sw, ['A', 'B']);
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('parent');
  });

  it('names the parent, not the need, when both leave nothing', () => {
    // own {C}: the parent {A} and the need {B} each leave nothing
    const sw: SwitchTable = { ...both, 'deliverable.status-report': chosen('C') };
    expect(ev('deliverable.status-report', sw, ['A', 'B', 'C']).reason).toBe('parent');
  });

  it('names the need when the parent leaves something and the need then leaves nothing', () => {
    // own {A, B}, parent {A} leaves {A}, the need {B} then leaves nothing
    const sw: SwitchTable = { ...both, 'deliverable.status-report': chosen('A', 'B') };
    expect(ev('deliverable.status-report', sw, ['A', 'B']).reason).toBe('needs');
  });

  it('names the need when the parent still leaves something', () => {
    const v = ev('deliverable.status-report', both, ['A', 'B']);
    expect(v.visible).toBe(false);
    expect(v.reason).toBe('needs');
  });
});
