/**
 * Reads one scan run and resolves every live company-managed project into a configuration, grouped by
 * fingerprint (packet 08, section 3). Each table is read once for the run, not once for each project.
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '@/lib/db/client';
import * as t from '@/lib/db/schema';
import { fingerprintOf, shortIds } from './fingerprint';
import { FINGERPRINT_VERSION } from './match';
import { UNREAD_ISSUE_TYPE, type RawKind, type RawSite } from './raw';
import { resolveProject, type ConfigSources, type NotReadPart, type ProjectUses, type ResolvedConfig, type SchemeEntry, type Schemes, type SiteRows } from './resolve';

export interface LoadedConfiguration {
  fingerprint: string;
  shortId: string;
  resolved: ResolvedConfig;
  projects: Array<{ projectId: string; sources: ConfigSources }>;
}
export interface LoadedEstate {
  configurations: LoadedConfiguration[];
  /** Projects with a part that could not be read: no configuration, no fingerprint. */
  notRead: Array<{ projectId: string; parts: NotReadPart[] }>;
  /** Projects of team-managed style: no configuration either. */
  teamManaged: string[];
}

const USED = ['issue-type-scheme', 'workflow-scheme', 'field-scheme', 'issue-type-screen-scheme'] as const;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function loadConfigurations(db: Pick<Database, 'select'>, runId: string): Promise<LoadedEstate> {
  const [run] = await db.select().from(t.estateScanRun).where(eq(t.estateScanRun.id, runId));
  if (!run) throw new Error(`There is no scan ${runId}.`);
  // A fingerprint made by other rules than these must never be compared with one made now.
  if (run.fingerprintVersion !== FINGERPRINT_VERSION) throw new Error(`Scan ${runId} was made with matching rules version ${run.fingerprintVersion}, and these are version ${FINGERPRINT_VERSION}. Scan again.`);

  const p = t.estateProject;
  const projects = await db.select().from(p).where(and(eq(p.runId, runId), isNull(p.goneAt))).orderBy(p.projectId);
  const uses = await db.select().from(t.estateProjectScheme).where(eq(t.estateProjectScheme.runId, runId));
  const rows = await db.select().from(t.estateScheme).where(eq(t.estateScheme.runId, runId));
  const units = await db.select().from(t.estateScanUnit).where(and(eq(t.estateScanUnit.runId, runId), eq(t.estateScanUnit.state, 'not-read')));

  const why = new Map(units.map((u) => [`${u.kind}:${u.externalId}`, u.reason]));
  const schemes = Object.fromEntries(
    ['issue-type-scheme', 'workflow-scheme', 'workflow', 'field-scheme', 'field', 'issue-type-screen-scheme', 'screen-scheme', 'screen'].map((kind) => [kind, new Map<string, SchemeEntry<unknown>>()]),
  ) as unknown as Schemes;
  const siteRaw = new Map<string, unknown>();
  for (const row of rows) {
    if (row.kind === 'site') siteRaw.set(row.externalId, row.raw);
    else (schemes[row.kind as RawKind] as Map<string, SchemeEntry<unknown>>).set(row.externalId, { name: row.name, raw: row.raw, why: why.get(`${row.kind}:${row.externalId}`) ?? null });
  }
  const site: SiteRows = {
    'issue-types': (siteRaw.get('issue-types') ?? null) as RawSite['issue-types'] | null,
    'link-types': (siteRaw.get('link-types') ?? null) as RawSite['link-types'] | null,
    fields: (siteRaw.get('fields') ?? null) as RawSite['fields'] | null,
    unreadIssueTypes: new Map(units.filter((u) => u.kind === UNREAD_ISSUE_TYPE).map((u) => [u.externalId, u.reason!])),
  };
  const usesOf = new Map<string, ProjectUses>();
  for (const u of uses) {
    if (!(USED as readonly string[]).includes(u.kind)) continue;
    usesOf.set(u.projectId, { ...usesOf.get(u.projectId), [u.kind]: u.externalId });
  }

  const found = new Map<string, { resolved: ResolvedConfig; fingerprint: string; projects: LoadedConfiguration['projects'] }>();
  const out: LoadedEstate = { configurations: [], notRead: [], teamManaged: [] };
  for (const project of projects) {
    if (project.style === 'team') {
      out.teamManaged.push(project.projectId);
      continue;
    }
    const result = resolveProject(site, schemes, { id: project.projectId, style: project.style, uses: usesOf.get(project.projectId) ?? {} });
    if ('notRead' in result) {
      out.notRead.push({ projectId: project.projectId, parts: result.notRead });
      continue;
    }
    const fingerprint = fingerprintOf(result.resolved, run.templateVersion);
    const group = found.get(fingerprint) ?? { resolved: result.resolved, fingerprint, projects: [] };
    group.projects.push({ projectId: project.projectId, sources: result.sources });
    found.set(fingerprint, group);
  }
  const short = shortIds([...found.keys()]);
  out.configurations = [...found.values()].sort((a, b) => byText(a.fingerprint, b.fingerprint)).map((g) => ({ ...g, shortId: short.get(g.fingerprint)! }));
  return out;
}
