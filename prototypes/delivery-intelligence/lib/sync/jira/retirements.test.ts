import { describe, expect, it } from 'vitest';
import { classify, emptied, sameListing, type Listing, type StoredRecord } from './retirements';

const record = (table: string, id: number, parents: number[] = [], deletedAt: string | null = null): StoredRecord => ({
  table,
  id,
  key: 'K-' + id,
  deletedAt,
  parents: parents.map((p) => 'jira-' + p),
});
const none = new Map();
const keptExcept =
  (...ids: number[]) =>
  (r: StoredRecord) =>
    !ids.includes(r.id);
const lossOf = (result: ReturnType<typeof classify>, table: string) => result.tables.find((t) => t.table === table);

describe('emptied', () => {
  it('is true for a table that had records and keeps none, whether they leave on their own or with a deliverable', () => {
    const own = classify([record('deliverable', 1), record('deliverable', 2)], none, keptExcept(1, 2));
    expect(own.tables.filter(emptied).map((t) => t.table)).toEqual(['deliverable']);
    const with_ = classify([record('deliverable', 1), record('outcome', 2, [1])], none, keptExcept(1, 2));
    expect(with_.tables.filter(emptied).map((t) => t.table)).toEqual(['deliverable', 'outcome']);
  });
  it('is false for a table that keeps one record, or that was already empty', () => {
    const records = [record('deliverable', 1), record('deliverable', 2), record('outcome', 3, [], 'deleted')];
    expect(classify(records, none, keptExcept(1)).tables.filter(emptied)).toEqual([]);
    expect(classify([record('outcome', 3, [], 'deleted')], none, () => true).tables.filter(emptied)).toEqual([]);
  });
});

describe('before', () => {
  it('counts the records whose issue this run deleted, and not those that an earlier run deleted', () => {
    const records = [record('raidItem', 1, [], 'deleted'), record('raidItem', 2, [], 'deleted'), record('milestone', 3)];
    const gone = new Map([['jira-1', { id: 1, key: 'K-1' }], ['jira-2', { id: 2, key: 'K-2' }]]);
    const result = classify(records, gone, () => true, new Set([1]));
    expect(result.tables.find((t) => t.table === 'raidItem')).toMatchObject({ live: 0, before: 1 });
    expect(result.tables.filter(emptied).map((t) => t.table)).toEqual(['raidItem']);
    expect(classify(records, gone, () => true).tables.filter(emptied)).toEqual([]);
  });
});

describe('classify', () => {
  it('counts the deliverable, not the records that leave with it, and names them under it', () => {
    const records = [
      record('deliverable', 1),
      record('deliverable', 9),
      record('outcome', 2, [1]),
      record('acceptanceCriterion', 3, [2]),
      record('pdlcReview', 4, [1]),
      record('pdlcReview', 5, [9]),
    ];
    const result = classify(records, none, keptExcept(1, 2, 3, 4));
    expect(lossOf(result, 'deliverable')).toEqual({ table: 'deliverable', live: 2, retired: [{ id: 1, key: 'K-1' }], before: 2 });
    for (const table of ['outcome', 'acceptanceCriterion']) expect(lossOf(result, table)).toEqual({ table, live: 0, retired: [], before: 1 });
    // The base leaves them out as well: one review is left, and it stays.
    expect(lossOf(result, 'pdlcReview')).toEqual({ table: 'pdlcReview', live: 1, retired: [], before: 2 });
    expect(result.dependents).toEqual([
      { ofId: 1, ofKey: 'K-1', table: 'outcome', issueIds: [2], issueKeys: ['K-2'] },
      { ofId: 1, ofKey: 'K-1', table: 'acceptanceCriterion', issueIds: [3], issueKeys: ['K-3'] },
      { ofId: 1, ofKey: 'K-1', table: 'pdlcReview', issueIds: [4], issueKeys: ['K-4'] },
    ]);
  });
  it('names the criteria of an outcome that leaves on its own under that outcome', () => {
    const result = classify([record('deliverable', 1), record('outcome', 2, [1]), record('acceptanceCriterion', 3, [2])], none, keptExcept(2, 3));
    expect(lossOf(result, 'outcome')?.retired).toEqual([{ id: 2, key: 'K-2' }]);
    expect(result.dependents).toEqual([{ ofId: 2, ofKey: 'K-2', table: 'acceptanceCriterion', issueIds: [3], issueKeys: ['K-3'] }]);
  });
  it('names a record that needs two deliverables under each that leaves', () => {
    const records = [record('deliverable', 1), record('deliverable', 2), record('dependency', 3, [1, 2])];
    expect(classify(records, none, keptExcept(1, 2, 3)).dependents.map((d) => d.ofId)).toEqual([1, 2]);
    expect(classify(records, none, keptExcept(2, 3)).dependents.map((d) => d.ofId)).toEqual([2]);
  });
  it('counts a kept record whose stored parent is gone in the base', () => {
    const gone = new Map([['jira-1', { id: 1, key: 'K-1' }]]);
    const records = [record('deliverable', 1, [], 'deleted'), ...[2, 3, 4, 5, 6, 7, 8].map((id) => record('outcome', id, [1])), record('outcome', 9)];
    const result = classify(records, gone, keptExcept(1, 9));
    expect(lossOf(result, 'outcome')).toEqual({ table: 'outcome', live: 8, retired: [{ id: 9, key: 'K-9' }], before: 8 });
    expect(result.dependents).toEqual([]);
  });
  it('leaves out records whose own issue is deleted, also when only the gone list says so', () => {
    const gone = new Map([
      ['jira-1', { id: 1, key: 'K-1' }],
      ['jira-3', { id: 3, key: 'K-3' }],
    ]);
    const records = [record('deliverable', 1), record('outcome', 2, [1]), record('outcome', 3, [1]), record('outcome', 4, [], 'deleted')];
    const result = classify(records, gone, keptExcept(1, 2, 3, 4));
    expect(lossOf(result, 'outcome')).toEqual({ table: 'outcome', live: 0, retired: [], before: 2 });
    expect(result.dependents).toEqual([{ ofId: 1, ofKey: 'K-1', table: 'outcome', issueIds: [2], issueKeys: ['K-2'] }]);
  });
  it('names a record under a gone issue that has no record of its own', () => {
    const gone = new Map([['jira-1', { id: 1, key: 'K-1' }]]);
    const result = classify([record('outcome', 2, [1]), record('acceptanceCriterion', 3, [2])], gone, keptExcept(2, 3));
    expect(result.tables.flatMap((t) => t.retired)).toEqual([]);
    expect(result.dependents.map((d) => [d.ofKey, d.table, d.issueKeys])).toEqual([
      ['K-1', 'outcome', ['K-2']],
      ['K-1', 'acceptanceCriterion', ['K-3']],
    ]);
  });
  it('groups the names by the record they go with, then by table', () => {
    const records = [record('deliverable', 1), record('deliverable', 2), record('outcome', 3, [1]), record('outcome', 4, [2]), record('raidItem', 5, [1])];
    expect(classify(records, none, keptExcept(1, 2, 3, 4, 5)).dependents.map((d) => [d.ofId, d.table])).toEqual([
      [1, 'outcome'],
      [1, 'raidItem'],
      [2, 'outcome'],
    ]);
  });
  it('without a kept list, takes a record to leave only when a record it needs is gone', () => {
    const gone = new Map([['jira-1', { id: 1, key: 'K-1' }]]);
    const records = [record('deliverable', 1), record('deliverable', 5), record('outcome', 2, [1]), record('acceptanceCriterion', 3, [2]), record('outcome', 6, [5])];
    const result = classify(records, gone);
    expect(result.tables.flatMap((t) => t.retired)).toEqual([]);
    expect(result.dependents).toEqual([
      { ofId: 1, ofKey: 'K-1', table: 'outcome', issueIds: [2], issueKeys: ['K-2'] },
      { ofId: 1, ofKey: 'K-1', table: 'acceptanceCriterion', issueIds: [3], issueKeys: ['K-3'] },
    ]);
  });
});

describe('sameListing', () => {
  const listing = (over: Partial<Listing> = {}): Listing => ({
    code: 'retirements',
    table: 'deliverable',
    issueIds: [1, 2],
    issueKeys: ['K-1', 'K-2'],
    dependents: [{ ofId: 1, ofKey: 'K-1', table: 'outcome', issueIds: [3, 4], issueKeys: ['K-3', 'K-4'] }],
    ...over,
  });
  it('accepts the same records in any order, whatever the messages say', () => {
    const other = listing({ issueIds: [2, 1], issueKeys: ['K-2', 'K-1'], dependents: [{ ofId: 1, ofKey: 'K-1', table: 'outcome', issueIds: [4, 3], issueKeys: ['K-4', 'K-3'] }] });
    expect(sameListing([listing()], [{ ...other, message: 'other words' } as Listing])).toBe(true);
    expect(sameListing([listing({ dependents: [] })], [listing({ dependents: undefined })])).toBe(true);
  });
  it.each([
    ['one record fewer', [listing({ issueIds: [1], issueKeys: ['K-1'] })]],
    ['one record more', [listing({ issueIds: [1, 2, 5], issueKeys: ['K-1', 'K-2', 'K-5'] })]],
    ['a key that changed', [listing({ issueKeys: ['K-1', 'K-9'] })]],
    ['one dependent fewer', [listing({ dependents: [{ ofId: 1, ofKey: 'K-1', table: 'outcome', issueIds: [3], issueKeys: ['K-3'] }] })]],
    ['a dependent under another record', [listing({ dependents: [{ ofId: 2, ofKey: 'K-2', table: 'outcome', issueIds: [3, 4], issueKeys: ['K-3', 'K-4'] }] })]],
    ['another table', [listing({ table: 'outcome' })]],
    ['a table more', [listing(), listing({ table: 'outcome' })]],
    ['nothing', []],
  ])('refuses %s', (_, current) => {
    expect(sameListing([listing()], current)).toBe(false);
  });
});
