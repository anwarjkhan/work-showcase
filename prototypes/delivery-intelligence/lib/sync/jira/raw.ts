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

function hash(issue: JiraIssue) {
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
      payloadHash = hash(issue),
      prev = byId.get(jiraId);
    if (prev && Date.parse(prev.updated) > Date.parse(issue.fields.updated)) return [];
    if (prev?.hash === payloadHash && !prev.deleted) {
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
        payloadHash,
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
 */
export async function dropReusedKeys(db: Database, projects: string[], fetched: ReadonlyMap<string, JiraIssue>, deletedAt: string) {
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
  const replaced = live.filter((row) => holders.has(row.key) && holders.get(row.key) !== row.id);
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
  return replaced;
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
  const scoped = db.select({ id: t.jiraIssue.jiraId }).from(t.jiraIssue).where(inArray(t.jiraIssue.projectKey, projectKeys));
  await db.execute(sql`delete from raw.jira_issue_link where inward_issue_id in (${scoped}) or outward_issue_id in (${scoped})`);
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
  for (const group of batches([...links.values()])) await db.insert(t.jiraIssueLink).values(group);
}

export async function saveHistories(db: Database, histories: Map<string, JiraChangelogHistory[]>, projects: string[]) {
  const entries = new Map<number, typeof t.jiraChangelog.$inferInsert>();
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
  const rows = await db
    .select({ h: t.jiraChangelog })
    .from(t.jiraChangelog)
    .innerJoin(t.jiraIssue, eq(t.jiraIssue.jiraId, t.jiraChangelog.issueId))
    .where(and(inArray(t.jiraIssue.projectKey, projects), isNull(t.jiraIssue.deletedAt)));
  const all = new Map<string, JiraChangelogHistory[]>();
  for (const { h } of rows) {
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
