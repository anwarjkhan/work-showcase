import { WORKFLOWS, type WorkflowDefinition } from '@/lib/jira/template';
import { JIRA_CONFIG } from '@/lib/config/jira';
import * as fx from './fixtures';
import type { JiraDirectory } from './directory';
import { resolveFieldMap } from './fields';
import { normaliseJira } from './normalise';
import { buildStatusMap } from './normalise/status-map';
import type { JiraChangelogHistory } from './types';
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

export function expectedBook() {
  const { counts, errors, findings } = normaliseJira({
    mode: 'backfill',
    runAt: '2026-11-20T12:00:00.000Z',
    config: JIRA_CONFIG,
    fieldMap: mapping,
    statusMap: buildStatusMap(fx.statuses),
    directory: sandboxDirectory,
    issues: pages,
    changelogs: histories,
    sprints: fx.sprints.values,
    users: fx.users.response.values,
    previousKeys: new Map(),
  });
  return { counts, errors: byCode(errors), findings: byCode(findings) };
}
export const sandboxIssues = issues;

export const manualCases = [
  {
    id: 'N02',
    issue: 'DEMO-6',
    field: 'Deliverable ID',
    value: 'td-1004',
    affects: ['skipped.deliverable', 'deliverable', 'invalid-pattern'],
  },
  { id: 'N03', issue: 'DEMO-7', field: 'Deliverable ID', value: null, affects: ['skipped.deliverable', 'deliverable', 'missing-required'] },
  { id: 'N04', issue: 'DEMO-27', field: 'Risk Tier', value: 'Tier 4', affects: ['unknown-option'] },
  { id: 'N06', issue: 'DEMO-26', field: 'Pod', value: 'Pod Zeta', affects: ['unknown-pod'] },
  { id: 'N08', issue: 'DEMO-24', field: 'Story point estimate', value: -1, affects: ['out-of-range'] },
  { id: 'N09', issue: 'DEMO-29', field: 'Agent ID', value: 'Code-Bot', affects: ['invalid-pattern'] },
  { id: 'N10', issue: 'DEMO-25', field: 'Due date', value: '2026-02-30', affects: ['invalid-date'] },
];
export function expectedFile() {
  return {
    ...expectedBook(),
    manualCases: manualCases.map((m) => m.id),
    manualEffects: Object.fromEntries(manualCases.map((m) => [m.id, m.affects])),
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
