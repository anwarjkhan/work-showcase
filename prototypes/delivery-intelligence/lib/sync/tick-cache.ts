/**
 * What the runs of one tick share (packet 12, 4.1): the field list, the statuses and the answer to the restricted
 * query, each fetched by the first run that needs it. It lives for one tick and is never stored. Only an answer
 * that came back is kept, so a failed request is asked again.
 */
import type { JiraClient } from './jira/client';
import type { JiraIssue } from './jira/types';

export interface TickCache {
  fields?: Awaited<ReturnType<JiraClient['fields']>>;
  statuses?: Awaited<ReturnType<JiraClient['statuses']>>;
  /** The restricted query's issues, as they came back. Held in memory only. */
  restricted?: JiraIssue[];
}

export const createTickCache = (): TickCache => ({});
