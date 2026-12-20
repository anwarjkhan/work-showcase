/** Which scan the estate screen and exports show. */
import { and, desc, eq, ne } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import { estateScanRun } from '@/lib/db/schema';

/**
 * The complete full or delta scan of a site that finished last. A failed, partial, running or one-project
 * scan is never the current view. By finish, not start: a full scan can take days, and a delta that ran
 * meanwhile was copied from older data.
 */
export async function currentScan(db: Pick<Database, 'select'>, site: string) {
  const [run] = await db
    .select()
    .from(estateScanRun)
    .where(and(eq(estateScanRun.site, site), eq(estateScanRun.status, 'complete'), ne(estateScanRun.kind, 'project')))
    .orderBy(desc(estateScanRun.finishedAt), desc(estateScanRun.id))
    .limit(1);
  return run ?? null;
}
