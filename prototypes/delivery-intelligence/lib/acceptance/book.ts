/**
 * What the acceptance check knows about Jira after reading it again: every open issue of the projects (the index,
 * with the few fields the counts and joins need), the sampled issues in full, and the deliverables' histories. The
 * joins are worked out here from `normaliser-cases.md` (C2 to C5, C10, C22, C25, N20 to N28, N30 to N36, N50 to N56),
 * independently of the sync's normaliser (packet 15, rule 2).
 *
 * Restricted issues leave no trace (rule 6). They are not in the index, and a value that names one is read as empty,
 * as the sync stores it (`reduceIssue`): a parent reference, a link end, or a text field (the Deliverable ID among
 * them) whose trimmed value is a withheld key or Deliverable ID, by the hashes of `sync.withheld_ref`.
 */
import { JIRA_CONFIG } from '@/lib/config/jira';
import { PDLC_STAGES } from '@/lib/config/pdlc';
import { isWithheld } from '@/lib/sync/jira/restricted';
import type { JiraChangelogHistory, JiraIssue, JiraParentRef } from '@/lib/sync/jira/types';
import { accountOf, option, person, text, type Directory } from './read';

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
  /** The hashes of withheld keys and Deliverable IDs (`sync.withheld_ref`). */
  readonly withheld: ReadonlySet<string>;
  private readonly byKeyIndex: ReadonlyMap<string, JiraIssue>;

  constructor(options: {
    index: Map<string, JiraIssue>;
    full: Map<string, JiraIssue>;
    histories: Map<string, JiraChangelogHistory[]>;
    map: Record<string, string>;
    directory: Directory;
    withheld?: ReadonlySet<string>;
  }) {
    this.withheld = options.withheld ?? new Set();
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
    this.byKeyIndex = new Map([...this.index.values()].map((i) => [i.key, i]));
  }

  /** A text that names a restricted issue: its trimmed value is a withheld key or Deliverable ID. */
  token(value: unknown): boolean {
    if (typeof value !== 'string' || !this.withheld.size) return false;
    const v = value.trim();
    return isWithheld('key', v, this.withheld) || isWithheld('ref', v, this.withheld);
  }

  /** A field as the sync stores it: a text that names a restricted issue is empty. */
  clean(value: unknown): unknown {
    return this.token(value) ? null : value;
  }

  /** The open issue with this key. */
  byIssueKey(key: string): JiraIssue | undefined {
    return this.byKeyIndex.get(key);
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
    return id === undefined ? undefined : this.clean(issue.fields[id]);
  }

  /** The summary as the sync stores it. */
  summary(issue: JiraIssue): unknown {
    return this.clean(issue.fields.summary);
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

  /** The parent reference, unless it names a restricted issue (the sync deletes it). */
  parentRef(issue: JiraIssue): JiraParentRef | null {
    const ref = issue.fields.parent;
    if (!ref) return null;
    return this.token(ref.key) ? null : ref;
  }

  /** The parent, followed by Jira id (C5), when Jira returned it. */
  parent(issue: JiraIssue): JiraIssue | undefined {
    const id = this.parentRef(issue)?.id;
    return id === undefined ? undefined : this.issue(String(id));
  }

  /** The parent's key now: by id when Jira returned it, otherwise the key in the reference. */
  parentKey(issue: JiraIssue): string | null {
    const ref = this.parentRef(issue);
    if (!ref) return null;
    return this.issue(String(ref.id))?.key ?? ref.key ?? null;
  }

  /**
   * The first Epic up the parent chain of a story-level item, by key (the sync's `epicKey`). Stops at a loop. A parent
   * outside what Jira returned ends the chain; when its reference says it is an Epic, that is the Epic.
   */
  epicKey(issue: JiraIssue): string | null {
    const path = new Set<string>();
    for (let cursor: JiraIssue | undefined = issue; cursor; ) {
      if (path.has(cursor.id)) return null;
      path.add(cursor.id);
      const ref = this.parentRef(cursor);
      if (!ref) return null;
      cursor = this.index.get(String(ref.id));
      if (!cursor) return typeIdOf(ref.fields?.issuetype?.name) === 'epic' ? ref.key : null;
      if (this.type(cursor) === 'epic') return cursor.key;
    }
    return null;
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

  /**
   * The written deliverable an issue stands under (C2, C7, N23): itself, else its parent, else, through the Epic of a
   * story-level item (or the issue itself when it is an Epic), the deliverable that claims the Epic's Deliverable ID.
   */
  resolve(issue: JiraIssue): JiraIssue | undefined {
    if (this.written(issue)) return issue;
    const parent = this.parent(issue);
    if (parent && this.written(parent)) return parent;
    const type = this.type(issue) ?? '';
    const epic = this.byIssueKey((STORY_TYPES.has(type) ? this.epicKey(issue) : null) ?? issue.key);
    if (!epic || this.type(epic) !== 'epic') return undefined;
    const ref = this.typedRef(epic);
    const id = ref ? this.claimant.get(ref) : undefined;
    const d = id ? this.issue(id) : undefined;
    return d && this.written(d) && this.ref(d) === ref ? d : undefined;
  }

  /** The Deliverable ID an issue stands under in Jira, whether or not that deliverable is written (C25). */
  refOf(issue: JiraIssue): string | null {
    const parent = this.parent(issue);
    const under = [issue, parent].find((v) => v && this.type(v) === 'tech-deliverable');
    if (under) return this.typedRef(under);
    const type = this.type(issue) ?? '';
    const epic = this.byIssueKey((STORY_TYPES.has(type) ? this.epicKey(issue) : null) ?? issue.key);
    return epic && this.type(epic) === 'epic' ? this.typedRef(epic) : null;
  }

  /** The pod an option names, by the pod table's Jira option (N06: an unknown pod is none). */
  pod(value: unknown): string | null {
    const name = option(value);
    return name ? (this.directory.podByOption.get(name) ?? null) : null;
  }

  /**
   * Who a work item is assigned to (N30 to N36, N88, N89). The Assignee Type field decides when it is set; otherwise
   * an `app` account on a story-level item or sub-task is an agent (N31), and anything else a human (N88). An agent
   * is found by a valid Agent ID's handle; with no valid Agent ID, by the account (N89: a valid Agent ID that is not
   * registered is no agent, whatever the account). A human is the assignee when that is a person.
   */
  assignee(issue: JiraIssue): { type: 'human' | 'agent'; id: string | null } {
    const account = accountOf(issue.fields.assignee);
    const typed = option(this.get(issue, 'assigneeType'));
    const story = STORY_TYPES.has(this.type(issue) ?? '');
    const type = typed === 'human' || typed === 'agent' ? typed : story && account?.accountType === 'app' ? 'agent' : 'human';
    if (type === 'agent') {
      const given = text(this.get(issue, 'agentId'));
      const handle = given && AGENT_ID.test(given) ? given : null;
      const id = handle ? this.directory.agentByHandle.get(handle) : account?.accountId ? this.directory.agentByAccount.get(account.accountId) : undefined;
      return { type, id: id ?? null };
    }
    return { type, id: person(issue.fields.assignee, this.directory) };
  }

  /** The issues at the other end of the links of one type, in both directions, unless restricted. */
  ends(issue: JiraIssue, typeName: string): Array<{ id: string; key: string }> {
    return (Array.isArray(issue.fields.issuelinks) ? issue.fields.issuelinks : [])
      .filter((l) => l?.type?.name === typeName)
      .map((l) => l.inwardIssue ?? l.outwardIssue)
      .filter((e): e is NonNullable<typeof e> => Boolean(e) && !this.token(e!.key))
      .map((e) => ({ id: String(e.id), key: e.key }));
  }

  /** The open issues at the other end of the links of one type (both directions), once each, by key (C26). */
  linked(issue: JiraIssue, typeName: string): JiraIssue[] {
    const found = new Map<string, JiraIssue>();
    for (const e of this.ends(issue, typeName)) {
      const other = this.issue(e.id);
      if (other) found.set(other.id, other);
    }
    return [...found.values()].sort((a, b) => byKey(a.key, b.key));
  }

  /**
   * What an Evidence issue joins (C25, C26, N67, N68): the parent decides the deliverable (C7 when it is not written);
   * without a parent, the first linked work item by key, then the first linked written Outcome. Links into another
   * deliverable are dropped (`conflicting-link`); then the first remaining work item and Outcome are its links.
   */
  evidence(issue: JiraIssue): { deliverable?: JiraIssue; workItem?: JiraIssue; outcome?: JiraIssue } {
    const links = this.linked(issue, 'Evidences');
    const items = links.filter((t) => WORK_ITEM_TYPES.has(this.type(t) ?? ''));
    const results = links.filter((t) => this.type(t) === 'outcome' && this.resolve(t));
    let deliverable: JiraIssue | undefined;
    if (this.parentRef(issue)) {
      const parent = this.parent(issue);
      deliverable = parent ? this.resolve(parent) : undefined;
    } else deliverable = [...items, ...results].map((t) => this.resolve(t)).find(Boolean);
    if (!deliverable) return {};
    const ref = this.ref(deliverable);
    const elsewhere = new Set(
      [...items, ...results]
        .filter((t) => {
          const own = this.resolve(t);
          return own ? own.id !== deliverable.id : (this.refOf(t) ?? ref) !== ref;
        })
        .map((t) => t.id),
    );
    return { deliverable, workItem: items.find((t) => !elsewhere.has(t.id)), outcome: results.find((t) => !elsewhere.has(t.id)) };
  }
}
