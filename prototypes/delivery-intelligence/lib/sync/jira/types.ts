/**
 * Jira Cloud response shapes the sync reads: REST v3 and Agile v1. Only the
 * properties we read are typed. Sample payloads in `fixtures/` use these types.
 */

/** Atlassian Document Format, as Jira sends paragraph fields. */
export interface JiraAdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: JiraAdfNode[];
}

export interface JiraAdfDocument {
  type: 'doc';
  version: number;
  content: JiraAdfNode[];
}

export type JiraAccountType = 'atlassian' | 'app' | 'customer';

export interface JiraUser {
  self?: string;
  accountId: string;
  accountType: JiraAccountType;
  displayName: string;
  active: boolean;
  /** Hidden by some privacy settings, and never present on an app account. */
  emailAddress?: string;
  timeZone?: string;
}

/** `GET /rest/api/3/user/bulk` */
export interface JiraUserBulkPage {
  maxResults: number;
  startAt: number;
  total: number;
  isLast: boolean;
  values: JiraUser[];
}

export type JiraStatusCategoryKey = 'new' | 'indeterminate' | 'done';

export interface JiraStatusCategory {
  self?: string;
  id: number;
  key: JiraStatusCategoryKey;
  name: string;
  colorName?: string;
}

/** `GET /rest/api/3/status` (an array of these). */
export interface JiraStatus {
  self?: string;
  id: string;
  name: string;
  description?: string;
  untranslatedName?: string;
  statusCategory: JiraStatusCategory;
}

/** `GET /rest/api/3/field` (an array of these). */
export interface JiraFieldDefinition {
  id: string;
  key?: string;
  name: string;
  custom: boolean;
  orderable?: boolean;
  navigable?: boolean;
  searchable?: boolean;
  clauseNames?: string[];
  schema?: { type: string; items?: string; system?: string; custom?: string; customId?: number };
}

export interface JiraIssueType {
  id: string;
  name: string;
  subtask: boolean;
  hierarchyLevel: number;
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

/** A select-list value: Jira sends `{ value, id }`, or null when empty. */
export interface JiraOption {
  self?: string;
  id: string;
  value: string;
}

export interface JiraSprintValue {
  id: number;
  name: string;
  state: 'future' | 'active' | 'closed';
  boardId?: number;
  goal?: string;
  startDate?: string;
  endDate?: string;
}

export interface JiraLinkType {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

/** The issue on the other end of a link, as the search result abbreviates it. */
export interface JiraLinkedIssue {
  id: string;
  key: string;
  self?: string;
  fields?: { summary: string; status: JiraIssueStatus; issuetype: JiraIssueType };
}

/** The one on whose `issuelinks` the entry sits is the outward issue when `inwardIssue` is set, and the inward issue when `outwardIssue` is set. */
export interface JiraIssueLink {
  id: string;
  type: JiraLinkType;
  inwardIssue?: JiraLinkedIssue;
  outwardIssue?: JiraLinkedIssue;
}

export interface JiraIssueStatus {
  id: string;
  name: string;
  statusCategory?: JiraStatusCategory;
}

export interface JiraParentRef {
  id: string;
  key: string;
  self?: string;
  fields?: { summary: string; status: JiraIssueStatus; issuetype: JiraIssueType };
}

/**
 * The fields of an issue. Custom fields are `customfield_<n>`; the sync resolves
 * the ids by name (`GET /rest/api/3/field`), so they are read through the index signature.
 */
export interface JiraIssueFields {
  summary: string;
  issuetype: JiraIssueType;
  project: JiraProject;
  status: JiraIssueStatus;
  description: JiraAdfDocument | null;
  assignee: JiraUser | null;
  reporter: JiraUser | null;
  created: string;
  updated: string;
  duedate: string | null;
  resolutiondate?: string | null;
  labels: string[];
  issuelinks: JiraIssueLink[];
  parent?: JiraParentRef;
  [key: string]: unknown;
}

export interface JiraIssue {
  id: string;
  key: string;
  self?: string;
  expand?: string;
  fields: JiraIssueFields;
}

/** `POST /rest/api/3/search/jql` */
export interface JiraSearchPage {
  issues: JiraIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

export interface JiraChangelogItem {
  field: string;
  fieldId?: string;
  fieldtype: string;
  from: string | null;
  fromString: string | null;
  to: string | null;
  toString: string | null;
}

export interface JiraChangelogAuthor {
  self?: string;
  accountId: string;
  accountType: JiraAccountType;
  displayName: string;
  active?: boolean;
}

export interface JiraChangelogHistory {
  id: string;
  author: JiraChangelogAuthor;
  created: string;
  items: JiraChangelogItem[];
}

/** One response of `POST /rest/api/3/changelog/bulkfetch`. */
export interface JiraBulkChangelogPage {
  issueChangeLogs: Array<{ issueId: string; changeHistories: JiraChangelogHistory[] }>;
  nextPageToken?: string;
}

export interface JiraSprint {
  id: number;
  self?: string;
  state: 'future' | 'active' | 'closed';
  name: string;
  startDate?: string;
  endDate?: string;
  completeDate?: string;
  originBoardId?: number;
  goal?: string;
}

/** `GET /rest/agile/1.0/board/{id}/sprint` */
export interface JiraSprintPage {
  maxResults: number;
  startAt: number;
  isLast: boolean;
  values: JiraSprint[];
}
