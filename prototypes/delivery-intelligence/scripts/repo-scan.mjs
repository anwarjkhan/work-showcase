// Scans the repository and its whole history for secrets and personal data (task 01.1).
//
//   npm run scan:repo -- [--json <file>] [--terms <file>]
//
// It reads every version of every file in every local branch and tag, every commit
// message, and every author. Matches are masked: a report must never repeat a secret.
// `--terms` names a local file, one word or phrase a line (real people, clients,
// internal systems), which must not be committed. Accepted matches are listed, with
// a reason, in scripts/repo-scan.allow.json. Exit code 1 means something is not accepted.
//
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
  { id: 'home-folder', kind: 'personal', re: /(?:[A-Z]:[\\/]+Users[\\/]+|\/(?:home|Users)\/)([A-Za-z0-9._-]+)/g, group: 1, skip: (v) => /^(runner|node|user|you|name|me|public|default)$/i.test(v) },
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

/** Never shows the value itself: its length, and a fingerprint to match it against the allow list. */
export function scanText(text, rules = RULES) {
  const out = [];
  for (const rule of rules) {
    for (const m of text.matchAll(rule.re)) {
      const value = m[rule.group ?? 0];
      if (!value || rule.skip?.(value)) continue;
      let line = 1;
      for (let i = text.indexOf('\n'); i !== -1 && i < m.index; i = text.indexOf('\n', i + 1)) line++;
      out.push({ rule: rule.id, kind: rule.kind, line, length: value.length, print: sha(value.toLowerCase()) });
    }
  }
  return out;
}

/** The text parts of a zip container (xlsx, docx, pptx), read from its central directory. */
export function zipText(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  const parts = [];
  let at = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const local = buf.readUInt32LE(at + 42);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (/\.(xml|rels|txt|csv)$/i.test(name)) {
      const body = buf.subarray(start, start + size);
      parts.push((method === 0 ? body : inflateRawSync(body)).toString('utf8'));
    }
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return parts.join('\n');
}

const git = (cwd, args) => execFileSync('git', args, { cwd, maxBuffer: 1 << 30, encoding: 'utf8' });

/** Every distinct file version reachable from any ref, with one path and the first commit that held it. */
function* blobs(root) {
  const paths = new Map();
  for (const line of git(root, ['rev-list', '--all', '--objects']).split('\n')) {
    const space = line.indexOf(' ');
    if (space > 0 && !paths.has(line.slice(0, space))) paths.set(line.slice(0, space), line.slice(space + 1));
  }
  const run = spawnSync('git', ['cat-file', '--batch'], { cwd: root, input: [...paths.keys()].join('\n') + '\n', maxBuffer: 2 ** 31 - 1 });
  if (run.status !== 0 || run.error) throw new Error('git cat-file failed');
  let at = 0;
  while (at < run.stdout.length) {
    const eol = run.stdout.indexOf(10, at);
    const [id, type, size] = run.stdout.toString('utf8', at, eol).split(' ');
    if (type === 'missing') throw new Error(`object ${id} is missing: the history is incomplete (a shallow clone?)`);
    const start = eol + 1;
    if (type === 'blob') yield { id, path: paths.get(id), body: run.stdout.subarray(start, start + Number(size)) };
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
  for (const { id, path: file, body } of blobs(root)) {
    counts.files++;
    let text;
    if (/\.(xlsx|docx|pptx|zip)$/i.test(file)) text = zipText(body);
    else if (body.subarray(0, 8000).includes(0) || /\.(png|jpe?g|gif|webp|pdf|ico|woff2?)$/i.test(file)) {
      unread.add(file);
      continue;
    } else text = body.toString('utf8');
    // The path itself can hold a name.
    for (const hit of [...scanText(text, rules), ...scanText(file, rules)]) add(hit, file, current.has(id));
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
  const accepted = new Map(allow.map((a) => [`${a.rule}|${a.print}`, a.reason]));
  const findings = [...found.values()]
    .map((f) => ({ ...f, accepted: accepted.get(`${f.rule}|${f.print}`) ?? null }))
    .sort((a, b) => a.rule.localeCompare(b.rule) || a.where.localeCompare(b.where) || a.print.localeCompare(b.print));
  const used = new Set(findings.map((f) => `${f.rule}|${f.print}`));
  return { counts, findings, unread: [...unread].sort(), unusedAllow: allow.filter((a) => !used.has(`${a.rule}|${a.print}`)) };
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
  for (const f of open) console.log(`${f.kind.padEnd(8)} ${f.rule.padEnd(16)} ${f.print} (${f.length} characters) ${f.where}:${f.line} ${f.current ? 'in the code now' : 'history only'}`);
  if (result.unread.length) console.log(`${result.unread.length} files cannot be read as text. Look at them by eye:\n  ${result.unread.join('\n  ')}`);
  for (const a of result.unusedAllow) console.log(`Accepted entry no longer matches anything: ${a.rule} ${a.print}`);
  if (!values.terms) console.log('No --terms list given: real names of people, clients and systems were not searched for.');
  if (values.json) writeFileSync(values.json, JSON.stringify(result, null, 2) + '\n');
  if (open.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
