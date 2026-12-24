/**
 * Reading Jira again (packet 15, rules 1 and 6, 3.1 and 3.3). Every query is built with `openOnly`, every issue that
 * comes back is checked with `isRestricted` and dropped, and nothing counts what was dropped. The client is the
 * read-only one, held to the check's budget reservation.
 */
import type { JiraConfig } from '@/lib/config/jira';
import type { JiraClient } from '@/lib/sync/jira/client';
import { idScope, isRestricted, MAX_IDS, openOnly, SECURITY_FIELD } from '@/lib/sync/jira/restricted';
import type { JiraChangelogHistory, JiraIssue } from '@/lib/sync/jira/types';
import { typeIdOf } from './book';

const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
const SYSTEM = ['summary', 'issuetype', 'project', 'status', 'assignee', 'created', 'updated', 'resolutiondate', 'labels', 'issuelinks', 'parent', SECURITY_FIELD];
/** What the counts, the joins and rule 5 need of every issue. */
const INDEX_LOGICAL = ['deliverableId', 'pod', 'workProductType', 'reviewRole', 'pdlcStage'];

const open = (issues: JiraIssue[]) => issues.filter((i) => i && typeof i.id === 'string' && !isRestricted(i));

/**
 * Every open issue of each project, one search for each project and issue type. An issue whose type or project is not
 * the one asked for is not kept, so a Jira that ignores part of the query cannot add to a count.
 */
export async function readIndex(client: JiraClient, config: JiraConfig, projects: string[], map: Readonly<Record<string, string>>): Promise<Map<string, JiraIssue>> {
  const fields = [...new Set(['id', 'key', 'issuetype', 'status', 'updated', 'project', 'parent', 'issuelinks', SECURITY_FIELD, ...INDEX_LOGICAL.flatMap((k) => (map[k] ? [map[k]!] : []))])];
  const index = new Map<string, JiraIssue>();
  for (const project of projects) {
    if (!PROJECT_KEY.test(project)) throw new Error('Invalid project key.');
    for (const [typeId, name] of Object.entries(config.issueTypes)) {
      if (/["\\]/.test(name)) throw new Error('Invalid issue type name.');
      for await (const page of client.searchAll(openOnly(`project = "${project}" AND issuetype = "${name}"`, 'id'), fields))
        for (const issue of open(page))
          if (typeIdOf(issue.fields?.issuetype?.name) === typeId && issue.fields?.project?.key === project) index.set(issue.id, issue);
    }
  }
  return index;
}

/** The issues, by id, 100 at a time, with every field the rules read. */
export async function readFull(client: JiraClient, ids: string[], map: Readonly<Record<string, string>>): Promise<Map<string, JiraIssue>> {
  const fields = [...new Set([...SYSTEM, ...Object.values(map)])];
  const wanted = new Set(ids);
  const full = new Map<string, JiraIssue>();
  const list = [...wanted].map(Number).sort((a, b) => a - b);
  for (let i = 0; i < list.length; i += MAX_IDS)
    for await (const page of client.searchAll(openOnly(idScope(list.slice(i, i + MAX_IDS)), 'id'), fields))
      for (const issue of open(page)) if (wanted.has(issue.id)) full.set(issue.id, issue);
  return full;
}

export async function readHistories(client: JiraClient, ids: string[]): Promise<Map<string, JiraChangelogHistory[]>> {
  if (!ids.length) return new Map();
  return client.changelogs(ids);
}
