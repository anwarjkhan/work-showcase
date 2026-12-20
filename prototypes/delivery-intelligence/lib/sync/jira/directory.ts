import { isNull } from 'drizzle-orm';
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
          initials: p.name
            .split(/\s+/)
            .map((s) => s[0])
            .join('')
            .toUpperCase(),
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
