/**
 * Where `--json` may be written (packet 15, section 4, S20): never inside the repository, and never over a file that
 * exists. "Inside" is decided on real paths: the real path of the file's folder (`fs.realpathSync.native`, which follows
 * links) against the real path of the git root, or of the app folder when there is no git. On Windows the letter case
 * is ignored. A path that equals the root, or starts with the root and a separator, is inside.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

/** The git root of `folder`, by `git rev-parse --show-toplevel`, run once without a shell. Null when there is no git. */
export function gitRoot(folder: string): string | null {
  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: false });
    const root = out.trim();
    return root ? root : null;
  } catch {
    return null;
  }
}

/** Whether `inner` is `outer` or below it. Both are real paths. */
export function isInside(inner: string, outer: string, platform: NodeJS.Platform = process.platform): boolean {
  const fold = (p: string) => {
    const resolved = path.resolve(p);
    return platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  const a = fold(inner);
  const b = fold(outer).replace(/[\\/]+$/, '');
  return a === b || a.startsWith(b + path.sep) || (platform === 'win32' && a.startsWith(b + '/'));
}

/**
 * Why the JSON may not be written to `file`, or null when it may. `root` is the repository's root (the git root, or the
 * app folder when there is no git).
 */
export function jsonRefusal(file: string, root: string, platform: NodeJS.Platform = process.platform): string | null {
  if (!file) return '--json needs a file name.';
  const target = path.resolve(file);
  let exists = existsSync(target);
  try {
    lstatSync(target);
    exists = true;
  } catch {
    // Not there, not even as a broken link.
  }
  if (exists) return 'The --json file already exists. Choose a new file name.';
  let folder: string;
  let realRoot: string;
  try {
    folder = realpathSync.native(path.dirname(target));
  } catch {
    return 'The folder of the --json file does not exist.';
  }
  try {
    realRoot = realpathSync.native(root);
  } catch {
    realRoot = path.resolve(root);
  }
  if (isInside(folder, realRoot, platform)) return 'The --json file would be inside the repository. It holds real data: write it to a folder outside the repository.';
  return null;
}
