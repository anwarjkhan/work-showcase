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

/** Whether `inner` is `outer` or below it. Both are real paths of `platform`, whose rules are used on any computer. */
export function isInside(inner: string, outer: string, platform: NodeJS.Platform = process.platform): boolean {
  const windows = platform === 'win32';
  const rules = windows ? path.win32 : path.posix;
  const fold = (p: string) => {
    const resolved = rules.resolve(p);
    return windows ? resolved.toLowerCase() : resolved;
  };
  const a = fold(inner);
  const b = fold(outer);
  // A root such as `/` or `C:\\` already ends with the separator.
  return a === b || a.startsWith(b.endsWith(rules.sep) ? b : b + rules.sep);
}

/** What a refusal says, for each output the acceptance commands write. */
export interface OutputWords {
  exists: string;
  noFolder: string;
  inside: string;
}

const JSON_WORDS: OutputWords = {
  exists: 'The --json file already exists. Choose a new file name.',
  noFolder: 'The folder of the --json file does not exist.',
  inside: 'The --json file would be inside the repository. It holds real data: write it to a folder outside the repository.',
};

/**
 * Why the JSON may not be written to `file`, or null when it may. `root` is the repository's root (the git root, or the
 * app folder when there is no git).
 */
export function jsonRefusal(file: string, root: string, platform: NodeJS.Platform = process.platform): string | null {
  if (!file) return '--json needs a file name.';
  return outputRefusal(file, root, JSON_WORDS, platform);
}

/**
 * Why an output file of the acceptance commands may not be written to `file`, or null when it may: the file exists
 * (even as a broken link), its folder does not exist, or its folder is inside the repository. The JSON (15.1) and the
 * sheet (15.2) share this one rule; only the words differ.
 */
export function outputRefusal(file: string, root: string, words: OutputWords, platform: NodeJS.Platform = process.platform): string | null {
  const target = path.resolve(file);
  let exists = existsSync(target);
  try {
    lstatSync(target);
    exists = true;
  } catch {
    // Not there, not even as a broken link.
  }
  if (exists) return words.exists;
  let folder: string;
  let realRoot: string;
  try {
    folder = realpathSync.native(path.dirname(target));
  } catch {
    return words.noFolder;
  }
  try {
    realRoot = realpathSync.native(root);
  } catch {
    realRoot = path.resolve(root);
  }
  if (isInside(folder, realRoot, platform)) return words.inside;
  return null;
}
