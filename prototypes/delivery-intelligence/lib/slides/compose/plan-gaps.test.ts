import { describe, expect, it } from 'vitest';
import { computeAll } from '@/lib/engine';
import { baseline, change, CLOCK, deliverable, dependency } from '@/lib/engine/test-fixtures';
import type { SlideKind, SlideScope } from '../types';
import { buildSlides } from './packs';

/** td-1 is dated; td-2 provides to it late with no need-by date; td-3 has no planned dates at all. */
function book() {
  return change(baseline(), (d) => {
    d.deliverables.push(deliverable({ id: 'td-2', ref: 'TD-2', epicKeys: [] }), deliverable({ id: 'td-3', ref: 'TD-3', epicKeys: [], plannedStart: null, plannedEnd: null }));
    d.dependencies.push(dependency('dep-1', 'td-2', 'td-1', { status: 'late', needBy: null, committed: null }));
  });
}

function slide(data: ReturnType<typeof book>, scope: SlideScope, kind: SlideKind) {
  const ctx = { data, result: computeAll(data, CLOCK), clock: CLOCK };
  return buildSlides(scope, [kind], ctx)[0]!;
}
const kpis = (s: ReturnType<typeof slide>) => JSON.stringify(s.blocks);

describe('late inputs with no need-by date (S5)', () => {
  it('counts them on the node plan slide', () => {
    const s = slide(book(), { kind: 'pm-node', pmNodeId: 'pm-1' }, 'node-plan');
    expect(kpis(s)).toContain('{"label":"Late inputs","value":"1"');
    expect(s.title).toContain('1 late input');
  });

  it('names the deliverables left off the node plan slide for want of dates', () => {
    const s = slide(book(), { kind: 'pm-node', pmNodeId: 'pm-1' }, 'node-plan');
    expect(JSON.stringify(s)).toContain('TD-3');
    expect(JSON.stringify(s.notes ?? s)).toMatch(/No complete schedule for TD-3/);
  });

  it('counts them on the quarter slide', () => {
    const s = slide(book(), { kind: 'portfolio' }, 'portfolio-quarter');
    expect(kpis(s)).toContain('{"label":"Late or blocked inputs","value":"1"');
  });

  it('says Unknown, not None, for the knock-on end of a deliverable whose inbound dependency has no need-by date', () => {
    const data = change(book(), (d) => void (d.dependencies[0]!.status = 'on-track'));
    const s = slide(data, { kind: 'deliverable', deliverableId: 'td-1' }, 'td-plan');
    expect(kpis(s)).toContain('"label":"With knock-on","value":"Unknown"');
    expect(kpis(s)).toContain('Need-by date not recorded');
  });
});
