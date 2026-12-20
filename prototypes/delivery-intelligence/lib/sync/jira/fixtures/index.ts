/**
 * The fixture book: sample Jira payloads, loaded and typed. Written from the
 * public Jira Cloud REST v3 and Agile v1 response shapes; no site was called.
 * `README.md` in this folder maps each normaliser case (N01 to N82) to the issue
 * that covers it.
 */
import changelogsJson from './changelogs.json' with { type: 'json' };
import directoryJson from './directory.json' with { type: 'json' };
import fieldsJson from './fields.json' with { type: 'json' };
import fieldsSiteBJson from './fields-site-b.json' with { type: 'json' };
import searchPage1Json from './search-page-1.json' with { type: 'json' };
import searchPage2Json from './search-page-2.json' with { type: 'json' };
import sprintsJson from './sprints.json' with { type: 'json' };
import statusesJson from './statuses.json' with { type: 'json' };
import usersJson from './users.json' with { type: 'json' };
import type { AgentId } from '@/lib/types';
import type { JiraBulkChangelogPage, JiraFieldDefinition, JiraSearchPage, JiraSprintPage, JiraStatus, JiraUserBulkPage } from '../types';

/** The directory the normaliser is given. Not a Jira response. */
export interface DirectoryFixture {
  defaultHubId: string;
  hubs: Array<{ id: string; name: string }>;
  people: Array<{ id: string; name: string; accountId: string; hubId: string; podId: string | null }>;
  /** Jira pod option value to pod id and hub. */
  pods: Array<{ jiraOption: string; podId: string; hubId: string }>;
  agentIdentities: Array<{ id: string; agentId: AgentId; handle: string; accountId: string; podId: string | null; hubId: string | null; accountableOwnerId: string }>;
}

/** `users.json`: what was asked for, and what `GET /user/bulk` returned. */
export interface UsersFixture {
  request: { accountId: string[] };
  response: JiraUserBulkPage;
}

/** `changelogs.json`: two responses of the bulk fetch, joined by `nextPageToken`. */
export interface ChangelogsFixture {
  pages: JiraBulkChangelogPage[];
}

export const fields = fieldsJson as unknown as JiraFieldDefinition[];
export const fieldsSiteB = fieldsSiteBJson as unknown as JiraFieldDefinition[];
export const statuses = statusesJson as unknown as JiraStatus[];
export const searchPage1 = searchPage1Json as unknown as JiraSearchPage;
export const searchPage2 = searchPage2Json as unknown as JiraSearchPage;
export const changelogs = changelogsJson as unknown as ChangelogsFixture;
export const sprints = sprintsJson as unknown as JiraSprintPage;
export const users = usersJson as unknown as UsersFixture;
export const directory = directoryJson as unknown as DirectoryFixture;

/** Every fixture, for a test that wants the whole set (N80, N81). */
export const jiraFixtures = { fields, fieldsSiteB, statuses, searchPage1, searchPage2, changelogs, sprints, users, directory };
