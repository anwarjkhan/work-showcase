import { describe, expect, it } from 'vitest';
import { JiraAuthError, JiraNotFoundError } from '@/lib/sync/jira/errors';
import { assertRequest } from '@/lib/sync/jira/transport';
import { canonicalJson, sha256 } from './canonical';
import { createEstateClient, ESTATE_REQUESTS, ESTATE_SCOPES } from './client';
import { matchName, plainName } from './match';
import { incompatibleReasons, type ProjectFacts } from './project-rules';
import { E35_UNLISTED_REQUESTS } from './sample/cases';
import { buildEstate } from './sample/estate';
import { createFakeJira } from './sample/fake-fetch';
import { SAMPLE_CLOUD_ID } from './sample/model';
import { ALLOWED_REQUESTS } from './sample/routes';

const options = (fetch: typeof globalThis.fetch) => ({
  cloudId: SAMPLE_CLOUD_ID,
  auth: { kind: 'api-token' as const, authorization: async () => 'Basic eA==', invalidate: () => false },
  fetch,
  sleep: async () => undefined,
});
/** A client whose every request gets these bodies in turn. */
const answering = (...bodies: unknown[]) => {
  const sent: URL[] = [];
  const client = createEstateClient(
    options(async (input) => {
      sent.push(new URL(String(input)));
      return new Response(JSON.stringify(bodies.shift()), { status: 200 });
    }),
  );
  return { client, sent };
};

describe('what the scanner may send (E35)', () => {
  it('is what packet section 2 lists and the sample answers, and no more', () => {
    const filled = (template: string) => template.replace('{fieldId}', 'customfield_10001').replace(/\{\w+\}/g, '12');
    for (const r of ESTATE_REQUESTS) expect(ALLOWED_REQUESTS.some((a) => a.method === r.method && a.template === r.label), r.label).toBe(true);
    for (const r of ESTATE_REQUESTS) expect(() => assertRequest(ESTATE_REQUESTS, r.method, filled(r.label)), r.label).not.toThrow();
    // Two lists the scanner has no need of: each scheme's name comes with the projects.
    const unused = ALLOWED_REQUESTS.filter((a) => !ESTATE_REQUESTS.some((r) => r.method === a.method && r.label === a.template)).map((a) => a.template);
    expect(unused).toEqual(['/rest/api/3/issuetypescheme', '/rest/api/3/issuetypescreenscheme']);
  });

  it('is nothing else: no write, no other path, no path dressed up as an allowed one', () => {
    for (const r of E35_UNLISTED_REQUESTS) expect(() => assertRequest(ESTATE_REQUESTS, r.method, r.path), `${r.method} ${r.path}`).toThrow('not on the client');
    for (const r of ESTATE_REQUESTS)
      for (const method of ['PUT', 'PATCH', 'DELETE', 'HEAD', r.method === 'GET' ? 'POST' : 'GET']) expect(() => assertRequest(ESTATE_REQUESTS, method, r.label.replace(/\{\w+\}/g, '1')), `${method} ${r.label}`).toThrow();
    for (const path of ['/rest/api/3/workflowscheme/1/draft', '/rest/api/3/workflowscheme/0', '/rest/api/3/workflowscheme/../user', '/x/rest/api/3/issuetype', '/rest/api/3/issuetype/', '/rest/api/3/field/summary/context', '/rest/agile/1x0/board', '/rest/api/3/issuetype?x=1'])
      expect(() => assertRequest(ESTATE_REQUESTS, 'GET', path), path).toThrow();
    expect(ESTATE_REQUESTS.filter((r) => r.method === 'POST').map((r) => r.label)).toEqual(['/rest/api/3/search/approximate-count']);
  });

  it('needs only scopes that read', () => {
    expect(ESTATE_SCOPES.length).toBeGreaterThan(15);
    for (const s of ESTATE_SCOPES) expect(s).toMatch(/^read:[a-z.-]+:jira(-software)?$/);
  });
});

describe('a list is whole or it is an error', () => {
  const page = (values: unknown[], extra: object) => ({ values, startAt: 0, maxResults: 2, ...extra });
  const field = (id: number) => ({ id: `customfield_${id}`, name: 'x', schema: {} });

  it('follows every page by the size Jira gives, not the size it asked for', async () => {
    const { client, sent } = answering(page([field(1), field(2)], { isLast: false }), page([field(3)], { isLast: true }));
    expect(await client.customFields()).toHaveLength(3);
    expect(sent.map((u) => u.searchParams.get('startAt'))).toEqual(['0', '2']);
  });

  it.each([
    ['no values', {}],
    ['no isLast', { values: [] }],
    ['an item without an id', page([{ name: 'x', schema: {} }], { isLast: true })],
    ['an item of the wrong kind', page(['x'], { isLast: true })],
    ['nothing on a page that is not the last', page([], { isLast: false })],
    ['more to come and no page size', { values: [field(1)], isLast: false }],
    ['a page size smaller than the page', page([field(1), field(2), field(3)], { isLast: false })],
  ])('refuses %s', async (_name, body) => {
    await expect(answering(body).client.customFields()).rejects.toThrow(/expected shape|incomplete/);
  });

  it('refuses a workflow whose status it was not given, and a count that is not a number', async () => {
    const workflow = { id: 'a', name: 'W', statuses: [{ statusReference: 'r1' }], transitions: [] };
    await expect(answering({ ...page([workflow], { isLast: true }), statuses: [] }).client.workflows()).rejects.toThrow('expected shape');
    await expect(answering({ ...page([workflow], { isLast: true }) }).client.workflows()).rejects.toThrow('expected shape');
    for (const count of [undefined, '3', -1, 1.5]) await expect(answering({ count }).client.count({ projectId: '1' })).rejects.toThrow('expected shape');
  });

  it('reads the same estate when Jira sends small pages', async () => {
    const [big, small] = [100, 3].map((pageCap) => createEstateClient(options(createFakeJira(buildEstate(), { limits: { pageCap } }).fetch)));
    for (const list of ['projects', 'customFields', 'workflows'] as const) expect(await small![list](), list).toEqual(await big![list]());
    expect(await small!.boardCounts()).toEqual(await big!.boardCounts());
  });
});

describe('the count query', () => {
  it('holds ids and nothing else', async () => {
    const bodies: string[] = [];
    const client = createEstateClient(
      options(async (_input, init) => {
        bodies.push(String(init?.body));
        return new Response('{"count":7}');
      }),
    );
    expect(await client.count({ projectId: '12', issueTypeIds: ['3', '4'], filledFieldId: 99 })).toBe(7);
    expect(JSON.parse(bodies[0]!)).toEqual({ jql: 'project = 12 AND issuetype in (3, 4) AND cf[99] is not EMPTY' });
    for (const bad of ['ABC', '1 OR project = 2', '', '0']) await expect(client.count({ projectId: bad })).rejects.toThrow('not a number');
    await expect(client.count({ projectId: '1', issueTypeIds: ['2)'] })).rejects.toThrow('not a number');
    // No issue types means no issues. Asking without the clause would count them all.
    expect(await client.count({ projectId: '1', issueTypeIds: [] })).toBe(0);
    expect(bodies).toHaveLength(1);
  });
});

it('tells a refusal from a missing thing', async () => {
  const fake = createFakeJira(buildEstate());
  const client = createEstateClient(options(fake.fetch));
  fake.fail({ path: '/rest/api/3/issuetype', status: 403 });
  await expect(client.issueTypes()).rejects.toMatchObject({ status: 403 });
  await expect(client.issueTypes()).rejects.toBeInstanceOf(JiraAuthError);
  await expect(client.workflowScheme('1')).rejects.toBeInstanceOf(JiraNotFoundError);
  expect(await client.screenScheme('1')).toBeNull();
});

describe('matching names (section 5)', () => {
  it.each([
    ['field', 'Deliverable ID', 'Deliverable ID', 'exact'],
    ['field', 'Deliverable ID', 'deliverable-id', 'same-words'],
    ['field', 'Deliverable ID', 'DELIVERABLE ID', 'same-words'],
    ['field', 'Deliverable ID', 'Deliverable IDs', 'similar'],
    ['field', 'Deliverable ID', 'Deliverables IDs', 'similar'],
    ['field', 'Deliverable ID', 'Deliverable Index', null],
    ['status', 'In review', 'Peer Review', 'alias'],
    ['status', 'In review', 'peer-review', 'alias'],
    ['field', 'In review', 'Peer Review', null], // an alias of a status only
    ['field', 'Pod', 'Pods', null], // too short to call similar
    ['status', 'Done', 'Gone', null],
    ['status', 'In test', 'In rest', 'similar'],
    ['field', 'Weight', 'Height', 'similar'],
    ['field', 'Weight', 'Weigh', null], // five letters
    ['field', 'Pod', '---', null],
    ['field', 'Pod', '', null],
  ] as const)('%s %s and %s: %s', (item, template, found, expected) => {
    expect(matchName(item, template, found)).toBe(expected);
  });

  it('leaves letters of other alphabets in, so two such names are not the same', () => {
    expect(plainName('Цель 1')).toBe('цель1');
    expect(matchName('field', 'Цель', 'План')).toBeNull();
  });
});

describe('a project set aside (section 6, rule 1)', () => {
  const good: ProjectFacts = { style: 'company', archived: false, issueCount: 10, epicLevelCount: 1, lastIssueUpdate: '2026-12-01T00:00:00Z' };
  const at = '2026-12-20T09:00:00Z';
  const reasons = (change: Partial<ProjectFacts>) => incompatibleReasons({ ...good, ...change }, at);

  it('is judged only on what was read', () => {
    expect(reasons({})).toEqual([]);
    expect(reasons({ archived: null, issueCount: null, epicLevelCount: null, lastIssueUpdate: null })).toEqual([]);
    expect(reasons({ issueCount: null, epicLevelCount: 0 })).toEqual([]);
    expect(reasons({ style: 'team' })).toEqual(['team-managed']);
    expect(reasons({ archived: true, issueCount: 0 })).toEqual(['archived']);
    expect(reasons({ issueCount: 0, lastIssueUpdate: null })).toEqual(['no-issues']);
    expect(reasons({ epicLevelCount: 0 })).toEqual(['no-epic-level-issues']);
  });

  it('counts UTC dates, in the form Jira and the database write them (E15)', () => {
    for (const last of ['2025-12-20T00:00:00Z', '2025-12-20T01:00:00.000+0000', '2025-12-20 01:00:00+00', '2025-12-19T23:30:00-05:00']) expect(reasons({ lastIssueUpdate: last }), last).toEqual([]);
    for (const last of ['2025-12-19T23:59:59Z', '2025-12-19 23:59:59+00', '2025-12-20T01:00:00+02:00']) expect(reasons({ lastIssueUpdate: last }), last).toEqual(['stale']);
  });
});

it('hashes a value the same whatever the order of its keys, and not of its lists', () => {
  expect(canonicalJson({ b: [1, { d: null, c: undefined }], a: 'x' })).toBe('{"a":"x","b":[1,{"d":null}]}');
  expect(sha256({ a: 1, b: 2 })).toBe(sha256({ b: 2, a: 1 }));
  expect(sha256([1, 2])).not.toBe(sha256([2, 1]));
  expect(sha256({})).toMatch(/^[0-9a-f]{64}$/);
});
