import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { JiraError } from './errors';
import type { JiraIssue, JiraChangelogHistory, JiraSprint, JiraUser, JiraAccountType } from './types';
import { validInstant } from './normalise/context';

const isNumericId = (value: unknown) => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));

export function numericId(value: string) {
  const number = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(number)) throw new JiraError('Jira returned an invalid numeric id.');
  return number;
}

/** sha256 of the canonical JSON of a payload, keys sorted. */
export function payloadHash(issue: JiraIssue) {
  return createHash('sha256')
    .update(
      JSON.stringify(issue, (_, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((k) => [k, value[k]]),
            )
          : value,
      ),
    )
    .digest('hex');
}

export function newest(page: JiraIssue[], projects: string[]) {
  const chosen = new Map<string, JiraIssue>();
  for (const issue of page) {
    numericId(issue.id);
    if (
      !projects.includes(issue.fields?.project?.key) ||
      !issue.key ||
      !validInstant(issue.fields.updated) ||
      !issue.fields.issuetype?.name
    )
      throw new JiraError('Jira returned an incomplete issue or an issue outside the requested scope.');
    const prev = chosen.get(issue.id);
    if (
      !prev ||
      Date.parse(issue.fields.updated) > Date.parse(prev.fields.updated) ||
      (Date.parse(issue.fields.updated) === Date.parse(prev.fields.updated) && JSON.stringify(issue) > JSON.stringify(prev))
    )
      chosen.set(issue.id, issue);
  }
  return [...chosen.values()];
}

export async function writePage(db: Database, page: JiraIssue[], fetchedAt: string, changed: Set<number>) {
  if (!page.length) return;
  const old = await db
    .select({ id: t.jiraIssue.jiraId, hash: t.jiraIssue.payloadHash, updated: t.jiraIssue.updated, deleted: t.jiraIssue.deletedAt })
    .from(t.jiraIssue)
    .where(
      inArray(
        t.jiraIssue.jiraId,
        page.map((i) => numericId(i.id)),
      ),
    );
  const byId = new Map(old.map((row) => [row.id, row]));
  const same: number[] = [];
  const rows = page.flatMap((issue) => {
    const jiraId = numericId(issue.id),
      hashed = payloadHash(issue),
      prev = byId.get(jiraId);
    if (prev && Date.parse(prev.updated) > Date.parse(issue.fields.updated)) return [];
    if (prev?.hash === hashed && !prev.deleted) {
      same.push(jiraId);
      return [];
    }
    changed.add(jiraId);
    return [
      {
        jiraId,
        key: issue.key,
        projectKey: issue.fields.project.key,
        issueType: issue.fields.issuetype.name,
        updated: issue.fields.updated,
        payload: issue,
        payloadHash: hashed,
        fetchedAt,
        deletedAt: null,
      },
    ];
  });
  if (same.length) await db.update(t.jiraIssue).set({ fetchedAt }).where(inArray(t.jiraIssue.jiraId, same));
  if (rows.length)
    await db
      .insert(t.jiraIssue)
      .values(rows)
      .onConflictDoUpdate({
        target: t.jiraIssue.jiraId,
        // A run that read an older copy of a moved issue cannot overwrite a newer one that another run has written.
        setWhere: sql`"jira_issue"."updated" <= excluded.updated`,
        set: {
          key: sql`excluded.key`,
          projectKey: sql`excluded.project_key`,
          issueType: sql`excluded.issue_type`,
          updated: sql`excluded.updated`,
          payload: sql`excluded.payload`,
          payloadHash: sql`excluded.payload_hash`,
          fetchedAt,
          deletedAt: null,
        },
      });
}

function* batches<T>(values: T[]) {
  for (let start = 0; start < values.length; start += 500) yield values.slice(start, start + 500);
}

export async function loadIssues(db: Database, projects: string[]) {
  const rows = await db
    .select({ payload: t.jiraIssue.payload })
    .from(t.jiraIssue)
    .where(and(inArray(t.jiraIssue.projectKey, projects), isNull(t.jiraIssue.deletedAt)));
  return rows.map((r) => r.payload as JiraIssue);
}

/**
 * A key names one issue. When this run fetched an issue whose key a stored one still holds, the stored one is
 * gone: its project was recreated, or it moved away. (A stored issue that only changed its key was fetched too.)
 * Only reads. The rows are marked in the write phase, after the writer lock (`markReplaced`).
 */
export async function findReusedKeys(db: Database, projects: string[], fetched: ReadonlyMap<string, JiraIssue>) {
  const live = await db
    .select({ id: t.jiraIssue.jiraId, key: t.jiraIssue.key })
    .from(t.jiraIssue)
    .where(and(inArray(t.jiraIssue.projectKey, projects), isNull(t.jiraIssue.deletedAt)))
    .orderBy(t.jiraIssue.jiraId);
  const holders = new Map<string, number>();
  for (const { id, key } of live) {
    if (!fetched.has(String(id))) continue;
    if (holders.has(key)) throw new JiraError(`Jira returned two issues with the key ${key}. Retry the run.`);
    holders.set(key, id);
  }
  return live.filter((row) => holders.has(row.key) && holders.get(row.key) !== row.id);
}

export async function markReplaced(db: Database, replaced: { id: number }[], deletedAt: string) {
  for (const group of batches(replaced))
    await db
      .update(t.jiraIssue)
      .set({ deletedAt })
      .where(
        inArray(
          t.jiraIssue.jiraId,
          group.map((row) => row.id),
        ),
      );
}

/** The users and sprints of earlier runs, in the shape Jira sends them. */
export async function storedUsers(db: Database, accounts: string[]): Promise<JiraUser[]> {
  const wanted = new Set(accounts);
  const rows = await db.select().from(t.jiraUser).orderBy(t.jiraUser.accountId);
  return rows
    .filter((u) => wanted.has(u.accountId))
    .map(({ accountId, displayName, active, accountType, email }) => ({
      accountId,
      displayName,
      active,
      accountType: accountType as JiraAccountType,
      emailAddress: email ?? undefined,
    }));
}

export async function storedSprints(db: Database): Promise<JiraSprint[]> {
  const iso = (value: string | null) => (value ? new Date(value).toISOString() : undefined);
  const rows = await db.select().from(t.jiraSprint).orderBy(t.jiraSprint.sprintId);
  return rows.map((s) => ({
    id: s.sprintId,
    name: s.name,
    state: s.state as JiraSprint['state'],
    originBoardId: s.boardId,
    startDate: iso(s.start),
    endDate: iso(s.end),
  }));
}

export async function writeLinks(db: Database, issues: JiraIssue[], projectKeys: string[]) {
  const links = new Map<number, typeof t.jiraIssueLink.$inferInsert>();
  for (const issue of issues)
    for (const link of Array.isArray(issue.fields.issuelinks) ? issue.fields.issuelinks : []) {
      // The normaliser reads links from the issue and reports what it cannot use. This table leaves them out.
      if (![link?.id, link?.inwardIssue?.id ?? issue.id, link?.outwardIssue?.id ?? issue.id].every(isNumericId) || !link.type?.name) continue;
      const linkId = numericId(link.id);
      links.set(linkId, {
        linkId,
        type: link.type.name,
        inwardIssueId: numericId(link.inwardIssue?.id ?? issue.id),
        outwardIssueId: numericId(link.outwardIssue?.id ?? issue.id),
      });
    }
  for (const group of batches([...links.values()]))
    await db
      .insert(t.jiraIssueLink)
      .values(group)
      .onConflictDoUpdate({
        target: t.jiraIssueLink.linkId,
        set: { type: sql`excluded.type`, inwardIssueId: sql`excluded.inward_issue_id`, outwardIssueId: sql`excluded.outward_issue_id` },
      });
  // A link that Jira no longer lists, with an end in one of these projects, goes.
  const scoped = db.select({ id: t.jiraIssue.jiraId }).from(t.jiraIssue).where(inArray(t.jiraIssue.projectKey, projectKeys));
  const kept = sql`select (jsonb_array_elements_text(${JSON.stringify([...links.keys()])}::jsonb))::bigint`;
  await db.execute(
    sql`delete from raw.jira_issue_link where (inward_issue_id in (${scoped}) or outward_issue_id in (${scoped})) and link_id not in (${kept})`,
  );
}

type ChangelogRow = typeof t.jiraChangelog.$inferInsert;

function usableEntries(histories: Map<string, JiraChangelogHistory[]>) {
  const entries = new Map<number, ChangelogRow>();
  /** Entries the table cannot hold. They go on to the normaliser, which reports them. */
  const unusable = new Map<string, JiraChangelogHistory[]>();
  for (const [id, list] of histories)
    for (const h of list) {
      if (!isNumericId(h?.id) || !validInstant(h.created)) {
        unusable.set(id, [...(unusable.get(id) ?? []), h]);
        continue;
      }
      const historyId = numericId(h.id);
      entries.set(historyId, {
        historyId,
        issueId: numericId(id),
        created: h.created,
        items: h.items ?? [],
        authorAccountId: h.author?.accountId ?? null,
        authorAccountType: h.author?.accountType ?? null,
      });
    }
  return { entries, unusable };
}

/** Stored history in the shape Jira sends it, with the entries the table cannot hold added. */
function shaped(rows: ChangelogRow[], unusable: Map<string, JiraChangelogHistory[]>) {
  const all = new Map<string, JiraChangelogHistory[]>();
  for (const h of rows) {
    const id = String(h.issueId),
      list = all.get(id) ?? [];
    list.push({
      id: String(h.historyId),
      created: new Date(h.created).toISOString(),
      items: h.items as JiraChangelogHistory['items'],
      author: { accountId: h.authorAccountId ?? '', accountType: (h.authorAccountType ?? 'app') as JiraAccountType, displayName: '' },
    });
    all.set(id, list);
  }
  for (const [id, list] of unusable) all.set(id, [...(all.get(id) ?? []), ...list]);
  return all;
}

async function storedHistories(db: Database, projects: string[]) {
  const rows = await db
    .select({ h: t.jiraChangelog })
    .from(t.jiraChangelog)
    .innerJoin(t.jiraIssue, eq(t.jiraIssue.jiraId, t.jiraChangelog.issueId))
    .where(and(inArray(t.jiraIssue.projectKey, projects), isNull(t.jiraIssue.deletedAt)));
  return rows.map((r) => r.h as ChangelogRow);
}

/**
 * What `saveHistories` will return, worked out without writing, so that the fetch phase can name the accounts to ask
 * Jira for. `replaced` are the issues that `markReplaced` will take out.
 */
export async function previewHistories(
  db: Database,
  histories: Map<string, JiraChangelogHistory[]>,
  projects: string[],
  replaced: ReadonlySet<number>,
) {
  const { entries, unusable } = usableEntries(histories);
  const merged = new Map(
    (await storedHistories(db, projects)).filter((h) => !replaced.has(Number(h.issueId))).map((h) => [Number(h.historyId), h] as const),
  );
  for (const [id, entry] of entries) if (!replaced.has(Number(entry.issueId))) merged.set(id, entry);
  return shaped([...merged.values()], unusable);
}

export async function saveHistories(db: Database, histories: Map<string, JiraChangelogHistory[]>, projects: string[]) {
  const { entries, unusable } = usableEntries(histories);
  for (const group of batches([...entries.values()]))
    await db
      .insert(t.jiraChangelog)
      .values(group)
      .onConflictDoUpdate({
        target: t.jiraChangelog.historyId,
        set: {
          items: sql`excluded.items`,
          created: sql`excluded.created`,
          authorAccountId: sql`excluded.author_account_id`,
          authorAccountType: sql`excluded.author_account_type`,
        },
      });
  return shaped(await storedHistories(db, projects), unusable);
}

/** An account of an unknown kind is never taken for a person, so it decides nothing. */
export function usableUsers(users: JiraUser[]): JiraUser[] {
  return users.map((u) => ({ ...u, displayName: u.displayName ?? '', active: u.active ?? false, accountType: u.accountType ?? 'app' }));
}

export async function saveAccounts(db: Database, accounts: string[], users: JiraUser[], sprints: JiraSprint[]) {
  const rows = users.map((u) => ({
    accountId: u.accountId,
    displayName: u.displayName,
    active: u.active,
    accountType: u.accountType,
    email: u.emailAddress ?? null,
  }));
  const returned = new Set(users.map((u) => u.accountId));
  for (const group of batches(accounts.filter((id) => !returned.has(id))))
    await db.update(t.jiraUser).set({ active: false, email: null }).where(inArray(t.jiraUser.accountId, group));
  for (const group of batches(rows))
    await db
      .insert(t.jiraUser)
      .values(group)
      .onConflictDoUpdate({
        target: t.jiraUser.accountId,
        set: {
          displayName: sql`excluded.display_name`,
          active: sql`excluded.active`,
          accountType: sql`excluded.account_type`,
          email: sql`excluded.email`,
        },
      });
  for (const group of batches(
    sprints.map((s) => ({
      sprintId: s.id,
      boardId: s.originBoardId!,
      name: s.name ?? `Sprint ${s.id}`,
      state: s.state,
      start: validInstant(s.startDate) ? s.startDate : null,
      end: validInstant(s.endDate) ? s.endDate : null,
    })),
  ))
    await db
      .insert(t.jiraSprint)
      .values(group)
      .onConflictDoUpdate({
        target: t.jiraSprint.sprintId,
        set: {
          boardId: sql`excluded.board_id`,
          name: sql`excluded.name`,
          state: sql`excluded.state`,
          start: sql`excluded.start`,
          end: sql`excluded.end`,
        },
      });
}

/**
 * The site's field and status maps. Rows are upserted, then the site's rows that are not in the new set go, so a
 * reader never sees the map empty and two runs for different projects do not collide on its keys.
 */
export async function saveMaps(
  db: Database,
  site: string,
  fields: (typeof t.fieldMap.$inferInsert)[],
  statuses: (typeof t.statusMap.$inferInsert)[],
) {
  if (fields.length)
    await db
      .insert(t.fieldMap)
      .values(fields)
      .onConflictDoUpdate({
        target: [t.fieldMap.site, t.fieldMap.logicalName],
        set: { fieldId: sql`excluded.field_id`, fieldName: sql`excluded.field_name`, resolvedAt: sql`excluded.resolved_at` },
      });
  const fieldNames = new Set(fields.map((f) => f.logicalName));
  const oldFields = await db.select({ name: t.fieldMap.logicalName }).from(t.fieldMap).where(eq(t.fieldMap.site, site));
  const goneFields = oldFields.filter((f) => !fieldNames.has(f.name)).map((f) => f.name);
  if (goneFields.length) await db.delete(t.fieldMap).where(and(eq(t.fieldMap.site, site), inArray(t.fieldMap.logicalName, goneFields)));
  for (const group of batches(statuses))
    await db
      .insert(t.statusMap)
      .values(group)
      .onConflictDoUpdate({
        target: [t.statusMap.site, t.statusMap.workflow, t.statusMap.statusId],
        set: { statusName: sql`excluded.status_name`, mapsTo: sql`excluded.maps_to`, resolvedAt: sql`excluded.resolved_at` },
      });
  const statusKeys = new Set(statuses.map((s) => s.workflow + '\u0000' + s.statusId));
  const oldStatuses = await db
    .select({ workflow: t.statusMap.workflow, id: t.statusMap.statusId })
    .from(t.statusMap)
    .where(eq(t.statusMap.site, site));
  for (const gone of oldStatuses.filter((s) => !statusKeys.has(s.workflow + '\u0000' + s.id)))
    await db.delete(t.statusMap).where(and(eq(t.statusMap.site, site), eq(t.statusMap.workflow, gone.workflow), eq(t.statusMap.statusId, gone.id)));
}
