/**
 * The acceptance rules (packet 15, 3.2), as one table a reviewer can read beside `delivery/phase-2/normaliser-cases.md`.
 * Each rule says which record and field it checks, where the expected value comes from (a Jira field, a PTS column),
 * the rule in a line, the case or packet it comes from, and which issues the value depends on (rule 5). `expected`
 * works the value out from what was read again; the database's value is the record's column of the same name.
 *
 * Also here: the states, the reasons a check may be deferred, and how the overall result is decided (rule 3).
 */
import { CORE_ROLES, PDLC_STAGES } from '@/lib/config/pdlc';
import { WORKFLOWS, type IssueTypeId } from '@/lib/jira/template';
import type { JiraIssue } from '@/lib/sync/jira/types';
import type { Book } from './book';
import { amount, date, instant, labels, option, person, text } from './read';
import type { AcceptanceOutput, Result, Value } from './types';

/** Every comparison ends in one of these. */
export const STATES = ['match', 'different', 'not checked', 'deferred', 'not applicable'] as const;
export type State = (typeof STATES)[number];

/**
 * The only reasons a check may be deferred (rule 3, N5). Any other reason is a fault in the script (test A29).
 */
export const DEFERRED_REASONS = {
  'owner-pts': {
    why: 'The deliverable owner moves to the PTS (decision 18). The Jira assignee is not the answer.',
    until: 'The PTS extract carries the deliverable owner: a file of the extract has the column named in PTS_OWNER_COLUMN.',
  },
  'held-slot': {
    why: 'The sync holds this slot.',
    until: 'A person releases the hold (npm run sync:held -- --release).',
  },
} as const satisfies Record<string, { why: string; until: string }>;
export type DeferredReasonId = keyof typeof DEFERRED_REASONS;

/** A deferred item, checked against the list: an unknown reason throws, so a test that reaches it fails. */
export function deferral(what: string, reason: DeferredReasonId): AcceptanceOutput['deferred'][number] {
  const known = (DEFERRED_REASONS as Record<string, { why: string; until: string } | undefined>)[reason];
  if (!Object.hasOwn(DEFERRED_REASONS, reason) || !known) throw new Error(`deferred is used with a reason that is not in DEFERRED_REASONS: ${String(reason)}`);
  return { what, reason, why: known.why, until: known.until };
}

/** A PTS row as the extract has it: column to text, an empty cell null. */
export type PtsRow = Readonly<Record<string, string | null>>;

/** What a rule reads. */
export interface Subject {
  /** The issue, with every field, for a Jira record. */
  issue?: JiraIssue;
  /** The extract's row, for a PTS record. */
  row?: PtsRow;
  /** For a deliverable: its latest status row and its live link in the extract, by ref. */
  status?: PtsRow;
  link?: PtsRow;
}

export type RecordKind = 'deliverable' | 'outcome' | 'workItem' | 'evidence' | 'raid' | 'milestone' | 'workProduct' | 'ptsRequest' | 'reportedStatus';

export interface Rule {
  record: RecordKind;
  field: string;
  /** Where the expected value comes from. */
  source: string;
  rule: string;
  from: string;
  dependsOn: string;
  /** Logical Jira fields the rule reads. Without a required one it is `not checked`; without a built-in one `not applicable`. */
  needs?: readonly string[];
  /** Instead of comparing: deferred for this reason (the owner, until the PTS carries it). */
  deferred?: DeferredReasonId;
  expected(s: Subject, book: Book): Value;
}

export const NO_SUMMARY = '(no summary recorded in Jira)';
const summary = (s: Subject, b: Book) => text(b.summary(s.issue!)) ?? NO_SUMMARY;
const oneOf = (value: unknown, allowed: readonly string[]) => {
  const v = option(value);
  return v && allowed.includes(v) ? v : null;
};
/** The written deliverable a record stands under, as its row id (C2, C7). */
const parentDeliverable = (s: Subject, book: Book) => {
  const d = book.resolve(s.issue!);
  return d ? 'jira-' + d.id : null;
};
const WORK_PRODUCTS = PDLC_STAGES.flatMap((stage) => stage.workProducts.map((wp) => ({ stageId: stage.id, id: wp.id, label: wp.label })));
/** The slot a Work Product issue names: its type label among its deliverable's stages. */
export function workProductSlot(issue: JiraIssue, book: Book): { runId: string; stageId: string; id: string } | null {
  const parent = book.parent(issue);
  if (!parent || !book.written(parent)) return null;
  const label = option(book.get(issue, 'workProductType'));
  const def = WORK_PRODUCTS.find((w) => w.label === label);
  return def ? { runId: 'jira-' + parent.id, stageId: def.stageId, id: def.id } : null;
}
/** A document link the app keeps: http or https, with no user name or password in it. */
export function documentLink(value: unknown): string | null {
  const raw = text(value);
  if (!raw || !/^https?:\/\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

/**
 * A status name to its stored value, read from the template's workflow for the issue type: the quoted value in each
 * status's `mapsTo` (review 15.1 nit), so the check stays in step with the template.
 */
export function statusValues(type: IssueTypeId): Readonly<Record<string, string>> {
  const flow = WORKFLOWS.find((w) => w.issueTypes.includes(type));
  if (!flow) throw new Error(`The template has no workflow for ${type}.`);
  return Object.fromEntries(
    flow.statuses.map((st) => {
      const value = /'([^']+)'/.exec(st.mapsTo ?? '')?.[1];
      if (!value) throw new Error(`The template gives no stored value for the ${type} status ${st.name}.`);
      return [st.name, value];
    }),
  );
}
const RAID_STATUS = statusValues('raid');
const MILESTONE_STATUS = statusValues('milestone');

export const RULES: readonly Rule[] = [
  // Deliverable: a Tech Deliverable issue the app writes.
  { record: 'deliverable', field: 'ref', source: 'Jira: Deliverable ID', rule: 'The Deliverable ID, trimmed; valid only as TD-<digits>', from: 'C2, N01, N02', dependsOn: 'the issue', needs: ['deliverableId'], expected: (s, b) => b.ref(s.issue!) },
  { record: 'deliverable', field: 'title', source: 'Jira: Summary', rule: 'The summary, trimmed; empty is the constant text', from: 'C31, N12', dependsOn: 'the issue', expected: summary },
  {
    record: 'deliverable',
    field: 'parentNode',
    source: 'Jira: Parent',
    rule: 'The parent Initiative, as its row id; no parent, or another parent type, is none',
    from: 'N27, N28, C31',
    dependsOn: 'the issue and its parent',
    expected: (s, b) => {
      const p = b.parent(s.issue!);
      return p && b.type(p) === 'initiative' ? 'jira-' + p.id : null;
    },
  },
  { record: 'deliverable', field: 'riskTier', source: 'Jira: Risk Tier', rule: 'The option when it is T1 to T4, otherwise none', from: 'N04, N05', dependsOn: 'the issue', needs: ['riskTier'], expected: (s, b) => oneOf(b.get(s.issue!, 'riskTier'), ['T1', 'T2', 'T3', 'T4']) },
  {
    record: 'deliverable',
    field: 'pod',
    source: 'Jira: Pod of its Epics',
    rule: 'The pod of its first Epic, by key, whose Pod option the pod table knows',
    from: 'C4, N06, N20',
    dependsOn: 'the issue and the Epics that carry its Deliverable ID',
    needs: ['pod', 'deliverableId'],
    expected: (s, b) => {
      const ref = b.ref(s.issue!);
      for (const epic of ref ? b.epics(ref) : []) {
        const pod = b.pod(b.get(epic, 'pod'));
        if (pod) return pod;
      }
      return null;
    },
  },
  { record: 'deliverable', field: 'stage', source: 'Jira: Status and its history', rule: 'The last status change to a stage; else the present status; Closed with no history is the last stage', from: 'N50, N55, N56, C22, C28', dependsOn: 'the issue', expected: (s, b) => b.stage(s.issue!) },
  { record: 'deliverable', field: 'plannedStart', source: 'Jira: Start date', rule: 'The date, when it is a calendar date', from: 'N10', dependsOn: 'the issue', needs: ['startDate'], expected: (s, b) => date(b.get(s.issue!, 'startDate')) },
  { record: 'deliverable', field: 'plannedEnd', source: 'Jira: Due date', rule: 'The date, when it is a calendar date', from: 'N10', dependsOn: 'the issue', needs: ['dueDate'], expected: (s, b) => date(b.get(s.issue!, 'dueDate')) },
  { record: 'deliverable', field: 'governanceMode', source: 'Jira: Governance Mode', rule: 'The option when it is standard or light, otherwise none', from: 'N59', dependsOn: 'the issue', needs: ['governanceMode'], expected: (s, b) => oneOf(b.get(s.issue!, 'governanceMode'), ['standard', 'light']) },
  {
    record: 'deliverable',
    field: 'coreFourSeats',
    source: 'Jira: Product Manager, Tech Lead, Risk Lead, UX Design Lead',
    rule: 'Each seat that holds a person, as role=person; an app account is no person',
    from: 'N60, C31',
    dependsOn: 'the issue',
    needs: CORE_ROLES.map((r) => 'core.' + r),
    expected: (s, b) => CORE_ROLES.flatMap((role) => {
      const who = person(b.get(s.issue!, 'core.' + role), b.directory);
      return who ? [role + '=' + who] : [];
    }),
  },
  { record: 'deliverable', field: 'owner', source: 'PTS: the column PTS_OWNER_COLUMN', rule: 'Deferred while the extract has no such column; never the Jira assignee', from: 'decision 18, A23', dependsOn: 'the extract', deferred: 'owner-pts', expected: () => null },
  { record: 'deliverable', field: 'request', source: 'PTS: investment_request_links.csv', rule: 'The request of the live link whose target is this Deliverable ID', from: 'packet 2.4, applyPortfolioAssignments', dependsOn: 'the extract', expected: (s) => s.link?.ir_ref?.trim() ?? null },
  { record: 'deliverable', field: 'reportedRag', source: 'PTS: reported_status.csv', rule: 'The RAG of the latest status row (by period end) of this Deliverable ID', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => s.status?.rag?.trim().toLowerCase() ?? null },
  { record: 'deliverable', field: 'reportedOn', source: 'PTS: reported_status.csv', rule: 'The UTC date of reported_at of that row', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => instant(s.status?.reported_at ?? null)?.slice(0, 10) ?? null },
  {
    record: 'deliverable',
    field: 'reportedCommentary',
    source: 'PTS: reported_status.csv, else Jira: RAG Commentary',
    rule: 'The commentary of that row when there is one (empty when it has none); otherwise the Jira field as plain text',
    from: 'applyPortfolioAssignments, N14',
    dependsOn: 'the issue and the extract',
    needs: ['ragCommentary'],
    expected: (s, b) => (s.status ? (s.status.commentary ?? '') : (text(b.get(s.issue!, 'ragCommentary')) ?? '')),
  },
  {
    record: 'deliverable',
    field: 'forecastEnd',
    source: 'PTS: reported_status.csv, else Jira: Forecast End',
    rule: 'The forecast end of that row when there is one; otherwise the Jira date',
    from: 'applyPortfolioAssignments',
    dependsOn: 'the issue and the extract',
    needs: ['forecastEnd'],
    expected: (s, b) => (s.status ? date(s.status.forecast_end) : date(b.get(s.issue!, 'forecastEnd'))),
  },

  // Outcome.
  { record: 'outcome', field: 'ref', source: 'Jira: Key', rule: 'The issue key', from: 'C2', dependsOn: 'the issue', expected: (s) => s.issue!.key },
  { record: 'outcome', field: 'title', source: 'Jira: Summary', rule: 'The summary, trimmed', from: 'C31', dependsOn: 'the issue', expected: summary },
  { record: 'outcome', field: 'deliverable', source: 'Jira: Parent', rule: 'The parent Tech Deliverable, when the app writes it, as its row id', from: 'C2, C7', dependsOn: 'the issue and its parent', expected: parentDeliverable },
  { record: 'outcome', field: 'weight', source: 'Jira: Weight', rule: 'A number not below 0; empty, negative or not a number is none (0 stays 0)', from: 'N73, A05', dependsOn: 'the issue', needs: ['weight'], expected: (s, b) => amount(b.get(s.issue!, 'weight')) },
  { record: 'outcome', field: 'dueDate', source: 'Jira: Due date', rule: 'The date, when it is a calendar date', from: 'N10', dependsOn: 'the issue', needs: ['dueDate'], expected: (s, b) => date(b.get(s.issue!, 'dueDate')) },
  { record: 'outcome', field: 'acceptanceOwner', source: 'Jira: Assignee', rule: 'The assignee when that is a person', from: 'C3', dependsOn: 'the issue', expected: (s, b) => person(s.issue!.fields.assignee, b.directory) },

  // Work item: Themes, Initiatives, Tech Deliverables, Epics, story-level items, sub-tasks and RAID items.
  { record: 'workItem', field: 'type', source: 'Jira: Issue type', rule: 'The type id of the type name, in any case', from: 'C1', dependsOn: 'the issue', expected: (s, b) => b.type(s.issue!) },
  { record: 'workItem', field: 'summary', source: 'Jira: Summary', rule: 'The summary, trimmed; empty is the constant text', from: 'N12, C31', dependsOn: 'the issue', expected: summary },
  { record: 'workItem', field: 'status', source: 'Jira: Status', rule: 'The status name as Jira sends it', from: 'C14', dependsOn: 'the issue', expected: (s) => s.issue!.fields.status?.name ?? null },
  { record: 'workItem', field: 'deliverable', source: 'Jira: Deliverable ID', rule: 'The Deliverable ID as typed, trimmed', from: 'C2, N02, N22, N23', dependsOn: 'the issue', needs: ['deliverableId'], expected: (s, b) => b.typedRef(s.issue!) },
  { record: 'workItem', field: 'parent', source: 'Jira: Parent', rule: "The parent's key, found by id; out of scope, the key in the reference", from: 'C5, N23 to N26', dependsOn: 'the issue and its parent chain', expected: (s, b) => b.parentKey(s.issue!) },
  {
    record: 'workItem',
    field: 'assignee',
    source: 'Jira: Assignee, Assignee Type, Agent ID',
    rule: 'type:id; the type field decides, else an app account is an agent; an agent by a valid Agent ID, then by account',
    from: 'N30 to N36, N09',
    dependsOn: 'the issue',
    needs: ['assigneeType', 'agentId'],
    expected: (s, b) => {
      const a = b.assignee(s.issue!);
      return a.type + ':' + (a.id ?? 'none');
    },
  },
  { record: 'workItem', field: 'pod', source: 'Jira: Pod', rule: 'The pod whose Jira option is the value; an unknown pod is none', from: 'N06', dependsOn: 'the issue', needs: ['pod'], expected: (s, b) => b.pod(b.get(s.issue!, 'pod')) },
  { record: 'workItem', field: 'points', source: 'Jira: Story point estimate (or Story Points)', rule: 'A number not below 0, otherwise none', from: 'N07, N08', dependsOn: 'the issue', needs: ['points'], expected: (s, b) => amount(b.get(s.issue!, 'points')) },
  { record: 'workItem', field: 'dueDate', source: 'Jira: Due date', rule: 'The date, when it is a calendar date', from: 'N10', dependsOn: 'the issue', needs: ['dueDate'], expected: (s, b) => date(b.get(s.issue!, 'dueDate')) },
  { record: 'workItem', field: 'labels', source: 'Jira: Labels', rule: 'The labels without repeats, in their order', from: 'N13', dependsOn: 'the issue', expected: (s) => labels(s.issue!.fields.labels) },

  // Evidence.
  { record: 'evidence', field: 'kind', source: 'Jira: Evidence Kind', rule: 'The option', from: 'C6', dependsOn: 'the issue', needs: ['evidenceKind'], expected: (s, b) => option(b.get(s.issue!, 'evidenceKind')) },
  {
    record: 'evidence',
    field: 'deliverable',
    source: 'Jira: Parent, else the Evidences links (both directions)',
    rule: 'The parent decides (not written: none); without one, the first linked work item of any work type by key, then the first linked written Outcome',
    from: 'C25, C7, N67, N68',
    dependsOn: 'the issue, its parent, the issues it links to and their parent chains',
    expected: (s, b) => {
      const d = b.evidence(s.issue!).deliverable;
      return d ? 'jira-' + d.id : null;
    },
  },
  {
    record: 'evidence',
    field: 'outcome',
    source: 'Jira: Evidences links (both directions)',
    rule: 'The first linked written Outcome by key that is not in another deliverable, as its row id',
    from: 'N67, C25, C26',
    dependsOn: 'the issue and the issues it links to',
    expected: (s, b) => {
      const o = b.evidence(s.issue!).outcome;
      return o ? 'jira-' + o.id : null;
    },
  },
  {
    record: 'evidence',
    field: 'workItem',
    source: 'Jira: Evidences links (both directions)',
    rule: 'The first linked work item by key that is not in another deliverable',
    from: 'N67, C25, C26',
    dependsOn: 'the issue and the issues it links to',
    expected: (s, b) => b.evidence(s.issue!).workItem?.key ?? null,
  },
  {
    record: 'evidence',
    field: 'result',
    source: 'Jira: Evidence Result, Evidence Conditions',
    rule: 'The option; conditional with no conditions is pending',
    from: 'N66, C19',
    dependsOn: 'the issue',
    needs: ['evidenceResult', 'evidenceConditions'],
    expected: (s, b) => {
      const result = option(b.get(s.issue!, 'evidenceResult'));
      return result === 'conditional' && !text(b.get(s.issue!, 'evidenceConditions')) ? 'pending' : result;
    },
  },
  { record: 'evidence', field: 'observedAt', source: 'Jira: Observed At', rule: 'The instant, in UTC', from: 'N11, C24', dependsOn: 'the issue', needs: ['observedAt'], expected: (s, b) => instant(b.get(s.issue!, 'observedAt')) },

  // RAID item.
  { record: 'raid', field: 'kind', source: 'Jira: RAID Kind', rule: 'The option when it is a RAID kind, otherwise risk', from: 'N69, C24', dependsOn: 'the issue', needs: ['raidKind'], expected: (s, b) => oneOf(b.get(s.issue!, 'raidKind'), ['risk', 'assumption', 'issue', 'dependency']) ?? 'risk' },
  { record: 'raid', field: 'title', source: 'Jira: Summary', rule: 'The summary, trimmed', from: 'C31', dependsOn: 'the issue', expected: summary },
  { record: 'raid', field: 'deliverable', source: 'Jira: Parent', rule: 'The parent Tech Deliverable, when the app writes it, as its row id', from: 'C7', dependsOn: 'the issue and its parent', expected: parentDeliverable },
  { record: 'raid', field: 'owner', source: 'Jira: Assignee', rule: 'The assignee when that is a person', from: 'C3', dependsOn: 'the issue', expected: (s, b) => person(s.issue!.fields.assignee, b.directory) },
  { record: 'raid', field: 'severity', source: 'Jira: Severity', rule: 'The option when it is a severity, otherwise none', from: 'C15', dependsOn: 'the issue', needs: ['severity'], expected: (s, b) => oneOf(b.get(s.issue!, 'severity'), ['critical', 'high', 'medium', 'low']) },
  {
    record: 'raid',
    field: 'status',
    source: 'Jira: Status',
    rule: 'Identified and Assessed are open, Mitigating mitigating, Closed closed; any other status is open',
    from: 'C14',
    dependsOn: 'the issue',
    expected: (s) => RAID_STATUS[s.issue!.fields.status?.name ?? ''] ?? 'open',
  },
  { record: 'raid', field: 'mitigationDue', source: 'Jira: Due date', rule: 'The date, when it is a calendar date', from: 'N10', dependsOn: 'the issue', needs: ['dueDate'], expected: (s, b) => date(b.get(s.issue!, 'dueDate')) },

  // Milestone.
  { record: 'milestone', field: 'title', source: 'Jira: Summary', rule: 'The summary, trimmed', from: 'C31', dependsOn: 'the issue', expected: summary },
  { record: 'milestone', field: 'deliverable', source: 'Jira: Parent', rule: 'The parent Tech Deliverable, when the app writes it, as its row id', from: 'C7', dependsOn: 'the issue and its parent', expected: parentDeliverable },
  { record: 'milestone', field: 'date', source: 'Jira: Due date', rule: 'The date, when it is a calendar date; none otherwise', from: 'C24', dependsOn: 'the issue', needs: ['dueDate'], expected: (s, b) => date(b.get(s.issue!, 'dueDate')) },
  {
    record: 'milestone',
    field: 'status',
    source: 'Jira: Status',
    rule: 'Planned, Met and Missed in lower case; any other status is planned',
    from: 'C14',
    dependsOn: 'the issue',
    expected: (s) => MILESTONE_STATUS[s.issue!.fields.status?.name ?? ''] ?? 'planned',
  },

  // Work Product: the slot a Work Product issue fills.
  {
    record: 'workProduct',
    field: 'slot',
    source: 'Jira: Parent, Work Product Type',
    rule: 'The deliverable run and work product its type names; the issue key fills that slot',
    from: 'packet 11.5',
    dependsOn: 'the issue and its parent',
    needs: ['workProductType'],
    expected: (s, b) => {
      const slot = workProductSlot(s.issue!, b);
      return slot ? slot.runId + '/' + slot.id : null;
    },
  },
  { record: 'workProduct', field: 'stage', source: 'Jira: Work Product Type', rule: 'The stage whose work products include the type', from: 'packet 11.5', dependsOn: 'the issue and its parent', needs: ['workProductType'], expected: (s, b) => workProductSlot(s.issue!, b)?.stageId ?? null },
  {
    record: 'workProduct',
    field: 'state',
    source: 'Jira: Status, Assignee, Document Link',
    rule: 'Drafted is drafted; Complete is complete only with an owner and a usable link; anything else is missing',
    from: 'packet 11.5',
    dependsOn: 'the issue',
    needs: ['documentLink'],
    expected: (s, b) => {
      const status = s.issue!.fields.status?.name;
      if (status === 'Drafted') return 'drafted';
      if (status === 'Complete' && person(s.issue!.fields.assignee, b.directory) && documentLink(b.get(s.issue!, 'documentLink'))) return 'complete';
      return 'missing';
    },
  },
  { record: 'workProduct', field: 'owner', source: 'Jira: Assignee', rule: 'The assignee of the Work Product issue when that is a person', from: 'packet 11.5', dependsOn: 'the issue', expected: (s, b) => person(s.issue!.fields.assignee, b.directory) },
  { record: 'workProduct', field: 'documentLink', source: 'Jira: Document Link', rule: 'An http or https address with no user name or password, as a URL writes it', from: 'packet 11.5', dependsOn: 'the issue', needs: ['documentLink'], expected: (s, b) => documentLink(b.get(s.issue!, 'documentLink')) },

  // PTS request: investment_requests.csv.
  { record: 'ptsRequest', field: 'title', source: 'PTS: title', rule: 'The title, trimmed', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => text(s.row!.title) },
  { record: 'ptsRequest', field: 'owner', source: 'PTS: owner_email', rule: 'The person whose email is the address in lower case; none when nobody has it', from: 'packet 2.4', dependsOn: 'the extract', expected: (s, b) => b.directory.personByEmail.get((s.row!.owner_email ?? '').trim().toLowerCase()) ?? null },
  { record: 'ptsRequest', field: 'activityRisk', source: 'PTS: activity_risk', rule: 'The value in lower case', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => s.row!.activity_risk?.trim().toLowerCase() ?? null },
  { record: 'ptsRequest', field: 'status', source: 'PTS: status', rule: 'The value in lower case', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => s.row!.status?.trim().toLowerCase() ?? null },
  { record: 'ptsRequest', field: 'approvedOn', source: 'PTS: approved_on', rule: 'The date', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => date(s.row!.approved_on) },

  // Reported status: reported_status.csv. Its target and period are the record's key, compared in the counts.
  { record: 'reportedStatus', field: 'rag', source: 'PTS: rag', rule: 'The value in lower case', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => s.row!.rag?.trim().toLowerCase() ?? null },
  { record: 'reportedStatus', field: 'commentary', source: 'PTS: commentary', rule: 'The text; empty and none are the same', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => s.row!.commentary ?? null },
  { record: 'reportedStatus', field: 'forecastEnd', source: 'PTS: forecast_end', rule: 'The date', from: 'packet 2.4', dependsOn: 'the extract', expected: (s) => date(s.row!.forecast_end) },
];

/** The core tables of section 3.1 that hold one row for an issue. */
export const CORE_TABLES = [
  'core.pm_node',
  'core.work_item',
  'core.deliverable',
  'core.pdlc_run',
  'core.outcome',
  'core.raid_item',
  'core.milestone',
  'core.acceptance_criterion',
  'core.dependency',
  'core.evidence',
  'core.pdlc_work_product',
] as const;
export type CoreTable = (typeof CORE_TABLES)[number];

/** An error of a sync run, as `sync.sync_run.errors` holds it. */
export interface RunError {
  issueKey?: string;
  code?: string;
  field?: string;
}

const UNREADABLE = { code: 'unreadable', field: 'issue' };
const UNRESOLVED = { code: 'unresolved-deliverable', field: 'deliverableId' };
const BAD_REF = [
  { code: 'invalid-pattern', field: 'deliverableId' },
  { code: 'missing-required', field: 'deliverableId' },
  { code: 'duplicate-ref', field: 'deliverableId' },
  { code: 'missing-required', field: 'pdlcStage' },
];
const EVIDENCE_NEEDS = ['evidenceKind', 'evidenceResult', 'sourceSystem'].flatMap((field) => [
  { code: 'missing-required', field },
  { code: 'unknown-option', field },
]);

/**
 * The errors that leave an issue's row of a table out (rule 4, review 15.1 M3), from the cases: a bad, missing or
 * duplicate Deliverable ID, or no stage (N01 to N03, N21, N55); a child of a deliverable that is not written (C7, N68);
 * a dependency without both links, or on itself (N71, C26); evidence without its kind, result, source or source ref
 * (C6); a Work Product with no slot, or one of two for a slot (packet 11.5); and an issue that could not be read. Only
 * these explain a missing row; any other error names a problem in a row that is still written. A row that is there
 * although one of these names its issue is a difference. `rules.sync.test.ts` ties the list to what the sync leaves out.
 */
export const ROW_DROPPING: Readonly<Record<CoreTable, ReadonlyArray<{ code: string; field?: string }>>> = {
  'core.pm_node': [UNREADABLE],
  'core.work_item': [UNREADABLE],
  'core.deliverable': [UNREADABLE, ...BAD_REF],
  'core.pdlc_run': [UNREADABLE, ...BAD_REF],
  'core.outcome': [UNREADABLE, UNRESOLVED],
  'core.raid_item': [UNREADABLE, UNRESOLVED],
  'core.milestone': [UNREADABLE, UNRESOLVED],
  'core.acceptance_criterion': [UNREADABLE, UNRESOLVED],
  'core.dependency': [UNREADABLE, UNRESOLVED, { code: 'missing-link' }, { code: 'self-dependency', field: 'Needs' }],
  'core.evidence': [UNREADABLE, UNRESOLVED, ...EVIDENCE_NEEDS, { code: 'missing-required', field: 'sourceRef' }],
  'core.pdlc_work_product': [
    UNREADABLE,
    UNRESOLVED,
    { code: 'missing-required', field: 'workProductType' },
    { code: 'unknown-option', field: 'workProductType' },
    { code: 'duplicate-ref', field: 'workProductType' },
  ],
};

/** Whether an error leaves the issue's row of the table out. */
export function dropsRow(table: CoreTable, error: RunError): boolean {
  return ROW_DROPPING[table].some((d) => d.code === error.code && (d.field === undefined || d.field === error.field));
}

/** Records whose fields this table does not cover, with the reason. */
export const NOT_CHECKED_FIELDS: ReadonlyArray<{ what: string; reason: string }> = [];

/**
 * The overall result (rule 3). `run the sync and try again` when more than 10% of the sample changed since the sync.
 * `pass` only when nothing is different, not checked, deferred, left out or changed since; `pass with exceptions`
 * when nothing is different or not checked, and something is deferred, left out or changed since. Otherwise a
 * failure. An empty source is never a pass: the caller lists it as not checked.
 */
export function overallResult(o: Pick<AcceptanceOutput, 'counts' | 'fields' | 'notChecked' | 'deferred' | 'leftOut' | 'changedSince'>, changedShare: number): Result {
  if (changedShare > 0.1) return 'run the sync and try again';
  if (o.fields.length || o.counts.some((c) => c.state !== 'match') || o.notChecked.length) return 'fail';
  if (o.deferred.length || o.leftOut.length || o.changedSince.length) return 'pass with exceptions';
  return 'pass';
}

/** 0 for pass, 2 for pass with exceptions, 1 for anything else. */
export function exitCode(result: Result): number {
  return result === 'pass' ? 0 : result === 'pass with exceptions' ? 2 : 1;
}
