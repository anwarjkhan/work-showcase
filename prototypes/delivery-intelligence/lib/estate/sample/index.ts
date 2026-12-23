/**
 * The sample Jira estate (packet 08 section 9, task 08.3). Test and tool data only: nothing in the
 * static app may import this folder.
 */
export { buildSite, jiraTime, SOURCES, type Site } from './build';
export { buildEstate } from './estate';
export { buildConfigs, baseConfig } from './configs';
export { createFakeJira, type FakeCall, type FakeJira, type FakeJiraOptions } from './fake-fetch';
export { ALLOWED_REQUESTS, FakeJiraRefusal, PROJECT_ID_BATCH } from './routes';
export { PERSONAL_MARKERS, PEOPLE_BY_ID, type PersonalMarker } from './people';
export { SAMPLE_PROJECTS } from './projects';
export * from './model';
export * from './expected';
export * from './cases';
