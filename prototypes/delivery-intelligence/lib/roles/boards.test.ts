import { describe, expect, it } from 'vitest';
import { CORE_ROLES } from '@/lib/config/pdlc';
import { createDemoStore } from '@/lib/store/store';
import { buildRoleBoards, forPerson, seatGapCount, seatGaps } from './boards';

const state = createDemoStore().getState();
const boards = buildRoleBoards(state.data, state.results);

describe('seat gaps', () => {
  it('count each deliverable once, so an empty seat that also trips R16 is one gap, not two', () => {
    for (const r of CORE_ROLES) {
      const distinct = new Set(boards[r].gaps.map((g) => g.deliverableId)).size;
      expect(seatGapCount(boards[r]), r).toBe(distinct);
    }
  });

  it('the sample data has a seat listed twice (empty and late), which the count folds into one', () => {
    const doubled = CORE_ROLES.find((r) => {
      const { empty } = seatGaps(boards[r]);
      return boards[r].gaps.some((g) => g.kind === 'late' && empty.includes(g.ref));
    });
    expect(doubled, 'a role whose empty seat also raises the late-joiner finding').toBeDefined();
    expect(seatGapCount(boards[doubled!])).toBeLessThan(boards[doubled!].gaps.length);
  });

  it('count the same way for one person', () => {
    for (const r of CORE_ROLES) {
      for (const p of boards[r].people) {
        const view = forPerson(boards[r], p.id);
        expect(seatGapCount(view)).toBe(new Set(view.gaps.map((g) => g.deliverableId)).size);
      }
    }
  });
});
