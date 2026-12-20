/**
 * The switches and viewer of this build, checked once. Not React: the store, the slide command and the
 * provider all read it from here. Throws, naming the problem, when the profile's table is not sound.
 */
import { activeSwitches, viewerFromEnv } from './profile';
import type { SectionsConfig } from './scope';

let build: SectionsConfig | null = null;

export function buildSectionsConfig(): SectionsConfig {
  return (build ??= { switches: activeSwitches(), viewer: viewerFromEnv() });
}

/** Forgets the checked config. For tests. */
export function resetBuildSectionsConfig(): void {
  build = null;
}
