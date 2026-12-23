/**
 * The sample estate as the screen shows it (work packet 08, task 08.8). The static app has no database and no Jira, so
 * it reads this stored view. `sample-view.json` is the view of a scan of the invented sample estate; a database test
 * (`view.sample.test.ts`) scans the sample again and fails if the file differs, and says how to write it again.
 *
 * Nothing here is real: every project, field and name was invented for the sample.
 */
import data from './sample-view.json';
import type { EstateView } from './view';

export const SAMPLE_ESTATE_VIEW: EstateView = data as unknown as EstateView;
