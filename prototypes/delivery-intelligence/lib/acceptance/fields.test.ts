import { describe, expect, it } from 'vitest';
import { resolveOwnFieldMap } from './fields';

const config = {
  fields: { deliverableId: 'Deliverable ID' },
  requiredFields: ['deliverableId'],
  systemFields: { labels: 'Labels', dueDate: 'Due date' },
  systemFieldIds: {},
  points: { key: 'storyPoints', preferred: 'Story point estimate', fallback: 'Story Points' },
} as unknown as Parameters<typeof resolveOwnFieldMap>[0];

describe('the check\'s own field map', () => {
  it('A24 a built-in field whose name two site fields share is missing, not absent or mapped (review 15.1 nit)', () => {
    const own = resolveOwnFieldMap(config, [
      { id: 'customfield_1', name: 'Deliverable ID' },
      { id: 'customfield_2', name: 'Story point estimate' },
      { id: 'labels', name: 'Labels' },
      { id: 'customfield_3', name: 'Labels' },
    ] as never);
    expect(own.map).toEqual({ deliverableId: 'customfield_1', storyPoints: 'customfield_2' });
    expect(own.missing).toEqual(['labels']);
    expect(own.absent).toEqual(['dueDate']);
  });
});
