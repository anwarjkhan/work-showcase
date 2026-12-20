/** Turns what a scan read into configurations, scores and classes. Tasks 08.5 and 08.6 build this. */
import { JiraError } from '@/lib/sync/jira/errors';
import type { Assess } from './scan';

/** Until then a scan stops here as partial, so one without classes is never the current view, and a later run can carry on. */
export const assess: Assess = async () => {
  throw new JiraError('Everything was read. Comparing it with the template is not built yet, so the scan is not complete.');
};
