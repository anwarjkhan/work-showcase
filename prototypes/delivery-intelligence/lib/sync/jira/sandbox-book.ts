import { WORKFLOWS, type WorkflowDefinition } from '@/lib/jira/template';
import { JIRA_CONFIG } from '@/lib/config/jira';
import * as fx from './fixtures';
import type { JiraDirectory } from './directory';
import { resolveFieldMap } from './fields';
import { normaliseJira } from './normalise';
import { buildStatusMap } from './normalise/status-map';
import type { JiraChangelogHistory, JiraIssue } from './types';
import { newest } from './raw';

export const sandboxDirectory: JiraDirectory = {
  ...fx.directory,
  hubs: [
    {
      id: 'hub-london',
      name: 'London',
      city: 'London',
      country: 'United Kingdom',
      continent: 'europe',
      latitude: 51.5072,
      longitude: -0.1276,
      timeZone: 'Europe/London',
    },
    {
      id: 'hub-pune',
      name: 'Pune',
      city: 'Pune',
      country: 'India',
      continent: 'asia',
      latitude: 18.5204,
      longitude: 73.8567,
      timeZone: 'Asia/Kolkata',
    },
  ],
  pods: fx.directory.pods.map((p) => ({ ...p, leadId: fx.directory.people.find((person) => person.podId === p.podId)!.id })),
};

const mapping = resolveFieldMap(JIRA_CONFIG, fx.fields).map;
const pages = [...fx.searchPage1.issues, ...fx.searchPage2.issues];
const issues = newest(pages, ['DEMO']).sort((a, b) => Number(a.id) - Number(b.id));
const histories = new Map<string, JiraChangelogHistory[]>();
for (const page of fx.changelogs.pages)
  for (const entry of page.issueChangeLogs)
    histories.set(entry.issueId, [...(histories.get(entry.issueId) ?? []), ...entry.changeHistories]);

export function byCode(items: ReadonlyArray<{ code: string }>) {
  const counts: Record<string, number> = {};
  for (const { code } of items) counts[code] = (counts[code] ?? 0) + 1;
  return counts;
}

function normalised(bookIssues: JiraIssue[], bookHistories: Map<string, JiraChangelogHistory[]>, sprints = fx.sprints.values) {
  const { counts, errors, findings } = normaliseJira({
    mode: 'backfill',
    runAt: '2026-11-20T12:00:00.000Z',
    config: JIRA_CONFIG,
    fieldMap: mapping,
    statusMap: buildStatusMap(fx.statuses),
    directory: sandboxDirectory,
    issues: bookIssues,
    changelogs: bookHistories,
    sprints,
    users: fx.users.response.values,
    previousKeys: new Map(),
  });
  return { counts, errors: byCode(errors), findings: byCode(findings) };
}
export type Book = ReturnType<typeof normalised>;
export const expectedBook = () => normalised(pages, histories);

/** The counts and codes that differ between two books, as `counts.deliverable`. */
export function differences(a: Book, b: Book): string[] {
  return (['counts', 'errors', 'findings'] as const).flatMap((group) =>
    [...new Set([...Object.keys(a[group]), ...Object.keys(b[group])])]
      .filter((k) => (a[group][k] ?? 0) !== (b[group][k] ?? 0))
      .map((k) => group + '.' + k),
  ).sort();
}
export const sandboxIssues = issues;

interface ManualCase {
  id: string;
  issue: string;
  field: string;
  value: string | number | null;
  /** Jira refuses to store the value, so only the offline tests cover it. */
  offline?: true;
}
export const manualCases: ManualCase[] = [
  {
    id: 'N02',
    issue: 'DEMO-6',
    field: 'Deliverable ID',
    value: 'td-1004',
  },
  { id: 'N03', issue: 'DEMO-7', field: 'Deliverable ID', value: null },
  { id: 'N04', issue: 'DEMO-27', field: 'Risk Tier', value: 'Tier 4' },
  { id: 'N06', issue: 'DEMO-26', field: 'Pod', value: 'Pod Zeta' },
  { id: 'N08', issue: 'DEMO-24', field: 'Story point estimate', value: -1 },
  { id: 'N09', issue: 'DEMO-29', field: 'Agent ID', value: 'Code-Bot' },
  { id: 'N10', issue: 'DEMO-25', field: 'Due date', value: '2026-02-30', offline: true },
];
export function expectedFile() {
  const live = liveBook();
  return {
    /** The fixture files themselves, read offline. */
    offline: expectedBook(),
    /**
     * What a sandbox load should give after a complete seed, with every account mapped, the seed
     * run as a person, the manual cases set and no board read. Sprints come from the board you choose.
     */
    live,
    /** What each manual case changes in the live load. Nothing, when it is offline only. */
    manualEffects: Object.fromEntries(manualCases.map((m) => [m.id, m.offline ? [] : differences(live, liveBook({ without: m.id }))])),
  };
}

export function accountMap(raw?: string): Record<string, string> {
  if (!raw) return {};
  const entries = JSON.parse(raw);
  if (
    !entries ||
    typeof entries !== 'object' ||
    Array.isArray(entries) ||
    Object.values(entries).some((id) => typeof id !== 'string' || !id.trim()) ||
    new Set(Object.values(entries)).size !== Object.keys(entries).length
  )
    throw new Error('Invalid sandbox account map.');
  return entries;
}
export function mappedDirectory(accounts: Record<string, string>) {
  const mapped = <T extends { accountId: string | null }>(p: T) => ({
    ...p,
    accountId: p.accountId ? (accounts[p.accountId] ?? p.accountId) : null,
  });
  return {
    ...sandboxDirectory,
    people: sandboxDirectory.people.map(mapped),
    agentIdentities: sandboxDirectory.agentIdentities.map(mapped),
  };
}

function route(workflow: WorkflowDefinition, start: string, end: string) {
  const queue = [{ name: start, path: [] as string[] }],
    seen = new Set<string>();
  for (const { name, path } of queue) {
    if (name === end) return path;
    if (seen.has(name)) continue;
    seen.add(name);
    for (const step of workflow.transitions) if (step.from === name) queue.push({ name: step.to, path: [...path, step.to] });
  }
  return null;
}

type Fields = Record<string, unknown>;
type Change = { key: string; to: string; fields: Fields; at: number };
function transitions(notes: Set<string>) {
  const moves: Change[] = [];
  for (const { id, key, fields } of issues) {
    const type = Object.keys(JIRA_CONFIG.issueTypes).find((k) => JIRA_CONFIG.issueTypes[k] === fields.issuetype.name);
    const workflow = WORKFLOWS.find((w) => w.issueTypes.some((t) => t === type))!;
    let current = workflow.statuses[0]!.name;
    const target = fields.status.name;
    const advance = (to: string, at: number, reason?: string) => {
      const path = route(workflow, current, to);
      // A detour like Parked or a terminal Returned has no path back in the shipped template.
      if (!path || !route(workflow, to, target)) {
        notes.add(key + ' cannot replay ' + to + ' in the template workflow.');
        return;
      }
      for (const next of path) {
        const extra: Fields = {};
        if (next === 'Rejected') extra.rejectionReason = fields[mapping.rejectionReason!];
        if (
          next === 'Returned' ||
          (workflow.id === 'pdlc' &&
            workflow.statuses.findIndex((s) => s.name === current) > workflow.statuses.findIndex((s) => s.name === next))
        ) {
          extra.returnReason = {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: reason || 'Sandbox example return' }] }],
          };
        }
        moves.push({ key, to: next, fields: extra, at });
        current = next;
      }
    };
    const events = [...(histories.get(id) ?? [])].sort(
      (a, b) => Date.parse(a.created) - Date.parse(b.created) || Number(a.id) - Number(b.id),
    );
    for (const event of events) {
      const change = event.items.find((item) => item.fieldId === 'status');
      if (change?.toString)
        advance(
          change.toString,
          Date.parse(event.created),
          event.items.find((item) => item.fieldId === mapping.returnReason)?.toString ?? undefined,
        );
    }
    advance(target, Date.parse(fields.updated) > 0 ? Math.max(Date.parse(fields.updated), ...events.map((e) => Date.parse(e.created))) : 0);
  }
  return moves.sort((a, b) => a.at - b.at);
}

function encode(value: unknown, accounts: Record<string, string>, notes: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((v) => encode(v, accounts, notes));
  if (value && typeof value === 'object') {
    if ('accountId' in value) {
      const mapped = accounts[String(value.accountId)];
      if (!mapped) notes.add('Unmapped people are omitted. Map sandbox accounts before testing person and agent cases.');
      return mapped ? { accountId: mapped } : undefined;
    }
    if ('value' in value) return { value: value.value };
  }
  return value;
}

/** Logical field names and fixture keys remain symbolic until Jira assigns real ids. */
export function sandboxPlan(accounts: Record<string, string> = {}) {
  const notes = new Set([
    'Jira sets authors and timestamps. Configure test sprints separately.',
    'Review DEMO-51 and DEMO-53/54 offline. The external parent and cycle are omitted.',
    'DEMO-55 uses a shortened single-line summary. Workflow validators may require manual transitions.',
  ]);
  const keys = new Set(issues.map((i) => i.key));
  const links = new Map<string, { type: string; inward: string; outward: string }>();
  const edits: { key: string; outcome: string }[] = [];
  const create = issues.map(({ key, fields: f }) => {
    const fields: Fields = {
      summary: Array.from(f.summary.replace(/[\r\n]+/g, ' '))
        .slice(0, 240)
        .join(''),
      issuetype: { name: f.issuetype.name },
      labels: [...new Set(f.labels)],
    };
    if (f.description) fields.description = f.description;
    for (const [name, id] of Object.entries(mapping)) {
      const value = f[id];
      if (value == null || ['stageGate', 'sprint', 'returnReason', 'rejectionReason', 'acceptedBy'].includes(name)) continue;
      if (name === 'outcomeId') {
        if (typeof value === 'string' && keys.has(value)) edits.push({ key, outcome: value });
        continue;
      }
      if (manualCases.some((m) => m.issue === key && m.field === fx.fields.find((field) => field.id === id)?.name)) continue;
      const encoded = encode(value, accounts, notes);
      if (encoded !== undefined) fields[name] = typeof encoded === 'string' ? encoded.trim() : encoded;
    }
    if (key === 'DEMO-6' || key === 'DEMO-7') fields.deliverableId = key === 'DEMO-6' ? 'TD-1004' : 'TD-1007';
    for (const l of f.issuelinks) {
      const inward = l.inwardIssue?.key ?? key,
        outward = l.outwardIssue?.key ?? key;
      if (keys.has(inward) && keys.has(outward)) links.set(l.id, { type: l.type.name, inward, outward });
    }
    const parent = f.parent?.key;
    return { key, fields, parent: parent && keys.has(parent) && !['DEMO-53', 'DEMO-54'].includes(key) ? parent : undefined };
  });
  const moves = transitions(notes);
  return { create, edits, links: [...links.values()], moves, notes: [...notes], manualCases };
}

/** Every account in the fixtures, mapped to itself: the sandbox with a complete account map. */
export const allAccounts = (() => {
  const found: Record<string, string> = {};
  const visit = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    if ('accountId' in v && typeof v.accountId === 'string') found[v.accountId] = v.accountId;
    Object.values(v).forEach(visit);
  };
  visit(issues);
  return found;
})();

/**
 * The book as Jira would hold it after the seed: the plan's own creates, edits, links and moves,
 * then the manual cases. It assumes that every planned transition is allowed. It is worked out
 * here, not read from a site, so the first real load is what proves it.
 */
export function liveBook({ without }: { without?: string } = {}): Book {
  const plan = sandboxPlan(allAccounts);
  const at = (minutes: number) => new Date(Date.parse('2026-11-20T09:00:00.000Z') + minutes * 1000).toISOString();
  const statusOf = (name: string) => fx.statuses.find((s) => s.name === name)!;
  const live = new Map<string, JiraIssue>();
  for (const [index, item] of plan.create.entries()) {
    const source = issues.find((i) => i.key === item.key)!;
    const type = Object.keys(JIRA_CONFIG.issueTypes).find((k) => JIRA_CONFIG.issueTypes[k] === source.fields.issuetype.name);
    const workflow = WORKFLOWS.find((w) => w.issueTypes.some((t) => t === type))!;
    const custom = Object.fromEntries(
      Object.entries(item.fields).flatMap(([name, value]) => (['summary', 'issuetype', 'description', 'labels'].includes(name) ? [] : [[mapping[name]!, value]])),
    );
    const parent = item.parent ? live.get(item.parent)! : undefined;
    live.set(item.key, {
      id: String(50001 + index),
      key: 'DEMO-' + (index + 1),
      fields: {
        assignee: null,
        ...custom,
        summary: item.fields.summary,
        description: item.fields.description ?? null,
        labels: item.fields.labels,
        issuetype: source.fields.issuetype,
        project: source.fields.project,
        status: statusOf(workflow.statuses[0]!.name),
        reporter: null,
        created: at(index),
        updated: at(index),
        resolutiondate: null,
        issuelinks: [],
        ...(parent ? { parent: { id: parent.id, key: parent.key, fields: {} } } : {}),
      },
    } as unknown as JiraIssue);
  }
  const fieldsOf = (key: string) => live.get(key)!.fields as unknown as Record<string, unknown>;
  for (const { key, outcome } of plan.edits) fieldsOf(key)[mapping.outcomeId!] = live.get(outcome)!.key;
  for (const [index, l] of plan.links.entries()) {
    const [inward, outward] = [live.get(l.inward)!, live.get(l.outward)!];
    const link = { id: String(70001 + index), type: { name: l.type } };
    const end = (i: JiraIssue) => ({ id: i.id, key: i.key, fields: {} });
    (inward.fields.issuelinks as unknown[]).push({ ...link, outwardIssue: end(outward) });
    (outward.fields.issuelinks as unknown[]).push({ ...link, inwardIssue: end(inward) });
  }
  const liveHistories = new Map<string, JiraChangelogHistory[]>([...live.values()].map((i) => [i.id, []]));
  for (const [index, move] of plan.moves.entries()) {
    const issue = live.get(move.key)!;
    const [from, to] = [issue.fields.status, statusOf(move.to)];
    const created = at(200 + index);
    const changed = Object.entries(move.fields).map(([name, value]) => {
      fieldsOf(move.key)[mapping[name]!] = value;
      const text = JSON.stringify(value).match(/"text":"([^"]*)"/)?.[1] ?? null;
      return { field: name, fieldId: mapping[name]!, from: null, fromString: null, to: null, toString: text };
    });
    liveHistories.get(issue.id)!.push({
      id: String(90001 + index),
      created,
      author: { accountId: 'seed-person', accountType: 'atlassian', displayName: 'Seed person' },
      items: [...changed, { field: 'status', fieldId: 'status', from: from.id, fromString: from.name, to: to.id, toString: to.name }],
    } as unknown as JiraChangelogHistory);
    Object.assign(issue.fields, { status: to, updated: created });
  }
  for (const m of manualCases) {
    if (m.offline || m.id === without) continue;
    const field = fx.fields.find((f) => f.name === m.field)!;
    const select = typeof m.value === 'string' && ['Risk Tier', 'Pod'].includes(m.field);
    fieldsOf(m.issue)[field.id] = select ? { value: m.value } : m.value;
  }
  return normalised([...live.values()], liveHistories, []);
}
