/**
 * How many items one Jira request asks for. A module with no imports, so that `lib/config/jira.ts` can price a
 * request without pulling in the client (review 12.2, S4).
 */
export const SEARCH_PAGE_SIZE = 100;
export const CHANGELOG_BATCH_SIZE = 1000;
export const SPRINT_PAGE_SIZE = 50;
export const USER_BATCH_SIZE = 50;
