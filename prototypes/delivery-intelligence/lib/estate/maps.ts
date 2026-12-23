/**
 * Suggested maps and their approval (work packet 08, sections 5, 7 and 10). A scan stores what could stand for a template
 * item in `suggested_map`; nothing applies until a named person approves it here. Approving or withdrawing records who
 * and when, then works the classes out again from the stored rows (`reassess`): no Jira request, no new scan.
 *
 * This is the only module that writes `approved_map`. The scan and the assessment never do: automation never approves.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { reassess } from './assess';
import { currentScan } from './current';
import { WRITE_GATE } from './scan';
import type { EstateClass, MapItem, MapMatch } from './types';

/** What names a map: the configuration, the kind of item, the issue type (statuses only), the template's name and the candidate. */
export interface MapChoice {
  fingerprint: string;
  itemKind: MapItem;
  /** The template's name for the issue type, for a status; empty for anything else. */
  issueType: string;
  templateItem: string;
  candidate: string;
}

export interface Suggestion extends MapChoice {
  shortId: string;
  match: MapMatch;
  /** `suggested` until a person approves it. `similar` matches never apply on their own. */
  state: 'suggested' | 'approved';
  /** The live approval, when there is one. */
  approvalId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  /** Projects in the configuration. */
  projects: number;
}

/**
 * Words that mark a name as automation. A name is split into words (on anything that is not a letter, and at a lower-case
 * to upper-case step), and refused when any whole word is in this list. A word that merely starts with one is not:
 * Cian, Ciaran, Botha, Scanlon, Cronin and Jobson are people.
 */
const AUTOMATION = new Set(['system', 'automation', 'automated', 'bot', 'bots', 'scan', 'scanner', 'estate', 'cron', 'job', 'service', 'script', 'sync', 'ci']);
const wordsOf = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w !== '');

/**
 * A named person, or an error. Blank names and names with a word of automation in them are refused.
 *
 * This is a seam until sign-in (packet 32). It checks a string the caller passes, not who sent the request, and it does
 * not look at account ids: an automation account with an opaque id and an ordinary name passes. Real identity comes with sign-in.
 */
export function requirePerson(name: string, what: string): string {
  const person = name.trim();
  if (person === '') throw new Error(`${what} needs the name of a person.`);
  if (person.length > 200) throw new Error(`${what}: the name is too long.`);
  if (wordsOf(person).some((w) => AUTOMATION.has(w))) throw new Error(`${what} needs the name of a person: "${person}" looks like automation, and automation never approves a map.`);
  return person;
}

const sameChoice = (a: MapChoice, b: MapChoice) => a.fingerprint === b.fingerprint && a.itemKind === b.itemKind && a.issueType === b.issueType && a.templateItem === b.templateItem && a.candidate === b.candidate;

type Reader = Pick<Database, 'select'>;

/**
 * The suggestions of one run, with who approved each, if anyone has. Ordered, so a screen or export does not move about.
 * A suggestion is shown as approved only on the scan the site shows now: an approval works out the classes of that scan alone,
 * so an older run's classes do not reflect it and must not say it was applied.
 */
export async function listSuggestions(db: Reader, runId: string): Promise<Suggestion[]> {
  const [run] = await db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
  if (!run) throw new Error(`There is no scan ${runId}.`);
  const rows = await db.select().from(t.estateSuggestedMap).where(eq(t.estateSuggestedMap.runId, runId));
  const configs = await db.select({ fingerprint: t.estateConfiguration.fingerprint, shortId: t.estateConfiguration.shortId }).from(t.estateConfiguration).where(eq(t.estateConfiguration.runId, runId));
  const links = await db.select({ fingerprint: t.estateProjectConfiguration.fingerprint, n: sql<number>`count(*)::int` }).from(t.estateProjectConfiguration).where(eq(t.estateProjectConfiguration.runId, runId)).groupBy(t.estateProjectConfiguration.fingerprint);
  const shown = (await currentScan(db, run.site))?.id === run.id;
  const live = shown ? await db.select().from(t.estateApprovedMap).where(and(eq(t.estateApprovedMap.site, run.site), isNull(t.estateApprovedMap.lapsedAt))) : [];
  const out = rows.map((r): Suggestion => {
    const a = live.find((x) => sameChoice(x, r));
    return {
      fingerprint: r.fingerprint,
      itemKind: r.itemKind,
      issueType: r.issueType,
      templateItem: r.templateItem,
      candidate: r.candidate,
      shortId: configs.find((c) => c.fingerprint === r.fingerprint)?.shortId ?? '',
      match: r.match,
      state: a ? 'approved' : 'suggested',
      approvalId: a?.id ?? null,
      approvedBy: a?.approvedBy ?? null,
      approvedAt: a?.approvedAt ?? null,
      projects: links.find((l) => l.fingerprint === r.fingerprint)?.n ?? 0,
    };
  });
  const key = (s: Suggestion) => JSON.stringify([s.fingerprint, s.itemKind, s.issueType, s.templateItem, s.candidate]);
  return out.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Takes the write gate exclusively, then returns the run, which must be the one the site shows now. A scan's write
 * holds the gate shared, so an approval waits for a write in flight and a later write sees it; two approvals take
 * turns. An older run, a one-project run or one that is not complete is refused: its classes are not what a person sees.
 */
async function shownRun(tx: Tx, runId: string, verb: 'approved' | 'withdrawn') {
  await tx.execute(sql`select pg_advisory_xact_lock(${WRITE_GATE})`);
  const [run] = await tx.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
  if (!run) throw new Error(`There is no scan ${runId}.`);
  if (run.status !== 'complete') throw new Error(`Scan ${runId} is ${run.status}. A map can be ${verb} only on a complete scan.`);
  if (run.kind === 'project') throw new Error(`Scan ${runId} read one project, which is never the scan shown. A map can be ${verb} only on the scan shown.`);
  const shown = await currentScan(tx, run.site);
  if (shown?.id !== run.id) throw new Error(`Scan ${runId} is not the scan shown: a newer scan has finished. Reload the page and ${verb === 'approved' ? 'approve' : 'withdraw'} again.`);
  return run;
}

/** Postgres refused a second row for a unique index; the driver may wrap it. */
const isUniqueViolation = (e: unknown): boolean => {
  for (let x: unknown = e, n = 0; x && typeof x === 'object' && n < 4; x = (x as { cause?: unknown }).cause, n++) if ((x as { code?: unknown }).code === '23505') return true;
  return false;
};

export interface ApprovalResult {
  /** The approval's id. */
  id: string;
  /** Projects of each class after the classes were worked out again. */
  classes: Record<EstateClass, number>;
}

/**
 * Records that a named person approved a suggested map, then works the classes of the run out again. Only a name this
 * run suggested for the item can be approved. It is one transaction: if the classes cannot be worked out, nothing is recorded.
 * Approving the same map twice changes nothing. An item with another live map must have it withdrawn first.
 */
export async function approveMap(db: Database, input: MapChoice & { runId: string; approvedBy: string }): Promise<ApprovalResult> {
  const person = requirePerson(input.approvedBy, 'An approval');
  try {
    return await db.transaction(async (tx) => {
    const run = await shownRun(tx, input.runId, 'approved');
    const a = t.estateApprovedMap;
    const [suggested] = await tx
      .select()
      .from(t.estateSuggestedMap)
      .where(and(eq(t.estateSuggestedMap.runId, run.id), eq(t.estateSuggestedMap.fingerprint, input.fingerprint), eq(t.estateSuggestedMap.itemKind, input.itemKind), eq(t.estateSuggestedMap.issueType, input.issueType), eq(t.estateSuggestedMap.templateItem, input.templateItem), eq(t.estateSuggestedMap.candidate, input.candidate)));
    if (!suggested) throw new Error(`"${input.candidate}" was not suggested for ${input.itemKind} "${input.templateItem}" in this scan. Only a suggested name can be approved.`);
    const live = await tx.select().from(a).where(and(eq(a.site, run.site), eq(a.fingerprint, input.fingerprint), eq(a.itemKind, input.itemKind), eq(a.issueType, input.issueType), isNull(a.lapsedAt)));
    const same = live.find((x) => x.templateItem === input.templateItem && x.candidate === input.candidate);
    if (same) return { id: same.id, classes: await reassess(tx, run.id) };
    const item = live.find((x) => x.templateItem === input.templateItem);
    if (item) throw new Error(`${input.itemKind} "${input.templateItem}" is already mapped to "${item.candidate}". Withdraw that map first.`);
    const taken = live.find((x) => x.candidate === input.candidate);
    if (taken) throw new Error(`"${input.candidate}" is already mapped to "${taken.templateItem}". One name can stand for only one template item. Withdraw that map first.`);
    const [row] = await tx
      .insert(a)
      .values({ site: run.site, fingerprint: input.fingerprint, itemKind: input.itemKind, issueType: input.issueType, templateItem: input.templateItem, candidate: input.candidate, approvedBy: person, approvedAt: new Date().toISOString() })
      .returning({ id: a.id });
    return { id: row!.id, classes: await reassess(tx, run.id) };
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new Error('Another approval of this map was recorded at the same moment. Reload the page and look again.');
    throw e;
  }
}

/**
 * Withdraws a live approval, recording who did and when, and works the classes of the run out again. The map is kept
 * as a lapsed row, so there is a record that it was once approved. Withdrawing one that is already withdrawn is an error.
 */
export async function withdrawMap(db: Database, input: { runId: string; approvalId: string; withdrawnBy: string }): Promise<{ classes: Record<EstateClass, number> }> {
  const person = requirePerson(input.withdrawnBy, 'A withdrawal');
  return db.transaction(async (tx) => {
    const run = await shownRun(tx, input.runId, 'withdrawn');
    const a = t.estateApprovedMap;
    const done = await tx
      .update(a)
      .set({ lapsedAt: new Date().toISOString(), withdrawnBy: person })
      .where(and(eq(a.id, input.approvalId), eq(a.site, run.site), isNull(a.lapsedAt)))
      .returning({ id: a.id });
    if (done.length === 0) throw new Error(`There is no live approval ${input.approvalId} for this site.`);
    return { classes: await reassess(tx, run.id) };
  });
}
