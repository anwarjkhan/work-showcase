import type { WorkItemType } from '@/lib/types';
import { STORY_LEVEL_WORK } from '@/lib/jira/template';
import type { JiraIssue, JiraSprintValue } from '../types';
import { byKey, day, idOf, iso, text, validInstant, type Context } from './context';
import { lifecycle } from './pdlc';

const stories = new Set<string>([...STORY_LEVEL_WORK, 'sub-task']);
const workTypes = new Set([...stories, 'theme', 'initiative', 'tech-deliverable', 'epic', 'raid']);
const category = { new: 'to-do', indeterminate: 'in-progress', done: 'done' } as const;

function sprints(c: Context) {
  const numbers = new Map<string, number>();
  const selected = new Map<number, string>();
  const list = [...new Map(c.input.sprints.map((s) => [s.id, s])).values()]
    .filter((s) => s.startDate && s.endDate && validInstant(s.startDate) && validInstant(s.endDate))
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
  return (i: JiraIssue) => {
    const v = c.raw(i, 'sprint');
    if (!Array.isArray(v)) return null;
    const first = [...(v as JiraSprintValue[])].sort(
      (a, b) => Number(b.state === 'active') - Number(a.state === 'active') || b.id - a.id,
    )[0];
    return first ? (selected.get(first.id) ?? null) : null;
  };
}

/** Walk parents by stable id. Memoise paths and report a cycle only once. */
function ancestry(c: Context) {
  type Chain = { epicKey?: string; cycle?: boolean; outside?: boolean };
  const cache = new Map<string, Chain>();
  function resolve(i: JiraIssue) {
    const path = new Map<string, JiraIssue>();
    let cursor: JiraIssue | undefined = i;
    let result: Chain = {};
    while (cursor) {
      const hit = cache.get(cursor.id);
      if (hit) {
        result = hit;
        break;
      }
      if (path.has(cursor.id)) {
        const members = [...path.values()].slice([...path.keys()].indexOf(cursor.id));
        c.finding(
          'DQ4',
          members.map((m) => m.key),
          'form a parent cycle',
        );
        result = { cycle: true };
        break;
      }
      path.set(cursor.id, cursor);
      const ref = cursor.fields.parent;
      if (!ref) break;
      cursor = c.index.get(ref.id);
      if (!cursor) {
        result = { outside: true, epicKey: ref.fields?.issuetype.name === c.input.config.issueTypes.epic ? ref.key : undefined };
        break;
      }
      if (c.type(cursor) === 'epic') {
        result = { epicKey: cursor.key };
        break;
      }
    }
    for (const id of path.keys()) cache.set(id, result);
    return result;
  }
  return resolve;
}

export function work(c: Context) {
  const { rows, input, issues } = c;
  const sprintFor = sprints(c);
  const chainFor = ancestry(c);
  const pods = new Map(input.directory.pods.map((p) => [p.jiraOption, p]));
  const handles = new Map(input.directory.agentIdentities.map((a) => [a.handle, a.id]));
  const workById = new Map<string, (typeof rows.workItem)[number]>();
  const epics = new Map<string, typeof rows.workItem>();
  const moved = new Map<string, string>();
  for (const i of issues) {
    const from = input.previousKeys.get(Number(i.id));
    if (from && from !== i.key) {
      moved.set(from, i.key);
      c.out.keyChanges.push({ jiraId: Number(i.id), from, to: i.key });
    }
  }
  for (const i of issues) {
    const type = c.type(i);
    if (!type || !workTypes.has(type)) continue;
    const f = i.fields;
    const story = stories.has(type);
    const chain = chainFor(i);
    if (story && !chain.epicKey && !chain.cycle && !chain.outside) c.finding('DQ5', [i.key], 'has no Epic in its parent chain');
    const podName = c.get(i, 'pod');
    const pod = podName ? pods.get(podName) : undefined;
    if (podName && !pod) c.error(i, 'unknown-pod', 'pod');
    const assigned = f.assignee;
    const app = assigned?.accountType === 'app';
    const ownerId = c.person(assigned);
    const reviewerId = c.person(c.raw(i, 'humanReviewer'));
    let handle = c.get(i, 'agentId');
    if (handle && !/^[a-z][a-z0-9-]{2,63}$/.test(handle)) {
      c.error(i, 'invalid-pattern', 'agentId');
      handle = null;
    }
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
    const outcome = c.get(i, 'outcomeId');
    const due = c.date(i, 'dueDate');
    const row: (typeof rows.workItem)[number] = {
      key: i.key,
      jiraId: Number(i.id),
      type: type as WorkItemType,
      summary: f.summary.trim(),
      status: f.status.name,
      statusCategory: category[f.status.statusCategory?.key ?? 'new'],
      deliverableId: c.get(i, 'deliverableId'),
      epicKey: story ? (chain.epicKey ?? null) : null,
      outcomeId: outcome ? (moved.get(outcome) ?? outcome) : null,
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
      labels: [...new Set(f.labels)],
      position: 0,
      source: 'jira',
    };
    rows.workItem.push(row);
    workById.set(i.id, row);
    if (type === 'epic' && row.deliverableId) {
      const group = epics.get(row.deliverableId) ?? [];
      group.push(row);
      epics.set(row.deliverableId, group);
    }
    if (type === 'theme' || type === 'initiative') {
      const parent = c.parent(i);
      rows.pmNode.push({
        id: idOf(i),
        jiraId: Number(i.id),
        position: 0,
        source: 'jira',
        ref: i.key,
        title: row.summary,
        parentId: parent && c.type(parent) === 'theme' && !chain.cycle ? idOf(parent) : null,
        level: type === 'theme' ? input.config.themeLevel : 'initiative',
        ownerId,
        plannedStart: row.startDate,
        plannedEnd: due,
      });
    }
  }
  rows.workItem.sort((a, b) => byKey(a.key, b.key));
  const byId = new Map<string, string>();
  const byEpic = new Map<string, string>();
  const hubs = new Map<string, string>();
  const claims = new Map<string, string>();
  for (const i of issues) {
    if (c.type(i) !== 'tech-deliverable') continue;
    const item = workById.get(i.id)!;
    const ref = item.deliverableId;
    if (!ref || !/^TD-\d+$/.test(ref)) {
      c.error(i, ref ? 'invalid-pattern' : 'missing-required', 'deliverableId');
      c.skip('deliverable');
      continue;
    }
    const existing = claims.get(ref);
    if (existing) {
      c.error(i, 'duplicate-ref', 'deliverableId');
      c.finding('DQ1', [existing, i.key], 'both claim ' + ref);
      c.skip('deliverable');
      continue;
    }
    const lifecycleFields = lifecycle(c, i);
    if (!lifecycleFields) {
      c.skip('deliverable');
      continue;
    }
    claims.set(ref, i.key);
    const id = idOf(i);
    byId.set(i.id, id);
    const children = (epics.get(ref) ?? []).sort((a, b) => byKey(a.key, b.key));
    children.forEach((e, position) => {
      rows.deliverableEpic.push({ deliverableId: id, position, epicKey: e.key });
      byEpic.set(e.key, id);
    });
    const hubIds = new Set(children.flatMap((e) => (e.hubId ? [e.hubId] : [])));
    if (!hubIds.size) hubIds.add(input.directory.defaultHubId);
    [...hubIds].forEach((hubId, position) => {
      if (!position) hubs.set(id, hubId);
      rows.deliverableHub.push({ deliverableId: id, hubId, position });
    });
    const parent = c.parent(i);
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
  }
  const resolve = (i: JiraIssue) => {
    const w = workById.get(i.id);
    return byId.get(i.id) ?? byId.get(i.fields.parent?.id ?? '') ?? byEpic.get(w?.epicKey ?? i.key);
  };
  return { resolve, hubs, workById, byId };
}
