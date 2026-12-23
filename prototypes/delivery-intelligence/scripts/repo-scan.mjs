// Scans the repository and its whole history for secrets and personal data (task 01.1).
//
//   npm run scan:repo -- [--json <file>] [--terms <file>]
//
// It reads every version of every file in every branch, tag and remote-tracking ref (`--all`), every commit
// message, and every author. Matches are masked: a report must never repeat a secret.
// `--terms` names a local file, one word or phrase a line (real people, clients,
// internal systems), which must not be committed. Accepted matches are listed, with
// a reason, in scripts/repo-scan.allow.json. Exit code 1 means something is not accepted.
//
// Untracked and ignored files, dangling objects and reflogs are not read: move the code by
// clone or push, not by copying the folder.
// It cannot read pictures: those are listed for a person to look at.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { inflateRawSync } from 'node:zlib';

const sha = (v) => createHash('sha256').update(v).digest('hex').slice(0, 12);

/** Reserved for examples (RFC 2606), or a public no-reply address. */
const EXAMPLE_HOST = /(^|\.)(example\.(com|org|net)|example|test|invalid|localhost)$/i;

/** `group` picks the sensitive part of the match; `skip` drops a match that is plainly harmless. */
export const RULES = [
  { id: 'private-key', kind: 'secret', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { id: 'aws-key', kind: 'secret', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'github-token', kind: 'secret', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g },
  { id: 'atlassian-token', kind: 'secret', re: /\bAT(?:ATT|CTT|BB)[A-Za-z0-9_=-]{20,}/g },
  { id: 'slack-token', kind: 'secret', re: /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g },
  { id: 'google-key', kind: 'secret', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'model-key', kind: 'secret', re: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { id: 'npm-token', kind: 'secret', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: 'jwt', kind: 'secret', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { id: 'auth-header', kind: 'secret', re: /\b(?:Basic|Bearer)\s+([A-Za-z0-9+/_.=-]{24,})/g, group: 1 },
  { id: 'url-password', kind: 'secret', re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]+:([^\s/@'"`]+)@/gi, group: 1, skip: (v) => v.startsWith('${') },
  {
    id: 'assigned-secret',
    kind: 'secret',
    re: /\b[A-Za-z0-9_]*(?:password|passwd|secret|token|api_?key|credential)[A-Za-z0-9_]*["']?\s*[:=]\s*["'`]([^"'`\s]{8,})["'`]/gi,
    group: 1,
    skip: (v) => v.includes('${') || v.startsWith('process.env'),
  },
  {
    id: 'env-secret',
    kind: 'secret',
    re: /^[ \t]*(?:export[ \t]+)?[A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_KEY)[A-Z0-9_]*[ \t]*[=:][ \t]*([^\s"'`#$<{][^\s"'`]{5,})[ \t\r]*$/gm,
    group: 1,
  },
  {
    id: 'email',
    kind: 'personal',
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
    skip: (v) => EXAMPLE_HOST.test(v.split('@')[1]) || /^(git@github\.com|noreply@anthropic\.com)$/i.test(v) || /@(?:\d+x?|.*)\.(?:png|svg|webp|jpg)$/i.test(v),
  },
  { id: 'jira-site', kind: 'internal', re: /\b([a-z0-9-]+)\.atlassian\.net\b/gi, skip: (v) => /^(your-?(site|domain|org|company)|example|sandbox|site)\.atlassian\.net$/i.test(v) },
  { id: 'jira-account', kind: 'personal', re: /\b\d{6}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { id: 'home-folder', kind: 'personal', re: /(?:[A-Za-z]:[\\/]+Users[\\/]+|\/(?:home|Users)\/)([A-Za-z0-9._-]+)/g, group: 1, skip: (v) => /^(runner|node|user|you|name|me|public|default)$/i.test(v) || /^[._-]+$/.test(v) },
  { id: 'private-address', kind: 'internal', re: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g },
  { id: 'phone', kind: 'personal', re: /(?<![\w.+-])\+\d{1,3}[ -]?\(?\d{2,4}\)?[ -]\d{3,4}[ -]?\d{3,4}(?![\w.-])/g },
];

export function termRules(text) {
  return text
    .split(/\r?\n/)
    .map((t) => t.trim())
    .filter((t) => t && !t.startsWith('#'))
    .map((t) => ({ id: 'listed-term', kind: 'personal', re: new RegExp(`(?<![\\p{L}\\p{N}])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu') }));
}

/** Never shows the value itself (secrets are fingerprinted as written, so a different case is a different value; names and addresses ignore case): its length, and a fingerprint to match it against the allow list. */
export function scanText(text, rules = RULES) {
  const out = [];
  for (const rule of rules) {
    for (const m of text.matchAll(rule.re)) {
      const value = m[rule.group ?? 0];
      if (!value || rule.skip?.(value)) continue;
      let line = 1;
      for (let i = text.indexOf('\n'); i !== -1 && i < m.index; i = text.indexOf('\n', i + 1)) line++;
      out.push({ rule: rule.id, kind: rule.kind, line, length: value.length, print: sha(rule.kind === 'secret' ? value : value.toLowerCase()) });
    }
  }
  return out;
}

const OFFICE = /\.(xlsx|xlsm|xltx|xltm|docx|docm|dotx|dotm|pptx|pptm|potx|potm|zip)$/i;
const TEXT_PART = /\.(xml|rels|txt|csv|vml|json|html?|md)$/i;

/**
 * The text of a zip container (xlsx, docx, pptx and the like), read from its central directory.
 * Each xml part is given twice: as written, and with its tags removed, so text that Word split
 * across runs is joined. Office files embedded inside are opened too. Every part that cannot be
 * read as text is named in `skipped`. A damaged file throws.
 */
export function zipText(buf, depth = 0) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  const texts = [];
  const skipped = [];
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('damaged zip directory');
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const local = buf.readUInt32LE(at + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    if (name.endsWith('/')) continue;
    const isOffice = OFFICE.test(name);
    if (!isOffice && !TEXT_PART.test(name)) {
      skipped.push(name);
      continue;
    }
    const body = buf.subarray(start, start + size);
    const data = method === 0 ? body : method === 8 ? inflateRawSync(body) : null;
    if (!data) {
      skipped.push(name);
      continue;
    }
    if (isOffice) {
      if (depth >= 3) {
        skipped.push(name);
        continue;
      }
      try {
        const inner = zipText(data, depth + 1);
        texts.push(inner.text);
        skipped.push(...inner.skipped.map((s) => `${name}!${s}`));
      } catch {
        skipped.push(`${name} (damaged)`);
      }
      continue;
    }
    const text = data.toString('utf8');
    texts.push(text);
    if (/\.(xml|vml|html?|rels)$/i.test(name)) texts.push(text.replace(/<[^>]*>/g, ''));
  }
  return { text: texts.join('\n'), skipped };
}

// A path pattern: a double star crosses folders (followed by a slash it may match none), a single star does not. Case counts. A list means any of them; no list means nothing.
export function globMatch(patterns, where) {
  return (Array.isArray(patterns) ? patterns : []).some((p) => {
    const re = p
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\/|\*\*|\*/g, (t) => (t === '**/' ? '(?:.*/)?' : t === '**' ? '.*' : '[^/]*'));
    return new RegExp(`^${re}$`).test(where);
  });
}

const git = (cwd, args) => execFileSync('git', args, { cwd, maxBuffer: 1 << 30, encoding: 'utf8' });

/** Every distinct file version reachable from any ref, with every path it was ever saved under. */
function* blobs(root) {
  const paths = new Map();
  const note = (id, file) => {
    if (!paths.has(id)) paths.set(id, new Set());
    paths.get(id).add(file);
  };
  for (const line of git(root, ['rev-list', '--all', '--objects']).split('\n')) {
    const space = line.indexOf(' ');
    if (space > 0) note(line.slice(0, space), line.slice(space + 1));
  }
  // rev-list names a file version once, so the same content saved as two files needs the log as well.
  for (const line of git(root, ['log', '--all', '-m', '--root', '--no-renames', '--raw', '--no-abbrev', '--format=']).split('\n')) {
    const m = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AMCT]\t(.+)$/.exec(line.replace(/\r$/, ''));
    if (m) note(m[1], m[2]);
  }
  const run = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: [...paths.keys()].join('\n') + '\n', maxBuffer: 2 ** 31 - 1 });
  if (run.status !== 0 || run.error) throw new Error('git cat-file failed');
  let at = 0;
  while (at < run.stdout.length) {
    const eol = run.stdout.indexOf(10, at);
    const [id, type, size] = run.stdout.toString('utf8', at, eol).split(' ');
    if (type === 'missing') throw new Error(`object ${id} is missing: the history is incomplete (a shallow clone?)`);
    const start = eol + 1;
    if (type === 'blob') yield { id, files: [...paths.get(id)].sort(), body: run.stdout.subarray(start, start + Number(size)) };
    at = start + Number(size) + 1;
  }
}

export function scanRepository(root, { rules = RULES, allow = [] } = {}) {
  if (git(root, ['rev-parse', '--is-shallow-repository']).trim() === 'true') throw new Error('This is a shallow clone. Fetch the whole history first.');
  const found = new Map();
  const unread = new Set();
  const counts = { files: 0, commits: 0 };
  const current = new Set(git(root, ['ls-tree', '-r', '--format=%(objectname)', 'HEAD']).split('\n'));
  const add = (hit, where, now) => {
    const key = `${hit.rule}|${hit.print}|${where}`;
    const prev = found.get(key);
    if (prev) {
      prev.versions++;
      if (now) Object.assign(prev, { line: hit.line, current: true });
    } else found.set(key, { ...hit, where, current: now, versions: 1 });
  };
  for (const { id, files, body } of blobs(root)) {
    counts.files++;
    const office = files.some((f) => OFFICE.test(f));
    let text;
    if (office) {
      try {
        const zipped = zipText(body);
        text = zipped.text;
        for (const file of files) for (const part of zipped.skipped) unread.add(`${file}!${part}`);
      } catch {
        for (const file of files) unread.add(`${file} (damaged or not a zip file)`);
        text = '';
      }
    } else if (body.subarray(0, 8000).includes(0) || files.some((f) => /\.(png|jpe?g|gif|webp|pdf|ico|woff2?)$/i.test(f))) {
      for (const file of files) unread.add(file);
      continue;
    } else text = body.toString('utf8');
    const hits = scanText(text, rules);
    // The path itself can hold a name.
    for (const file of files) for (const hit of [...hits, ...scanText(file, rules)]) add(hit, file, current.has(id));
  }
  const log = git(root, ['log', '--all', '--format=%H%x00%B%x01']).split('\x01');
  for (const entry of log) {
    const [commit, message] = entry.trim().split('\0');
    if (!message) continue;
    counts.commits++;
    for (const hit of scanText(message, rules)) add(hit, `commit message ${commit.slice(0, 8)}`, false);
  }
  for (const who of new Set(git(root, ['log', '--all', '--format=%an <%ae>%n%cn <%ce>']).trim().split('\n'))) {
    for (const hit of scanText(who, rules)) add(hit, 'commit authors', true);
  }
  const usedEntries = new Set();
  const accept = (f) => {
    const entry = allow.find((a) => a.rule === f.rule && a.print === f.print && globMatch(a.paths, f.where));
    if (entry) usedEntries.add(entry);
    return entry?.reason ?? null;
  };
  const findings = [...found.values()]
    .map((f) => ({ ...f, accepted: accept(f) }))
    .sort((a, b) => a.rule.localeCompare(b.rule) || a.where.localeCompare(b.where) || a.print.localeCompare(b.print));
  return { counts, findings, unread: [...unread].sort(), unusedAllow: allow.filter((a) => !usedEntries.has(a)) };
}

function main() {
  const { values } = parseArgs({ options: { json: { type: 'string' }, terms: { type: 'string' } } });
  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = git(here, ['rev-parse', '--show-toplevel']).trim();
  const allowFile = path.join(here, 'repo-scan.allow.json');
  const allow = existsSync(allowFile) ? JSON.parse(readFileSync(allowFile, 'utf8')) : [];
  const rules = values.terms ? [...RULES, ...termRules(readFileSync(values.terms, 'utf8'))] : RULES;
  const result = scanRepository(root, { rules, allow });
  const open = result.findings.filter((f) => !f.accepted);
  console.log(`Scanned ${result.counts.files} file versions and ${result.counts.commits} commits.`);
  console.log(`${result.findings.length} matches: ${result.findings.length - open.length} accepted, ${open.length} to review.`);
  for (const f of open) console.log(`${f.kind.padEnd(8)} ${f.rule.padEnd(16)} ${f.print} (${f.length} characters) ${f.where}:${f.line} ${f.current ? 'in the code now' : 'not on this branch'}`);
  if (result.unread.length) console.log(`${result.unread.length} files cannot be read as text. Look at them by eye:\n  ${result.unread.join('\n  ')}`);
  for (const a of result.unusedAllow) console.log(`Accepted entry no longer matches anything: ${a.rule} ${a.print} ${a.paths?.join(', ') ?? '(no paths)'}`);
  if (!values.terms) console.log('No --terms list given: real names of people, clients and systems were not searched for.');
  if (values.json) writeFileSync(values.json, JSON.stringify(result, null, 2) + '\n');
  if (open.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
