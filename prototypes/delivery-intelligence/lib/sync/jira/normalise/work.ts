import type { WorkItemType } from '@/lib/types';
import { STORY_LEVEL_WORK } from '@/lib/jira/template';
import type { JiraIssue, JiraSprintValue } from '../types';
import { blank, byKey, day, idOf, iso, text, validInstant, words, type Context } from './context';
import { lifecycle } from './pdlc';

const stories = new Set<string>([...STORY_LEVEL_WORK, 'sub-task']);
const workTypes = new Set([...stories, 'theme', 'initiative', 'tech-deliverable', 'epic', 'raid']);
const categories = new Map<unknown, 'to-do' | 'in-progress' | 'done'>([
  ['new', 'to-do'],
  ['indeterminate', 'in-progress'],
  ['done', 'done'],
]);
const counted = (n: number) => (n === 1 ? '1 issue' : n + ' issues');

function sprints(c: Context) {
  const numbers = new Map<string, number>();
  const selected = new Map<number, string>();
  const read = new Set(c.input.sprints.map((s) => s.id));
  const list = [...new Map(c.input.sprints.map((s) => [s.id, s])).values()]
    .filter((s) => validInstant(s.startDate) && validInstant(s.endDate))
    .sort((a, b) => day(a.startDate!).localeCompare(day(b.startDate!)) || a.id - b.id);
  for (const s of list) {
    const start = day(s.startDate!);
    const year = start.slice(0, 4);
    const index = (numbers.get(year) ?? 0) + 1;
    numbers.set(year, index);
    const id = 'jira-sprint-' + s.id;
    selected.set(s.id, id);
    c.rows.sprint.push({ id, name: s.name, index, start, end: day(s.endDate!), source: 'jira', position: 0 });
  }
  c.rows.sprint.sort((a, b) => byKey(a.id, b.id));
  const unread = new Map<number, { name: unknown; keys: string[] }>();
  function sprintFor(i: JiraIssue) {
    const v = c.raw(i, 'sprint');
    if (blank(v)) return null;
    const values = (Array.isArray(v) ? (v as JiraSprintValue[]) : []).filter((s) => typeof s?.id === 'number');
    const first = values.sort((a, b) => Number(b.state === 'active') - Number(a.state === 'active') || b.id - a.id)[0];
    if (!first) {
      c.error(i, 'unknown-option', 'sprint');
      return null;
    }
    if (!read.has(first.id)) {
      const entry = unread.get(first.id) ?? { name: first.name, keys: [] };
      entry.keys.push(i.key);
      unread.set(first.id, entry);
    }
    return selected.get(first.id) ?? null;
  }
  /** A sprint without dates is normal (C8). One that no board returned is a gap in the configuration. */
  function report() {
    for (const [id, { name, keys }] of unread)
      c.finding(
        'DQ10',
        keys.sort(byKey).slice(0, 1),
        'is the first of ' + counted(keys.length) + ' in sprint ' + (text(name) ?? id) + ' (' + id + '), which is not on a board the sync reads',
      );
  }
  return { sprintFor, report };
}

/** Every loop of parents, whatever types are in it. Each is one finding. */
function loops(c: Context) {
  const done = new Map<string, boolean>();
  const members = new Set<string>();
  for (const i of c.issues) {
    const path: JiraIssue[] = [];
    let cursor: JiraIssue | undefined = i;
    while (cursor && !done.has(cursor.id)) {
      done.set(cursor.id, false);
      path.push(cursor);
      cursor = c.parent(cursor);
    }
    if (cursor && !done.get(cursor.id)) {
      const loop = path.slice(path.indexOf(cursor));
      for (const m of loop) members.add(m.id);
      c.finding(
        'DQ4',
        loop.map((m) => m.key),
        'form a parent cycle',
      );
    }
    for (const p of path) done.set(p.id, true);
  }
  return members;
}

/** The nearest Epic above an issue. Walks parents by stable id and remembers the paths. */
function ancestry(c: Context) {
  type Chain = { epicKey?: string; cycle?: boolean; outside?: boolean };
  const cache = new Map<string, Chain>();
  return (i: JiraIssue) => {
    const path = new Set<string>();
    let cursor: JiraIssue | undefined = i;
    let result: Chain = {};
    while (cursor) {
      const hit = cache.get(cursor.id);
      if (hit) {
        result = hit;
        break;
      }
      if (path.has(cursor.id)) {
        result = { cycle: true };
        break;
      }
      path.add(cursor.id);
      const ref = cursor.fields.parent;
      if (!ref) break;
      cursor = c.index.get(ref.id);
      if (!cursor) {
        result = { outside: true, epicKey: c.typeId(ref.fields?.issuetype?.name) === 'epic' ? ref.key : undefined };
        break;
      }
      if (c.type(cursor) === 'epic') {
        result = { epicKey: cursor.key };
        break;
      }
    }
    for (const id of path) cache.set(id, result);
    return result;
  };
}

/** The present key of the Outcome a typed Outcome ID means, also when it is a key the Outcome had before. */
function outcomeKeys(c: Context) {
  const live = new Set<string>();
  const outcomes = new Set<string>();
  const former = new Map<string, { at: number; key: string }>();
  const was = (key: string | null | undefined, at: number, i: JiraIssue) => {
    if (key && at >= (former.get(key)?.at ?? -Infinity)) former.set(key, { at, key: i.key });
  };
  for (const i of c.issues) {
    live.add(i.key);
    if (c.type(i) !== 'outcome') continue;
    outcomes.add(i.key);
    // The history keeps every key. The database only knows the last one, and only until this run.
    for (const h of c.history(i))
      for (const item of h.items) if (item?.field === 'Key') was(words(item, 'fromString'), Date.parse(h.created), i);
    was(c.input.previousKeys.get(Number(i.id)), Infinity, i);
  }
  return (typed: string) => (outcomes.has(typed) ? typed : live.has(typed) ? undefined : former.get(typed)?.key);
}

/** A type the template does not have gives no rows. Say so once for each type and project. */
function unknownTypes(c: Context) {
  const groups = new Map<string, { name: string; project: string; keys: string[] }>();
  for (const i of c.issues) {
    if (c.type(i)) continue;
    const name = i.fields.issuetype.name.trim();
    const project = i.key.slice(0, Math.max(0, i.key.lastIndexOf('-'))) || i.key;
    const id = project + '/' + name.toLowerCase();
    const group = groups.get(id) ?? { name, project, keys: [] };
    group.keys.push(i.key);
    groups.set(id, group);
  }
  for (const { name, project, keys } of groups.values()) {
    c.finding(
      'DQ12',
      keys.sort(byKey).slice(0, 1),
      'is the first of ' + counted(keys.length) + ' of type "' + name + '" in project ' + project + ', a type the sync does not know',
    );
    c.skip('unknownType', keys.length);
  }
}

export function work(c: Context) {
  const { rows, input, issues } = c;
  const { sprintFor, report } = sprints(c);
  const looped = loops(c);
  const chainFor = ancestry(c);
  const outcomeKey = outcomeKeys(c);
  const pods = new Map(input.directory.pods.map((p) => [p.jiraOption, p]));
  const handles = new Map(input.directory.agentIdentities.map((a) => [a.handle, a.id]));
  const workById = new Map<string, (typeof rows.workItem)[number]>();
  const epics = new Map<string, typeof rows.workItem>();
  unknownTypes(c);
  for (const i of issues) {
    const from = input.previousKeys.get(Number(i.id));
    if (from && from !== i.key) c.out.keyChanges.push({ jiraId: Number(i.id), from, to: i.key });
  }

  function workItem(i: JiraIssue) {
    const type = c.type(i);
    if (!type || !workTypes.has(type)) return;
    const f = i.fields;
    const story = stories.has(type);
    const chain = chainFor(i);
    if (story && !chain.epicKey && !chain.cycle && !chain.outside) c.finding('DQ5', [i.key], 'has no Epic in its parent chain');
    const podName = c.get(i, 'pod');
    const pod = podName ? pods.get(podName) : undefined;
    if (!pod && !blank(c.raw(i, 'pod'))) c.error(i, 'unknown-pod', 'pod');
    const assigned = f.assignee;
    const app = assigned?.accountType === 'app';
    const ownerId = c.person(assigned);
    const reviewerId = c.personIn(i, 'humanReviewer');
    let handle = c.get(i, 'agentId');
    if (handle && !/^[a-z][a-z0-9-]{2,63}$/.test(handle)) {
      c.error(i, 'invalid-pattern', 'agentId');
      handle = null;
    }
    if (handle && blank(c.raw(i, 'assigneeType')))
      c.error(i, 'missing-required', 'assigneeType', null, 'has the Agent ID ' + handle + ' but no Assignee Type');
    const assigneeType = c.option(i, 'assigneeType', ['human', 'agent']) ?? (story && app ? 'agent' : 'human');
    let assigneeId = ownerId;
    if (assigneeType === 'agent') {
      assigneeId = (handle ? handles.get(handle) : c.agents.get(assigned?.accountId ?? '')?.id) ?? null;
      if (!assigneeId) c.error(i, 'unknown-agent', 'agentId', handle ?? assigned?.accountId);
      if (!reviewerId) c.finding('DQ6', [i.key], 'is assigned to an agent without a human reviewer');
    } else if (story && app) c.error(i, 'assignee-type-conflict', 'assigneeType');
    const score = c.raw(i, 'points');
    const points = typeof score === 'number' && Number.isFinite(score) && score >= 0 ? score : null;
    if (score != null && points === null) c.error(i, 'out-of-range', 'points');
    const typedOutcome = c.get(i, 'outcomeId');
    const outcomeId = typedOutcome && (outcomeKey(typedOutcome) ?? typedOutcome);
    if (typedOutcome && !outcomeKey(typedOutcome))
      c.error(i, 'unresolved-reference', 'outcomeId', typedOutcome, 'has an Outcome ID that is not the key of an Outcome the sync read');
    const categoryKey: unknown = f.status.statusCategory?.key;
    const statusCategory = categories.get(categoryKey);
    if (!statusCategory) c.error(i, categoryKey ? 'unknown-option' : 'missing-required', 'statusCategory', categoryKey ?? null);
    const due = c.date(i, 'dueDate');
    const labels: unknown[] = Array.isArray(f.labels) ? f.labels : [];
    const row: (typeof rows.workItem)[number] = {
      key: i.key,
      jiraId: Number(i.id),
      type: type as WorkItemType,
      summary: c.title(i),
      status: f.status.name,
      statusCategory: statusCategory ?? 'to-do',
      deliverableId: c.get(i, 'deliverableId'),
      epicKey: story ? (chain.epicKey ?? null) : null,
      outcomeId,
      parentKey: c.parent(i)?.key ?? f.parent?.key ?? null,
      assigneeType,
      assigneeId,
      reviewerId,
      podId: pod?.podId ?? null,
      hubId: pod?.hubId ?? null,
      sprintId: sprintFor(i),
      points,
      riskTier: c.option(i, 'riskTier', ['T1', 'T2', 'T3', 'T4']),
      created: iso(f.created),
      updated: iso(f.updated),
      due,
      resolved: c.resolution(i),
      startDate: c.date(i, 'startDate'),
      targetDate: due,
      ownerId: story ? null : ownerId,
      labels: [...new Set(labels.filter((v) => typeof v === 'string'))],
      position: 0,
      source: 'jira',
    };
    rows.workItem.push(row);
    if (type === 'theme' || type === 'initiative') {
      const parent = c.parent(i);
      rows.pmNode.push({
        id: idOf(i),
        jiraId: Number(i.id),
        position: 0,
        source: 'jira',
        ref: i.key,
        title: row.summary,
        parentId: parent && c.type(parent) === 'theme' && !looped.has(i.id) ? idOf(parent) : null,
        level: type === 'theme' ? input.config.themeLevel : 'initiative',
        ownerId,
        plannedStart: row.startDate,
        plannedEnd: due,
      });
    }
    workById.set(i.id, row);
    if (type === 'epic' && row.deliverableId) epics.set(row.deliverableId, [...(epics.get(row.deliverableId) ?? []), row]);
  }
  for (const i of issues) c.attempt(i, () => workItem(i));
  report();
  rows.workItem.sort((a, b) => byKey(a.key, b.key));

  const byId = new Map<string, string>();
  const refs = new Map<string, string>();
  const byEpic = new Map<string, string>();
  const hubs = new Map<string, string>();
  const claims = new Map<string, string>();
  function deliverable(i: JiraIssue) {
    const ref = c.get(i, 'deliverableId');
    const usable = ref !== null && /^TD-\d+$/.test(ref);
    if (!c.index.has(i.id)) {
      // Its own problem is already reported. It still holds its ID, so a duplicate does not take its place.
      if (usable && !claims.has(ref)) claims.set(ref, i.key);
      return;
    }
    if (!usable) {
      c.error(i, ref ? 'invalid-pattern' : 'missing-required', 'deliverableId');
      c.skip('deliverable');
      return;
    }
    const existing = claims.get(ref);
    if (existing) {
      c.error(i, 'duplicate-ref', 'deliverableId');
      c.finding('DQ1', [existing, i.key], 'both claim ' + ref);
      c.skip('deliverable');
      return;
    }
    // Claim before anything can go wrong below: a second deliverable must never take the first one's ID and Epics.
    claims.set(ref, i.key);
    const item = workById.get(i.id);
    const lifecycleFields = item && lifecycle(c, i);
    if (!lifecycleFields) {
      c.skip('deliverable');
      return;
    }
    const id = idOf(i);
    const children = (epics.get(ref) ?? []).sort((a, b) => byKey(a.key, b.key));
    children.forEach((e, position) => rows.deliverableEpic.push({ deliverableId: id, position, epicKey: e.key }));
    const hubIds = [...new Set(children.flatMap((e) => (e.hubId ? [e.hubId] : [])))];
    hubIds.forEach((hubId, position) => rows.deliverableHub.push({ deliverableId: id, hubId, position }));
    const parent = c.parent(i);
    const parentRef = i.fields.parent;
    if (parentRef && !parent && !c.dropped.has(parentRef.id))
      c.error(i, 'out-of-scope', 'parent', parentRef.key, 'has a parent that is outside the projects the sync reads (' + parentRef.key + ')');
    else if (parent && c.type(parent) !== 'initiative')
      c.error(i, 'unexpected-parent', 'parent', parent.key, 'has the parent ' + parent.key + ', which is not an Initiative');
    rows.deliverable.push({
      id,
      jiraId: Number(i.id),
      position: 0,
      source: 'jira',
      ref,
      title: item.summary,
      summary: text(i.fields.description) ?? '',
      pmNodeId: parent && c.type(parent) === 'initiative' ? idOf(parent) : null,
      template: c.option(i, 'template', ['rapid', 'advanced', 'target']),
      reportedCommentary: c.get(i, 'ragCommentary') ?? '',
      reportedForecastEnd: c.date(i, 'forecastEnd'),
      plannedStart: item.startDate,
      plannedEnd: item.due,
      riskTier: item.riskTier,
      ownerId: item.ownerId,
      podId: children.find((e) => e.podId)?.podId ?? null,
      ...lifecycleFields,
    });
    byId.set(i.id, id);
    refs.set(id, ref);
    for (const e of children) byEpic.set(e.key, id);
    if (hubIds[0]) hubs.set(id, hubIds[0]);
  }
  const lost = [...c.dropped.values()].filter((i) => !c.index.has(i.id));
  for (const i of [...issues, ...lost].sort((a, b) => Number(a.id) - Number(b.id)))
    if (c.type(i) === 'tech-deliverable') c.attempt(i, () => deliverable(i));

  const resolve = (i: JiraIssue) => {
    const w = workById.get(i.id);
    return byId.get(i.id) ?? byId.get(i.fields.parent?.id ?? '') ?? byEpic.get(w?.epicKey ?? i.key);
  };
  const claimedBy = new Map([...epics].flatMap(([ref, list]) => list.map((e) => [e.key, ref] as const)));
  /** The Deliverable ID an issue stands under in Jira, whether or not that deliverable was written. */
  const refOf = (i: JiraIssue) => {
    const under = [i, c.parent(i)].find((v) => c.type(v) === 'tech-deliverable');
    return under ? c.get(under, 'deliverableId') : claimedBy.get(workById.get(i.id)?.epicKey ?? i.key);
  };
  return { resolve, refOf, refs, hubs, workById, byId };
}
