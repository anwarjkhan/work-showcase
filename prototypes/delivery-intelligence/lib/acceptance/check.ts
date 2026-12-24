/**
 * The acceptance check (packet 15, task 15.1): reads Jira and the PTS extract again, compares them with the database
 * and lists every difference. It only reads. The database is read in one `repeatable read, read only` transaction;
 * the only rows it writes are its own budget reservations in `sync.budget_use`, on a connection of their own, closed
 * when it ends, after a failure too. It writes no `sync_run` row and fixes nothing.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool, PoolClient } from 'pg';
import { JIRA_CONFIG, type JiraConfig } from '@/lib/config/jira';
import { PDLC_STAGES } from '@/lib/config/pdlc';
import { PTS_OWNER_COLUMN } from '@/lib/config/portfolio-feed';
import { CORE_ROLE_FIELD_NAMES } from '@/lib/jira/template';
import type { Database } from '@/lib/db/client';
import * as schema from '@/lib/db/schema';
import { closeReservation, isRunMeter, readPointsPerHour, reserve } from '@/lib/sync/jira/budget';
import type { JiraClient } from '@/lib/sync/jira/client';
import { JiraError } from '@/lib/sync/jira/errors';
import { isWithheld } from '@/lib/sync/jira/restricted';
import type { JiraIssue } from '@/lib/sync/jira/types';
import { Book, STORY_TYPES, WORK_ITEM_TYPES } from './book';
import { readStored, type Row, type Stored } from './database';
import { readExtract, type Extract } from './extract';
import { fieldMapDifferences, resolveOwnFieldMap } from './fields';
import { readFull, readHistories, readIndex } from './jira';
import { instant, option, same, type Directory } from './read';
import { deferral, dropsRow, overallResult, RULES, workProductSlot, type CoreTable, type PtsRow, type RecordKind, type Rule, type Subject } from './rules';
import { digestOf, newSeed, pick } from './sample';
import { AcceptanceStop, type AcceptanceOutput, type CountRow, type FieldRow, type Value } from './types';

export interface AcceptanceOptions {
  /** The read-only client, with a meter a run can hold to a reservation (`createRunMeter`). */
  client: JiraClient;
  pool: Pool;
  cloudId: string;
  projectKeys: string[];
  extractFolder: string;
  /** Where `JIRA_POINTS_PER_HOUR` is read: it refuses without it, before any request. */
  env: Readonly<Record<string, string | undefined>>;
  seed?: string;
  all?: boolean;
  now?: () => Date;
  config?: JiraConfig;
  /** Of every type that is not taken whole, this many for each project. */
  sampleSize?: number;
}

const HOUR = 3_600_000;
/** Taken whole: every deliverable, outcome and milestone (and every PTS request). */
const WHOLE = new Set(['tech-deliverable', 'outcome', 'milestone']);
/** Types whose issues are records the rules check. */
const SAMPLED = new Set([...WORK_ITEM_TYPES, 'outcome', 'milestone', 'evidence', 'work-product']);
const ROLE_BY_NAME = new Map(Object.entries(CORE_ROLE_FIELD_NAMES).map(([id, name]) => [name as string, id]));
const STAGE_BY_NAME = new Map(PDLC_STAGES.map((s) => [s.name, s]));

/** The records an issue of a type gives. */
function kindsOf(type: string | null): RecordKind[] {
  if (type === 'tech-deliverable') return ['deliverable', 'workItem'];
  if (type === 'raid') return ['raid', 'workItem'];
  if (type && WORK_ITEM_TYPES.has(type)) return ['workItem'];
  if (type === 'outcome') return ['outcome'];
  if (type === 'milestone') return ['milestone'];
  if (type === 'evidence') return ['evidence'];
  if (type === 'work-product') return ['workProduct'];
  return [];
}

export async function runAcceptance(options: AcceptanceOptions): Promise<AcceptanceOutput> {
  // Before anything else, as every Jira command does: no budget, no request.
  const pointsPerHour = readPointsPerHour(options.env);
  const config = options.config ?? JIRA_CONFIG;
  const clock = options.now ?? (() => new Date());
  const meter = options.client.meter;
  if (!isRunMeter(meter)) throw new JiraError('The Jira client has no meter the check can hold to its budget.');
  const projects = [...new Set(options.projectKeys)].sort();
  if (!projects.length) throw new AcceptanceStop('No Jira project to check.');
  const seed = options.seed ?? newSeed();
  const extract = readExtract(options.extractFolder);
  const checkedAt = clock().toISOString();

  let read: PoolClient | undefined;
  let lock: PoolClient | undefined;
  let started = false;
  try {
    read = await options.pool.connect();
    await read.query('begin isolation level repeatable read read only');
    const stored = await readStored(read, options.cloudId);
    if (stored.lastExtractId !== extract.extractId) throw new AcceptanceStop('The extract is not the one the database loaded last. Use that extract, or import this one first.');
    const runs = projects.map((project) => {
      const run = stored.runs.find((r) => r.projectKeys.includes(project));
      if (!run || clock().getTime() - Date.parse(run.startedAt) >= 24 * HOUR) throw new AcceptanceStop(`Run the sync for ${project} and try again.`);
      return { project, run };
    });

    // The reservation, on a connection of its own (packet 12.2, mode accept): refused, no request is sent.
    lock = await options.pool.connect();
    const lockDb = drizzle(lock, { schema }) as unknown as Database;
    const points = config.requestPoints;
    const open = () => reserve(lockDb, { runId: null, mode: 'accept', now: clock(), pointsPerHour, points });
    const first = await open();
    if (!('id' in first)) throw new AcceptanceStop(`The Jira points budget for this hour is used up. Try again after ${first.freeAt.toISOString()}.`);
    meter.start({
      points,
      first: { id: first.id, grant: first.granted },
      reserveAgain: async () => {
        const next = await open();
        return 'id' in next ? { id: next.id, grant: next.granted } : null;
      },
      close: (step, used) => closeReservation(lockDb, step.id, used, clock()),
    });
    started = true;

    const siteFields = await options.client.fields();
    const own = resolveOwnFieldMap(config, siteFields);
    const index = await readIndex(options.client, config, projects, own.map);
    const directory = directoryOf(stored);
    const pre = new Book({ index, full: new Map(), histories: new Map(), map: own.map, directory, withheld: stored.withheld });
    const sampleIds = chooseSample(pre, projects, seed, options.all ? undefined : (options.sampleSize ?? 50));
    const full = await readFull(options.client, sampleIds, own.map);
    const deliverableIds = [...full.values()].filter((i) => pre.type(i) === 'tech-deliverable').map((i) => i.id);
    const histories = await readHistories(options.client, deliverableIds);
    const book = new Book({ index, full, histories, map: own.map, directory, withheld: stored.withheld });
    await meter.finish();
    started = false;

    return compare({ book, stored, extract, own, runs, seed, checkedAt, projects, config, sampleIds });
  } finally {
    if (started) await meter.finish().catch(() => {});
    lock?.release();
    if (read) {
      await read.query('rollback').catch(() => {});
      read.release();
    }
  }
}

function directoryOf(stored: Stored): Directory {
  const d = stored.directory;
  return {
    personByAccount: new Map(d.people.flatMap((p) => (p.accountId ? [[p.accountId, p.id] as const] : []))),
    personByEmail: new Map(d.people.flatMap((p) => (p.email ? [[p.email.toLowerCase(), p.id] as const] : []))),
    agentByHandle: new Map(d.agents.map((a) => [a.handle, a.id] as const)),
    agentByAccount: new Map(d.agents.flatMap((a) => (a.accountId ? [[a.accountId, a.id] as const] : []))),
    podByOption: new Map(d.pods.flatMap((p) => (p.option ? [[p.option, p.id] as const] : []))),
  };
}

/** Every deliverable, outcome and milestone; of every other checked type, `size` for each project (3.3). */
function chooseSample(book: Book, projects: string[], seed: string, size: number | undefined): string[] {
  const ids: string[] = [];
  for (const project of projects) {
    const byType = new Map<string, string[]>();
    for (const issue of book.index.values()) {
      const type = book.type(issue);
      if (issue.fields.project?.key !== project || !type || !SAMPLED.has(type)) continue;
      byType.set(type, [...(byType.get(type) ?? []), issue.id]);
    }
    for (const [type, list] of byType) ids.push(...pick(list, seed, WHOLE.has(type) ? undefined : size));
  }
  return ids;
}

interface Inputs {
  book: Book;
  stored: Stored;
  extract: Extract;
  own: ReturnType<typeof resolveOwnFieldMap>;
  runs: Array<{ project: string; run: Stored['runs'][number] }>;
  seed: string;
  checkedAt: string;
  projects: string[];
  config: JiraConfig;
  sampleIds: string[];
}

function compare(x: Inputs): AcceptanceOutput {
  const { book, stored, extract, own, config } = x;
  const counts: CountRow[] = [];
  const fields: FieldRow[] = [];
  const leftOut = new Map<string, string>();
  const changedSince = new Map<string, string>();
  const notChecked: AcceptanceOutput['notChecked'] = [];
  const notApplicable: AcceptanceOutput['notApplicable'] = [];
  const deferred: AcceptanceOutput['deferred'] = [];
  const startOf = new Map(x.runs.map((r) => [r.project, Date.parse(r.run.startedAt)]));
  const errorsOf = new Map(x.runs.map((r) => [r.project, r.run.errors ?? []]));
  // An issue Jira does not return is named by its Jira id only: it may be restricted since the sync (rule 6, S1).
  const label = (id: string) => book.index.get(id)?.key ?? 'Jira id ' + id;
  const inScope = (id: string) => {
    const p = stored.raw.get(id)?.project;
    return p === undefined || x.projects.includes(p);
  };
  const changed = (issue: JiraIssue) => {
    const start = startOf.get(issue.fields.project?.key ?? '');
    const updated = instant(issue.fields.updated);
    return start !== undefined && updated !== null && Date.parse(updated) > start;
  };

  /**
   * Explained by the latest successful run that covered the project: an error naming that exact issue whose code leaves
   * the issue's row of this table out (rule 4, `ROW_DROPPING`). Any other error does not explain a missing row.
   */
  const explain = (issue: JiraIssue, table: CoreTable): string | null => {
    const error = (errorsOf.get(issue.fields.project?.key ?? '') ?? []).find((e) => e.issueKey === issue.key && dropsRow(table, e));
    return error ? `the sync left it out: ${error.code ?? 'error'}${error.field ? ' on ' + error.field : ''}` : null;
  };

  /**
   * Whether the cases say an issue gives a row of the table (review 15.1, M2): a deliverable and its run only when it is
   * written (N01 to N03, N21, N55); an Outcome, RAID item or Milestone only under a written deliverable (C7); a
   * criterion only under a written Outcome; a dependency only with both links to written deliverables, not the same one
   * (N71, C26); evidence only with a deliverable (C25, N68).
   */
  const gives = (issue: JiraIssue, table: CoreTable): boolean => {
    if (table === 'core.deliverable' || table === 'core.pdlc_run') return book.written(issue);
    if (table === 'core.outcome' || table === 'core.raid_item' || table === 'core.milestone') return Boolean(book.resolve(issue));
    if (table === 'core.acceptance_criterion') {
      const outcome = book.parent(issue);
      return Boolean(outcome && book.type(outcome) === 'outcome' && book.resolve(outcome));
    }
    if (table === 'core.dependency') {
      if (!book.ends(issue, 'Provides').length || !book.ends(issue, 'Needs').length) return false;
      const end = (name: string) => book.linked(issue, name).find((t) => book.type(t) === 'tech-deliverable');
      const from = end('Provides');
      const to = end('Needs');
      return Boolean(from && to && book.written(from) && book.written(to) && from.id !== to.id);
    }
    if (table === 'core.evidence') return Boolean(book.evidence(issue).deliverable);
    return true;
  };

  /**
   * One count of sets: Jira ids against database ids, both by Jira id, for a table. A row for an issue that the cases,
   * or a row-dropping error of the run, say gives none is extra, and the issue stays under "left out on purpose".
   */
  const countIds = (what: string, source: Iterable<string>, database: Iterable<string>, table?: CoreTable) => {
    const s = new Set(source);
    const d = new Set([...database].filter(inScope));
    const missing: string[] = [];
    const extra: string[] = [];
    for (const id of s) {
      const issue = book.index.get(id)!;
      const why = table ? explain(issue, table) : null;
      if (d.has(id)) {
        if (table && (why || !gives(issue, table)) && !changed(issue)) {
          extra.push(issue.key);
          if (why) leftOut.set(issue.key, why);
        }
        continue;
      }
      if (changed(issue)) changedSince.set(issue.key, 'It changed in Jira after the sync started.');
      else if (why) leftOut.set(issue.key, why);
      else missing.push(issue.key);
    }
    for (const id of d) {
      if (s.has(id)) continue;
      const raw = stored.raw.get(id);
      const start = raw ? startOf.get(raw.project) : undefined;
      if (raw && start !== undefined && Date.parse(raw.fetchedAt) >= start) changedSince.set(label(id), 'Jira no longer returns it, and the last sync read it.');
      else extra.push(label(id));
    }
    push(counts, what, s.size, d.size, missing, extra);
  };

  // Field maps (A24): the check's own against the sync's.
  const skipped = new Set([...own.missing, ...own.absent]);
  for (const d of fieldMapDifferences(own.map, stored.fieldMap))
    if (!skipped.has(d.logicalName)) fields.push({ record: 'field map', key: d.logicalName, field: 'field id', source: d.own, database: d.stored, state: 'different' });
  const nameOf = (key: string) => config.fields[key] ?? config.systemFields[key] ?? (key === config.points.key ? config.points.preferred : key);
  const notCheckedRules = new Set<Rule>();
  const notApplicableRules = new Set<Rule>();
  for (const rule of RULES) {
    const miss = (rule.needs ?? []).filter((k) => own.missing.includes(k));
    const gone = (rule.needs ?? []).filter((k) => own.absent.includes(k));
    if (miss.length) {
      notCheckedRules.add(rule);
      notChecked.push({ what: `${rule.record} ${rule.field}`, reason: `The Jira site has no single field named ${miss.map(nameOf).join(', ')}.` });
    } else if (gone.length) {
      notApplicableRules.add(rule);
      notApplicable.push({ what: `${rule.record} ${rule.field}`, reason: `The built-in field ${gone.map(nameOf).join(', ')} is read when present, and this site does not have it.` });
    }
  }

  // 3.1: issue type to table.
  const ofType = (type: string) => [...book.index.values()].filter((i) => book.type(i) === type).map((i) => i.id);
  const wi = (type: string) => stored.sets.workItem.filter((w) => w.type === type).map((w) => w.id);
  const typeName = (type: string) => config.issueTypes[type] ?? type;
  for (const type of Object.keys(config.issueTypes)) {
    const ids = ofType(type);
    const name = typeName(type);
    if (type === 'theme') {
      countIds(`${name} issues: core.pm_node`, ids, stored.sets.pmNode.filter((n) => n.level === config.themeLevel).map((n) => n.id), 'core.pm_node');
      countIds(`${name} issues: core.work_item`, ids, wi(type), 'core.work_item');
    } else if (type === 'initiative') {
      countIds(`${name} issues: core.pm_node`, ids, stored.sets.pmNode.filter((n) => n.level === 'initiative').map((n) => n.id), 'core.pm_node');
      countIds(`${name} issues: core.work_item`, ids, wi(type), 'core.work_item');
    } else if (type === 'tech-deliverable') {
      countIds(`${name} issues: core.deliverable`, ids, stored.sets.deliverable, 'core.deliverable');
      countIds(`${name} issues: core.pdlc_run`, ids, stored.sets.pdlcRun.filter((r) => r.startsWith('jira-')).map((r) => r.slice(5)), 'core.pdlc_run');
      countIds(`${name} issues: core.work_item`, ids, wi(type), 'core.work_item');
    } else if (type === 'raid') {
      countIds(`${name} issues: core.raid_item`, ids, stored.sets.raidItem, 'core.raid_item');
      countIds(`${name} issues: core.work_item`, ids, wi(type), 'core.work_item');
    } else if (type === 'epic' || STORY_TYPES.has(type)) countIds(`${name} issues: core.work_item`, ids, wi(type), 'core.work_item');
    else if (type === 'outcome') countIds(`${name} issues: core.outcome`, ids, stored.sets.outcome, 'core.outcome');
    else if (type === 'acceptance-criterion') countIds(`${name} issues: core.acceptance_criterion`, ids, stored.sets.acceptanceCriterion, 'core.acceptance_criterion');
    else if (type === 'dependency') countIds(`${name} issues: core.dependency`, ids, stored.sets.dependency, 'core.dependency');
    else if (type === 'milestone') countIds(`${name} issues: core.milestone`, ids, stored.sets.milestone, 'core.milestone');
    else if (type === 'evidence') countIds(`${name} issues: core.evidence`, ids, stored.sets.evidence, 'core.evidence');
  }

  // Held slots (rule 7): left out of both sides, deferred.
  const held = new Set(stored.heldSlots.map((h) => `${h.kind}|${h.runId}|${h.stageId}|${h.slot}`));
  const keyOfRun = (runId: string) => book.index.get(runId.slice(5))?.key ?? runId;
  const stageName = (id: string) => PDLC_STAGES.find((s) => s.id === id)?.name ?? id;
  for (const h of [...stored.heldSlots].sort((a, b) => (a.runId + a.stageId + a.slot < b.runId + b.stageId + b.slot ? -1 : 1))) {
    const what =
      h.kind === 'review'
        ? `Review slot of ${keyOfRun(h.runId)}: ${stageName(h.stageId)}, ${CORE_ROLE_FIELD_NAMES[h.slot as keyof typeof CORE_ROLE_FIELD_NAMES] ?? h.slot}`
        : `Work product slot of ${keyOfRun(h.runId)}: ${stageName(h.stageId)}, ${PDLC_STAGES.flatMap((s) => s.workProducts).find((w) => w.id === h.slot)?.label ?? h.slot}`;
    deferred.push(deferral(what, 'held-slot'));
  }

  // Work products (3.1, A26): keys of the issues that fill a slot, against the slots with an issue key.
  const claims = new Map<string, JiraIssue[]>();
  for (const id of ofType('work-product')) {
    const issue = book.index.get(id)!;
    const slot = workProductSlot(issue, book);
    if (!slot) {
      const why = explain(issue, 'core.pdlc_work_product');
      if (why) leftOut.set(issue.key, why);
      continue;
    }
    const k = `work-product|${slot.runId}|${slot.stageId}|${slot.id}`;
    claims.set(k, [...(claims.get(k) ?? []), issue]);
  }
  const productKeys: string[] = [];
  const heldProductKeys = new Set<string>();
  for (const [k, list] of claims) {
    if (held.has(k)) {
      for (const i of list) heldProductKeys.add(i.key);
      continue;
    }
    productKeys.push(...list.map((i) => i.key));
  }
  const heldStoredKeys = new Set<string>();
  for (const [key, row] of stored.workProducts) if (held.has(`work-product|${row.runId}|${row.stage}|${row.productId}`)) heldStoredKeys.add(key);
  countKeys(
    counts,
    `${typeName('work-product')} issues that fill a slot: core.pdlc_work_product with an issue key`,
    productKeys,
    [...stored.workProducts.keys()].filter((k) => !heldStoredKeys.has(k) && !heldProductKeys.has(k)),
    book,
    changed,
    explain,
    changedSince,
    leftOut,
  );

  // Reviews (3.1, A26): slots, not issues.
  const slots = new Map<string, JiraIssue[]>();
  for (const id of ofType('pdlc-review')) {
    const issue = book.index.get(id)!;
    const parent = book.parent(issue);
    const stage = STAGE_BY_NAME.get(option(book.get(issue, 'pdlcStage')) ?? '');
    const role = ROLE_BY_NAME.get(option(book.get(issue, 'reviewRole')) ?? '');
    if (!parent || !book.written(parent) || !stage || !role || !(stage.reviews as readonly string[]).includes(role)) continue;
    const k = `jira-${parent.id}|${stage.id}|${role}`;
    slots.set(k, [...(slots.get(k) ?? []), issue]);
  }
  const reviewSource = [...slots.keys()].filter((k) => !held.has('review|' + k));
  const reviewStored = stored.sets.reviews.filter((k) => !held.has('review|' + k));
  {
    const s = new Set(reviewSource);
    const d = new Set(reviewStored);
    const slotLabel = (k: string) => {
      const [run, stage, role] = k.split('|');
      return `${keyOfRun(run!)} ${stageName(stage!)} ${CORE_ROLE_FIELD_NAMES[role as keyof typeof CORE_ROLE_FIELD_NAMES] ?? role}`;
    };
    const missing: string[] = [];
    for (const k of s) {
      if (d.has(k)) continue;
      const issues = slots.get(k)!;
      const moved = issues.find(changed);
      if (moved) changedSince.set(moved.key, 'It changed in Jira after the sync started.');
      else missing.push(slotLabel(k));
    }
    const extra = [...d].filter((k) => !s.has(k)).map(slotLabel);
    push(counts, `${typeName('pdlc-review')} slots: core.pdlc_review not not-requested`, s.size, d.size, missing, extra);
  }

  // Issues in each status of each type: raw, and core where core keeps the status.
  for (const type of Object.keys(config.issueTypes)) {
    const name = typeName(type);
    const jira = [...book.index.values()].filter((i) => book.type(i) === type);
    const raw = [...stored.raw.entries()].filter(([, r]) => x.projects.includes(r.project) && r.type.toLowerCase() === name.toLowerCase());
    const statuses = new Set([...jira.map((i) => i.fields.status?.name ?? ''), ...raw.map(([, r]) => r.status ?? '')]);
    for (const status of [...statuses].sort()) {
      const ids = jira.filter((i) => (i.fields.status?.name ?? '') === status).map((i) => i.id);
      countIds(`${name} issues in status ${status}: raw.jira_issue`, ids, raw.filter(([, r]) => (r.status ?? '') === status).map(([id]) => id));
      if (WORK_ITEM_TYPES.has(type)) countIds(`${name} issues in status ${status}: core.work_item`, ids, stored.sets.workItem.filter((w) => w.type === type && w.status === status).map((w) => w.id));
    }
  }

  // The PTS (3.1), with withheld targets dropped on both sides (rule 6).
  const withheld = (type: string | null | undefined, ref: string | null | undefined) =>
    !!ref && (type === 'deliverable' ? isWithheld('ref', ref, stored.withheld) : type === 'initiative' || type === 'node' ? isWithheld('key', ref, stored.withheld) : false);
  const rowsOf = (file: string) => extract.files[file]?.rows ?? [];
  const t = (v: string | null | undefined) => (v ?? '').trim();
  const rejectedKeys = (file: string, key: (r: PtsRow) => string) =>
    new Set(stored.rejected.filter((r) => r.file.replace(/\.csv$/, '') === file).map((r) => key(r.row)));
  const ptsCount = (what: string, file: string, source: PtsRow[], database: string[], key: (r: PtsRow) => string) => {
    const rejected = rejectedKeys(file, key);
    const s = new Set(source.map(key));
    const d = new Set(database);
    const missing: string[] = [];
    for (const k of s) {
      if (d.has(k)) continue;
      if (rejected.has(k)) leftOut.set(k, 'the import rejected its row');
      else missing.push(k);
    }
    push(counts, what, s.size, d.size, missing, [...d].filter((k) => !s.has(k)));
  };
  const requests = rowsOf('investment_requests');
  const requestKey = (r: PtsRow) => t(r.ir_ref);
  ptsCount('PTS requests: core.investment_request', 'investment_requests', requests, [...stored.ptsRequests.keys()], requestKey);
  for (const risk of [...new Set([...requests.map((r) => t(r.activity_risk).toLowerCase()), ...[...stored.ptsRequests.values()].map((r) => String(r.activityRisk))])].sort())
    ptsCount(
      `PTS requests with activity risk ${risk}: core.investment_request`,
      'investment_requests',
      requests.filter((r) => t(r.activity_risk).toLowerCase() === risk),
      [...stored.ptsRequests.entries()].filter(([, r]) => r.activityRisk === risk).map(([k]) => k),
      requestKey,
    );
  const linkKey = (r: PtsRow) => `${t(r.ir_ref)}|${t(r.target_type)}|${t(r.target_ref)}`;
  const links = rowsOf('investment_request_links').filter((r) => !withheld(t(r.target_type), t(r.target_ref)));
  const storedLinks = stored.links.filter((k) => {
    const [, type, ref] = k.split('|');
    return !withheld(type, ref);
  });
  ptsCount('PTS links: core.investment_request_link', 'investment_request_links', links, storedLinks, linkKey);
  if (extract.files.portfolio_nodes)
    ptsCount(
      'PTS portfolio nodes: core.pm_node',
      'portfolio_nodes',
      rowsOf('portfolio_nodes').filter((r) => !withheld('node', t(r.node_ref))),
      stored.nodes.filter((ref) => !withheld('node', ref)),
      (r) => t(r.node_ref),
    );
  const statusKey = (r: PtsRow) => `${t(r.target_type)}|${t(r.target_ref)}|${t(r.period_end)}`;
  // The status rows the app keeps (packet 15, section 8, answer S2): those of every extract loaded before, from the raw
  // rows the importer kept, then this extract's; for one target and period the row reported last stands, as the
  // importer keeps it. A later extract that leaves a row out does not take it away.
  const statusByKey = new Map<string, PtsRow>();
  const reportedAt = (r: PtsRow) => Date.parse(instant(r.reported_at ?? null) ?? '') || 0;
  for (const r of [...stored.statusHistory.map((h) => h.row), ...rowsOf('reported_status')]) {
    const before = statusByKey.get(statusKey(r));
    if (!before || reportedAt(r) > reportedAt(before)) statusByKey.set(statusKey(r), r);
  }
  const statusRows = [...statusByKey.values()].filter((r) => !withheld(t(r.target_type), t(r.target_ref)));
  const storedStatus = [...stored.reportedStatus.entries()].filter(([, r]) => !withheld(String(r.targetType), String(r.targetRef)));
  ptsCount('PTS status rows, this extract and those before: core.reported_status', 'reported_status', statusRows, storedStatus.map(([k]) => k), statusKey);
  for (const rag of [...new Set([...statusRows.map((r) => t(r.rag).toLowerCase()), ...storedStatus.map(([, r]) => String(r.rag))])].sort())
    ptsCount(
      `PTS status rows with RAG ${rag}: core.reported_status`,
      'reported_status',
      statusRows.filter((r) => t(r.rag).toLowerCase() === rag),
      storedStatus.filter(([, r]) => r.rag === rag).map(([k]) => k),
      statusKey,
    );

  // An empty source is never a pass.
  if (!book.index.size) notChecked.push({ what: 'Jira issues', reason: 'Jira returned no issues for the projects checked.' });
  if (!requests.length) notChecked.push({ what: 'PTS requests', reason: 'The extract has no requests.' });

  // 3.2: fields of the sample.
  const ownerColumn = Object.values(extract.files).some((f) => f.headers.includes(PTS_OWNER_COLUMN));
  const ownerFile = Object.values(extract.files).find((f) => f.headers.includes(PTS_OWNER_COLUMN));
  const latestStatus = new Map<string, PtsRow>();
  for (const r of statusRows)
    if (t(r.target_type) === 'deliverable') {
      const before = latestStatus.get(t(r.target_ref));
      if (!before || t(before.period_end) < t(r.period_end)) latestStatus.set(t(r.target_ref), r);
    }
  const linkOf = new Map(links.filter((r) => t(r.target_type) === 'deliverable').map((r) => [t(r.target_ref), r]));
  const byKind = new Map<RecordKind, Rule[]>();
  for (const rule of RULES) byKind.set(rule.record, [...(byKind.get(rule.record) ?? []), rule]);
  const storedOf: Record<RecordKind, Map<string, Row>> = {
    deliverable: stored.deliverables,
    outcome: stored.outcomes,
    workItem: stored.workItems,
    evidence: stored.evidence,
    raid: stored.raid,
    milestone: stored.milestones,
    workProduct: stored.workProducts,
    ptsRequest: stored.ptsRequests,
    reportedStatus: stored.reportedStatus,
  };
  interface Compared {
    kind: RecordKind;
    key: string;
    order: string;
    row: Row;
    rules: Rule[];
  }
  const compared: Compared[] = [];
  let fieldsCompared = 0;
  let changedRecords = 0;
  const compareRecord = (kind: RecordKind, key: string, order: string, subject: Subject, row: Row) => {
    const rules = (byKind.get(kind) ?? []).filter((r) => !notCheckedRules.has(r) && !notApplicableRules.has(r));
    const done: Rule[] = [];
    for (const rule of rules) {
      if (rule.deferred === 'owner-pts' && !ownerColumn) {
        deferred.push(deferral(`Owner of deliverable ${key}`, 'owner-pts'));
        continue;
      }
      const expected =
        rule.deferred === 'owner-pts'
          ? ownerOf(ownerFile!.rows, String(row.ref), book.directory)
          : rule.expected(subject, book);
      fieldsCompared += 1;
      done.push(rule);
      const actual = row[rule.field] ?? null;
      if (!same(expected, actual)) fields.push({ record: kind, key, field: rule.field, source: expected, database: actual, state: 'different' });
    }
    compared.push({ kind, key, order, row, rules: done });
  };

  const sampled = x.sampleIds.map((id) => book.full.get(id)).filter((i): i is JiraIssue => Boolean(i));
  for (const issue of sampled) {
    for (const kind of kindsOf(book.type(issue))) {
      const row = kind === 'workProduct' ? stored.workProducts.get(issue.key) : storedOf[kind].get(issue.id);
      if (!row) continue; // Missing records are in the counts.
      if (kind === 'deliverable' && !book.written(issue)) continue;
      if (kind === 'workProduct') {
        const slot = workProductSlot(issue, book);
        if (!slot || held.has(`work-product|${slot.runId}|${slot.stageId}|${slot.id}`)) continue;
      }
      const moved = dependsOn(kind, issue, book).find(changed);
      if (moved) {
        changedRecords += 1;
        changedSince.set(issue.key, moved.id === issue.id ? 'It changed in Jira after the sync started.' : `${moved.key}, which it depends on, changed in Jira after the sync started.`);
        continue;
      }
      const ref = kind === 'deliverable' ? book.ref(issue) : null;
      compareRecord(kind, issue.key, digestOf(x.seed, issue.id), { issue, status: ref ? latestStatus.get(ref) : undefined, link: ref ? linkOf.get(ref) : undefined }, row);
    }
  }
  for (const r of requests) {
    const row = stored.ptsRequests.get(requestKey(r));
    if (row) compareRecord('ptsRequest', requestKey(r), digestOf(x.seed, requestKey(r)), { row: r }, row);
  }
  for (const r of statusRows) {
    const row = stored.reportedStatus.get(statusKey(r));
    if (row) compareRecord('reportedStatus', statusKey(r), digestOf(x.seed, statusKey(r)), { row: r }, row);
  }

  // Nothing that names a restricted issue goes into the JSON (rule 6): a value equal to a withheld key or Deliverable
  // ID is written as empty, after the comparison, so a difference stays a difference.
  const scrub = (v: Value): Value => (typeof v === 'string' ? (book.token(v) ? null : v) : Array.isArray(v) ? (v.map((e) => scrub(e as Value)) as Value) : v);
  for (const f of fields) {
    f.source = scrub(f.source);
    f.database = scrub(f.database);
  }

  // For you to check (section 6): 20 records chosen by the same seed, deliverables first, with the app's values.
  const forReview = [...compared]
    .sort((a, b) => Number(b.kind === 'deliverable') - Number(a.kind === 'deliverable') || (a.order < b.order ? -1 : a.order > b.order ? 1 : 0))
    .slice(0, 20)
    .map((c) => ({ record: c.kind, key: c.key, values: c.rules.map((r) => ({ field: r.field, value: scrub((c.row[r.field] ?? null) as Value) })) }));

  const sampleSize = compared.filter((c) => c.kind !== 'ptsRequest' && c.kind !== 'reportedStatus').length + changedRecords;
  const out = {
    counts,
    fields,
    leftOut: [...leftOut].map(([key, reason]) => ({ key, reason })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    changedSince: [...changedSince].map(([key, because]) => ({ key, because })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
    notChecked,
    notApplicable,
    deferred,
  };
  const result = overallResult(out, sampleSize ? changedRecords / sampleSize : 0);
  return {
    format: 1,
    result,
    checkedAt: x.checkedAt,
    seed: x.seed,
    projects: x.projects,
    extractId: extract.extractId,
    syncRunIds: x.runs.map((r) => ({ project: r.project, runId: r.run.id, startedAt: r.run.startedAt })),
    ...out,
    forReview,
    totals: { records: compared.length, fieldsCompared, different: fields.length + counts.filter((c) => c.state === 'different').length },
  };
}

function push(counts: CountRow[], what: string, source: number, database: number, missing: string[], extra: string[]) {
  counts.push({ what, source, database, missing: missing.sort(), extra: extra.sort(), state: missing.length || extra.length ? 'different' : 'match' });
}

/** A count of issue keys (work products). */
function countKeys(
  counts: CountRow[],
  what: string,
  source: string[],
  database: string[],
  book: Book,
  changed: (i: JiraIssue) => boolean,
  explain: (i: JiraIssue, table: CoreTable) => string | null,
  changedSince: Map<string, string>,
  leftOut: Map<string, string>,
) {
  const s = new Set(source);
  const d = new Set(database);
  const byKey = new Map([...book.index.values()].map((i) => [i.key, i]));
  const missing: string[] = [];
  for (const k of s) {
    if (d.has(k)) continue;
    const issue = byKey.get(k)!;
    if (changed(issue)) changedSince.set(k, 'It changed in Jira after the sync started.');
    else {
      const why = explain(issue, 'core.pdlc_work_product');
      if (why) leftOut.set(k, why);
      else missing.push(k);
    }
  }
  push(counts, what, s.size, d.size, missing, [...d].filter((k) => !s.has(k)));
}

/** The issues a record's expected values are worked out from (rule 5, the "depends on" column). */
function dependsOn(kind: RecordKind, issue: JiraIssue, book: Book): JiraIssue[] {
  const self = book.index.get(issue.id) ?? issue;
  const parent = book.parent(issue);
  const list = [self, ...(parent ? [parent] : [])];
  if (kind === 'deliverable') {
    // The Epics that carry its Deliverable ID, and every Tech Deliverable with the same ID, which decide who holds it (N21).
    const ref = book.ref(issue);
    const rivals = ref ? [...book.index.values()].filter((i) => i.id !== issue.id && book.type(i) === 'tech-deliverable' && book.ref(i) === ref) : [];
    return [...list, ...(ref ? book.epics(ref) : []), ...rivals];
  }
  if (kind === 'workItem') return [self, ...book.ancestors(issue)];
  if (kind === 'evidence') {
    const linked = book.linked(issue, 'Evidences');
    return [...list, ...linked.flatMap((l) => [l, ...book.ancestors(l)])];
  }
  return list;
}

/** The owner from the PTS, once the extract carries the column: the person whose email it holds. */
function ownerOf(rows: PtsRow[], ref: string, directory: Directory): Value {
  const row = rows.find((r) => (r.target_type ?? 'deliverable').trim() === 'deliverable' && (r.target_ref ?? r.deliverable_ref ?? '').trim() === ref);
  const email = row?.[PTS_OWNER_COLUMN]?.trim().toLowerCase();
  return email ? (directory.personByEmail.get(email) ?? null) : null;
}

