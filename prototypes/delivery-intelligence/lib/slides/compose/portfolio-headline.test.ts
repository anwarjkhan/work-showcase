import { describe, expect, it } from 'vitest';
import { computeAll } from '@/lib/engine';
import { baseline, change, CLOCK, deliverable } from '@/lib/engine/test-fixtures';
import { buildSlides } from './packs';

function headline(data: ReturnType<typeof baseline>) {
  const ctx = { data, result: computeAll(data, CLOCK), clock: CLOCK };
  const [slide] = buildSlides({ kind: 'portfolio' }, ['portfolio-headline'], ctx);
  return slide!;
}

const twoDeliverables = () => change(baseline(), (d) => void d.deliverables.push(deliverable({ id: 'td-2', ref: 'TD-2', epicKeys: [] })));

describe('portfolio headline slide', () => {
  it('keeps the original title and total when every report is present but evidence is unknown', () => {
    const slide = headline(twoDeliverables());
    expect(slide.title).toBe('Reported status matches evidence across the portfolio');
    expect(JSON.stringify(slide.blocks)).toContain('Every deliverable is reported as its evidence says, or evidence is too thin to judge.');
    expect(JSON.stringify(slide.blocks)).toContain('0 of 2');
  });

  it('uses the comparison wording, with the whole book, when a report is missing', () => {
    const data = twoDeliverables();
    data.deliverables[1]!.reportedRag = null;
    const slide = headline(data);
    expect(slide.title).toBe('No disagreements among comparable statuses');
    expect(JSON.stringify(slide.blocks)).toContain('No disagreements among 1 comparable deliverable. 1 could not be compared.');
  });
});
