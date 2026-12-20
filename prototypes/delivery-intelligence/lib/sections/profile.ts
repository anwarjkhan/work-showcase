/**
 * The switches this build uses, and who is looking.
 *
 * `next.config.ts` checks the profile name and puts `NEXT_PUBLIC_SECTIONS_PROFILE`
 * and `NEXT_PUBLIC_SECTIONS_PREVIEW` into the bundle. Here the table behind that
 * name is checked against the portfolios of the build (an unknown entry, an
 * `always` entry or an unknown portfolio stops the build with a message that
 * names it). 32.3 reads these through its provider.
 *
 * In the static build there is no sign-in, so previews are off unless the build
 * sets `NEXT_PUBLIC_SECTIONS_PREVIEW=1`. It is never read from the address bar,
 * storage or the demo's "acting as" person.
 */
import { SECTION_SWITCHES, SECTIONS_PROFILES, type SectionsProfile, type SwitchTable } from '@/lib/config/section-switches';
import { getBundle } from '@/lib/data/bundle';
import type { Viewer } from './evaluate';
import { assertProfileSwitches } from './check';

/** The profile named by the build. Unset (unit tests, scripts) means `sample`; an unknown name is an error. */
export function profileFromEnv(value: string | undefined = process.env.NEXT_PUBLIC_SECTIONS_PROFILE): SectionsProfile {
  if (value === undefined || value === '') return 'sample';
  const found = SECTIONS_PROFILES.find((p) => p === value);
  if (!found) throw new Error(`NEXT_PUBLIC_SECTIONS_PROFILE must be one of ${SECTIONS_PROFILES.map((p) => `"${p}"`).join(', ')} (got "${value}").`);
  return found;
}

/** Previews are for platform admins and named testers; the static build has neither. */
export function viewerFromEnv(value: string | undefined = process.env.NEXT_PUBLIC_SECTIONS_PREVIEW): Viewer {
  return { previews: value === '1' };
}

let active: { profile: SectionsProfile; switches: SwitchTable } | null = null;

/** The checked switch table of the build's profile. Throws, naming the problem, when the table is not sound. */
export function activeSwitches(): SwitchTable {
  const profile = profileFromEnv();
  if (active?.profile === profile) return active.switches;
  assertProfileSwitches(profile, getBundle());
  const switches = SECTION_SWITCHES[profile];
  active = { profile, switches };
  return switches;
}

/** Forgets the checked table. For tests. */
export function resetActiveSwitches(): void {
  active = null;
}
