/**
 * What the acceptance check knows about Jira after reading it again: every open issue of the projects (the index,
 * with the few fields the counts and joins need), the sampled issues in full, and the deliverables' histories. The
 * joins are worked out here from `normaliser-cases.md` (C2 to C5, C10, C22, C25, N20 to N28, N30 to N36, N50 to N56),
 * independently of the sync's normaliser (packet 15, rule 2).
 */
import { JIRA_CONFIG } from '@/lib/config/jira';
import { PDLC_STAGES } from '@/lib/config/pdlc';
import type { JiraChangelogHistory, JiraIssue } from '@/lib/sync/jira/types';
import { accountOf, option, text, type Directory } from './read';

export const DELIVERABLE_REF = /^TD-\d+$/;
const AGENT_ID = /^[a-z][a-z0-9-]{2,63}$/;
const typeIds = new Map(Object.entries(JIRA_CONFIG.issueTypes).map(([id, name]) => [name.toLowerCase(), id]));
const STAGE_BY_NAME = new Map<string, string>(Object.entries(JIRA_CONFIG.pdlcStatuses));
const LAST_STAGE = PDLC_STAGES[PDLC_STAGES.length - 1]!.id;

/** Issue type id from its name, in any case; `Subtask` is Sub-task (C1). */
export function typeIdOf(name: unknown): string | null {
  if (typeof name !== 'string') return null;
  const lower = name.trim().toLowerCase();
  return typeIds.get(lower) ?? (lower === 'subtask' ? 'sub-task' : null);
}

/** Keys sort by project, then by number: DEMO-9 before DEMO-10 (C13). */
export function byKey(a: string, b: string): number {
  const [pa, na] = [a.slice(0, a.lastIndexOf('-')), Number(a.slice(a.lastIndexOf('-') + 1))];
  const [pb, nb] = [b.slice(0, b.lastIndexOf('-')), Number(b.slice(b.lastIndexOf('-') + 1))];
  return pa < pb ? -1 : pa > pb ? 1 : na - nb;
}

/** Story-level and sub-task types: the work under an Epic. */
export const STORY_TYPES = new Set(['story', 'new-feature', 'task', 'bug', 'improvement', 'spike', 'production-issue', 'sub-task']);
/** Types that become `work_item` rows (C1). */
export const WORK_ITEM_TYPES = new Set(['theme', 'initiative', 'tech-deliverable', 'epic', 'raid', ...STORY_TYPES]);

export class Book {
  /** Every open issue of the projects, with the index fields. By Jira id. */
  readonly index: ReadonlyMap<string, JiraIssue>;
  /** The sampled issues with every field the rules read. By Jira id. */
  readonly full: ReadonlyMap<string, JiraIssue>;
  readonly histories: ReadonlyMap<string, JiraChangelogHistory[]>;
  readonly map: Readonly<Record<string, string>>;
  readonly directory: Directory;
  /** Deliverable ID to the Tech Deliverable that holds it: the first by Jira id (N21). */
  readonly claimant: ReadonlyMap<string, string>;

  constructor(options: {
    index: Map<string, JiraIssue>;
    full: Map<string, JiraIssue>;
    histories: Map<string, JiraChangelogHistory[]>;
    map: Record<string, string>;
    directory: Directory;
  }) {
    this.index = options.index;
    this.full = options.full;
    this.histories = options.histories;
    this.map = options.map;
    this.directory = options.directory;
    const claimant = new Map<string, string>();
    const deliverables = [...this.index.values()].filter((i) => this.type(i) === 'tech-deliverable').sort((a, b) => Number(a.id) - Number(b.id));
    for (const d of deliverables) {
      const ref = this.ref(d);
      if (ref && !claimant.has(ref)) claimant.set(ref, d.id);
    }
    this.claimant = claimant;
  }

  /** The issue with every field when it was sampled, otherwise its index entry. */
  issue(id: string): JiraIssue | undefined {
    return this.full.get(id) ?? this.index.get(id);
  }

  type(issue: JiraIssue): string | null {
    return typeIdOf(issue.fields?.issuetype?.name);
  }

  get(issue: JiraIssue, logical: string): unknown {
    const id = this.map[logical];
    return id === undefined ? undefined : issue.fields[id];
  }

  /** The Deliverable ID as typed, trimmed (C2). */
  typedRef(issue: JiraIssue): string | null {
    return text(this.get(issue, 'deliverableId'));
  }

  /** A valid Deliverable ID: trimmed, and matching `^TD-\d+$` (N01, N02). */
  ref(issue: JiraIssue): string | null {
    const ref = this.typedRef(issue);
    return ref && DELIVERABLE_REF.test(ref) ? ref : null;
  }

  /** The parent, followed by Jira id (C5), when Jira returned it. */
  parent(issue: JiraIssue): JiraIssue | undefined {
    const id = issue.fields.parent?.id;
    return id === undefined ? undefined : this.issue(String(id));
  }

  /** The parent's key now: by id when Jira returned it, otherwise the key in the reference. */
  parentKey(issue: JiraIssue): string | null {
    const ref = issue.fields.parent;
    if (!ref) return null;
    return this.issue(String(ref.id))?.key ?? ref.key ?? null;
  }

  /** The parents up the chain, nearest first, stopping at a loop (N26). */
  ancestors(issue: JiraIssue): JiraIssue[] {
    const seen = new Set([issue.id]);
    const out: JiraIssue[] = [];
    for (let p = this.parent(issue); p && !seen.has(p.id); p = this.parent(p)) {
      seen.add(p.id);
      out.push(p);
    }
    return out;
  }

  /** The Epics that carry a Deliverable ID, by key (N20). */
  epics(ref: string): JiraIssue[] {
    return [...this.index.values()].filter((i) => this.type(i) === 'epic' && this.typedRef(i) === ref).sort((a, b) => byKey(a.key, b.key));
  }

  /**
   * The stage from the history (N50, N55, N56, C22, C28): the last status change to a PDLC stage decides. With no such
   * change, the present status when it is a stage; Closed with no history is the last stage; anything else has none.
   */
  stage(deliverable: JiraIssue): string | null {
    const histories = [...(this.histories.get(deliverable.id) ?? [])].sort((a, b) => Date.parse(a.created) - Date.parse(b.created) || Number(a.id) - Number(b.id));
    let stage: string | null = null;
    for (const h of histories)
      for (const item of h.items)
        if (item.field === 'status' && item.toString && STAGE_BY_NAME.has(item.toString)) stage = STAGE_BY_NAME.get(item.toString)!;
    if (stage) return stage;
    const present = deliverable.fields.status?.name ?? '';
    if (STAGE_BY_NAME.has(present)) return STAGE_BY_NAME.get(present)!;
    if (present === JIRA_CONFIG.pdlcClosedStatus) return LAST_STAGE;
    return null;
  }

  /** A Tech Deliverable that the app writes: its Deliverable ID is valid, it holds the claim, and it has a stage. */
  written(deliverable: JiraIssue | undefined): boolean {
    if (!deliverable || this.type(deliverable) !== 'tech-deliverable') return false;
    const ref = this.ref(deliverable);
    return Boolean(ref && this.claimant.get(ref) === deliverable.id && this.stage(this.issue(deliverable.id)!));
  }

  /** The deliverable a story-level item leads to: its Epic up the parent chain, then that Epic's claimant (N23). */
  deliverableOfWork(issue: JiraIssue): JiraIssue | undefined {
    for (const up of [issue, ...this.ancestors(issue)]) {
      const type = this.type(up);
      if (type === 'tech-deliverable') return this.written(up) ? up : undefined;
      if (type === 'epic') {
        const ref = this.typedRef(up);
        const id = ref ? this.claimant.get(ref) : undefined;
        const d = id ? this.issue(id) : undefined;
        return this.written(d) ? d : undefined;
      }
    }
    return undefined;
  }

  /** The pod an option names, by the pod table's Jira option (N06: an unknown pod is none). */
  pod(value: unknown): string | null {
    const name = option(value);
    return name ? (this.directory.podByOption.get(name) ?? null) : null;
  }

  /**
   * Who a work item is assigned to (N30 to N36). The Assignee Type field decides when it is set; otherwise an `app`
   * account is an agent and anyone else a human. An agent is found by a valid Agent ID's handle, then by the app
   * account; a human is the assignee when that is a person.
   */
  assignee(issue: JiraIssue): { type: 'human' | 'agent'; id: string | null } {
    const account = accountOf(issue.fields.assignee);
    const typed = option(this.get(issue, 'assigneeType'));
    const type = typed === 'human' || typed === 'agent' ? typed : account?.accountType === 'app' ? 'agent' : 'human';
    if (type === 'agent') {
      const agentId = text(this.get(issue, 'agentId'));
      const byHandle = agentId && AGENT_ID.test(agentId) ? this.directory.agentByHandle.get(agentId) : undefined;
      const byAccount = account?.accountType === 'app' ? this.directory.agentByAccount.get(account.accountId!) : undefined;
      return { type, id: byHandle ?? byAccount ?? null };
    }
    if (!account || account.accountType === 'app') return { type, id: null };
    return { type, id: this.directory.personByAccount.get(account.accountId!) ?? 'acct-' + account.accountId };
  }

  /** The issues at the other end of the links of one type that leave this issue. */
  linked(issue: JiraIssue, typeName: string): JiraIssue[] {
    return (issue.fields.issuelinks ?? [])
      .filter((l) => l.type?.name === typeName && l.outwardIssue)
      .map((l) => this.issue(String(l.outwardIssue!.id)))
      .filter((i): i is JiraIssue => Boolean(i));
  }
}
