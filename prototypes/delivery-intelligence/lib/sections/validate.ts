/**
 * Checks a table of switches before it is used (work packet 32, section 3).
 * An error names the entry; the build stops. An unknown id is never ignored,
 * because a misspelt portfolio would otherwise show or hide the wrong thing in silence.
 */
import type { PortfolioBundle } from '@/lib/data/bundle';
import type { SwitchTable } from '@/lib/config/section-switches';
import { isSectionId, sectionById } from '@/lib/config/sections';

/** Valid portfolios: those in the bundle plus those of every function that can be loaded on demand. */
export function validPortfolioIds(bundle: Pick<PortfolioBundle, 'data' | 'loadable' | 'loadFunction'>): Set<string> {
  const ids = new Set(bundle.data.portfolios.map((p) => p.id));
  for (const f of bundle.loadable) for (const p of bundle.loadFunction?.(f).portfolios ?? []) ids.add(p.id);
  return ids;
}

/** Every problem in the table, each naming its entry. Empty when the table is sound. */
export function switchProblems(switches: SwitchTable, validPortfolios: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const [id, sw] of Object.entries(switches)) {
    if (!isSectionId(id)) {
      problems.push(`"${id}" is not a known section`);
      continue;
    }
    const def = sectionById(id);
    if (def.always) problems.push(`"${id}" is always on and cannot have a switch`);
    else if (def.fixed) problems.push(`"${id}" is fixed to its parent "${def.parent}" and cannot have a switch`);
    if (!sw) continue;
    const listed = sw.state === 'chosen' ? sw.portfolios : sw.state === 'on' ? sw.except : [];
    for (const p of listed) if (!validPortfolios.has(p)) problems.push(`"${id}" names the unknown portfolio "${p}"`);
  }
  return problems;
}

/** Throws one error that lists every problem. */
export function assertSwitches(profile: string, switches: SwitchTable, validPortfolios: ReadonlySet<string>): void {
  const problems = switchProblems(switches, validPortfolios);
  if (problems.length > 0) throw new Error(`Section switches for the "${profile}" profile are not valid:\n- ${problems.join('\n- ')}`);
}
