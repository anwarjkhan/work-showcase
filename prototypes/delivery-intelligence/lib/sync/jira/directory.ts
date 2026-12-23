import { eq, isNull } from 'drizzle-orm';
import { HUBS } from '@/lib/data/synthetic/reference';
import { DELIVERY_PORTFOLIOS } from '@/lib/data/synthetic/catalogue';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import type { NormaliserDirectory } from './normalise/types';

type Hub = Omit<typeof t.hub.$inferInsert, 'source' | 'position'>;
export interface JiraDirectory extends NormaliserDirectory {
  hubs: readonly Hub[];
  pods: ReadonlyArray<NormaliserDirectory['pods'][number] & { leadId: string }>;
}

/** Without a directory of its own, a run starts with one hub and nobody in it. People and deliverables are not put there (C4). */
export function defaultDirectory(defaultHubId: string): JiraDirectory {
  const hub = HUBS.find((h) => h.id === defaultHubId);
  if (!hub) throw Error('Unknown Jira default hub');
  return { hubs: [hub], people: [], pods: [], agentIdentities: [] };
}

/** The first letter or digit of the first and last word that has one: "Ada E. (Contractor)" gives "AC". */
const initialsOf = (name: string) => {
  const first = name.split(/\s+/).flatMap((word) => word.match(/[\p{L}\p{N}]/u) ?? []);
  return ((first[0] ?? '') + (first.length > 1 ? first.at(-1)! : '')).toUpperCase();
};

/** Pod leads are people, so write those directory records before the pods. Existing local records take precedence. */
export async function ensureDirectory(db: Database, directory: JiraDirectory, syncedAt: string) {
  const meta = (position: number) => ({ source: 'jira' as const, position, syncedAt });
  await db
    .insert(t.hub)
    .values(directory.hubs.map((h, i) => ({ ...h, ...meta(i) })))
    .onConflictDoNothing();
  await db
    .insert(t.portfolio)
    .values(DELIVERY_PORTFOLIOS.map((p, i) => ({ ...p, ...meta(i) })))
    .onConflictDoNothing();
  if (directory.people.length)
    await db
      .insert(t.person)
      .values(
        directory.people.map((p, i) => ({
          ...p,
          ...meta(i),
          roles: [],
          title: '',
          initials: initialsOf(p.name),
        })),
      )
      .onConflictDoNothing();
  if (directory.pods.length)
    await db
      .insert(t.pod)
      .values(
        directory.pods.map((p, i) => ({
          id: p.podId,
          hubId: p.hubId,
          name: p.jiraOption,
          jiraOption: p.jiraOption,
          leadId: p.leadId,
          focus: '',
          ...meta(i),
        })),
      )
      .onConflictDoNothing();
  if (directory.agentIdentities.length)
    await db
      .insert(t.agentIdentity)
      .values(directory.agentIdentities.map((a, i) => ({ ...a, ...meta(i) })))
      .onConflictDoNothing();
  for (const pod of directory.pods) {
    const members = directory.people.filter((p) => p.podId === pod.podId);
    const agents = directory.agentIdentities.filter((a) => a.podId === pod.podId);
    if (members.length)
      await db
        .insert(t.podMember)
        .values(members.map((p, position) => ({ podId: pod.podId, position, personId: p.id })))
        .onConflictDoNothing();
    if (agents.length)
      await db
        .insert(t.podAgentIdentity)
        .values(agents.map((a, position) => ({ podId: pod.podId, position, agentIdentityId: a.id })))
        .onConflictDoNothing();
  }
}

/**
 * A name that says who someone is. Jira shows "Former user" or "Deleted user" for accounts that are gone, and some
 * sites show an address or the account id. A name without a letter, or with invisible or direction characters,
 * cannot be trusted either.
 */
function isName(name: string, accountId: string | null) {
  return (
    /\p{L}/u.test(name) &&
    !/[\p{Cc}\p{Cf}]/u.test(name) &&
    !/^(former|deleted) user$/i.test(name) &&
    !/\S@\S/.test(name) &&
    name !== accountId
  );
}

/**
 * Gives the people that came from Jira the names that raw holds now. The normaliser names a person only once, and
 * calls an account that Jira did not return "Former user". A known name is never replaced by a name that is not one
 * (see isName). People of another source keep the name they have.
 */
export async function refreshPeople(db: Database, syncedAt: string) {
  const people = await db
    .select({ id: t.person.id, accountId: t.person.accountId, name: t.person.name, initials: t.person.initials, displayName: t.jiraUser.displayName })
    .from(t.person)
    .innerJoin(t.jiraUser, eq(t.jiraUser.accountId, t.person.accountId))
    .where(eq(t.person.source, 'jira'));
  for (const person of people) {
    const name = person.displayName.trim();
    if (!isName(name, person.accountId)) continue;
    const initials = initialsOf(name);
    if (name !== person.name || initials !== person.initials)
      await db.update(t.person).set({ name, initials, syncedAt }).where(eq(t.person.id, person.id));
  }
}

export async function readDirectory(db: Database): Promise<NormaliserDirectory> {
  const people = await db.select().from(t.person).where(isNull(t.person.deletedAt));
  const pods = await db.select().from(t.pod).where(isNull(t.pod.deletedAt));
  const agentIdentities = await db.select().from(t.agentIdentity).where(isNull(t.agentIdentity.deletedAt));
  return {
    people,
    agentIdentities,
    pods: pods.flatMap((p) => (p.jiraOption ? [{ jiraOption: p.jiraOption, hubId: p.hubId, podId: p.id }] : [])),
  };
}
