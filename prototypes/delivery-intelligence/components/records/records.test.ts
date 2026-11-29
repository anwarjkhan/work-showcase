import { describe, expect, it } from 'vitest';
import { DEMO_CLOCK } from '@/lib/config/clock';
import { RECORD_FIELDS } from '@/lib/config/record-fields';
import { createSyntheticPortfolio } from '@/lib/data/synthetic';
import { computeAll } from '@/lib/engine';
import type { WorkItem } from '@/lib/types';
import { diffDraft, findingsFor, refFromHash, resolveRecord, statusOptions, valuesOf } from './model';

const data = createSyntheticPortfolio();

describe('record panel model', () => {
  it('names the source system for each level', () => {
    expect(resolveRecord(data, { kind: 'work-item', id: 'CCR-100' })).toMatchObject({ level: 'epic', source: 'work-tracker', displayKey: 'CCR-100' });
    expect(resolveRecord(data, { kind: 'work-item', id: 'CCR-101' })).toMatchObject({ level: 'story', source: 'work-tracker' });
    const sub = data.workItems.find((w) => w.type === 'sub-task')!;
    expect(resolveRecord(data, { kind: 'work-item', id: sub.key })?.level).toBe('sub-task');
    const o = data.outcomes.find((x) => x.ref === 'OC-1001-1')!;
    expect(resolveRecord(data, { kind: 'outcome', id: o.id })).toMatchObject({ level: 'outcome', source: 'portfolio-system', displayKey: 'OC-1001-1' });
    expect(resolveRecord(data, { kind: 'work-item', id: 'NOPE-1' })).toBeNull();
  });

  it('only configures fields that exist on the record', () => {
    const story = data.workItems.find((w) => w.type === 'story')!;
    const sub = data.workItems.find((w) => w.type === 'sub-task')!;
    const epic = data.workItems.find((w) => w.key === 'CCR-100')!;
    const samples = { epic, story, 'sub-task': sub, outcome: data.outcomes[0]! } as const;
    for (const [level, rec] of Object.entries(samples)) {
      for (const f of RECORD_FIELDS[level as keyof typeof samples]) expect(f.key in rec, `${level}.${f.key}`).toBe(true);
    }
  });

  it('diffs only editable fields that changed, treating empty as unset', () => {
    const r = resolveRecord(data, { kind: 'work-item', id: 'CCR-100' })!;
    const orig = valuesOf(r);
    expect(diffDraft(r.fields, orig, { ...orig })).toEqual([]);
    const changes = diffDraft(r.fields, orig, { ...orig, summary: 'New summary', created: '2020-01-01T00:00:00Z', labels: [...(orig.labels as string[]), 'x'] });
    expect(changes.map((c) => c.field.key)).toEqual(['summary', 'labels']);
    expect(diffDraft(r.fields, { ...orig, startDate: null }, { ...orig, startDate: '' })).toEqual([]);
  });

  it('offers the statuses seen at the same level, including the current one', () => {
    const epic = data.workItems.find((w) => w.key === 'CCR-100') as WorkItem;
    const opts = statusOptions(data, epic);
    expect(opts.some((o) => o.status === epic.status)).toBe(true);
    expect(opts.length).toBeGreaterThan(1);
  });

  it('picks the findings about a record', () => {
    const results = computeAll(data, DEMO_CLOCK);
    const r9 = results.findings.find((f) => f.ruleId === 'R9')!;
    expect(findingsFor(results.findings, { kind: 'work-item', id: r9.subject.id }).map((f) => f.id)).toContain(r9.id);
  });

  it('reads #record= as a Jira key or an outcome ref', () => {
    expect(refFromHash('#record=CCR-100', data)).toEqual({ kind: 'work-item', id: 'CCR-100' });
    const o = data.outcomes.find((x) => x.ref === 'OC-1001-2')!;
    expect(refFromHash('#record=OC-1001-2', data)).toEqual({ kind: 'outcome', id: o.id });
    expect(refFromHash('#record=NOPE', data)).toBeNull();
    expect(refFromHash('#hero', data)).toBeNull();
  });
});
