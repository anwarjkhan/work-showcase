// The acceptance sheet (packet 15, task 15.2): turns the JSON of `npm run accept:check` into a self-contained HTML page
// that a pilot user prints, checks by hand and signs. It reads the JSON, checks it, computes the SHA-256 of its bytes,
// renders the page and writes it once, as acceptance-<extractId>-<checkedAt>.html in the --out folder. On any refusal
// it writes nothing.
//
//   npm run accept:sheet -- --from <json file> --out <folder>
//
// JIRA_SITE_URL (optional, unset by default): https://<host>, no path and no port. With it, "Where to look in Jira" is a
// link to <site>/browse/<key>; without it, the sheet prints the key and "open it in Jira".
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { registerTsLoader } from './ts-loader.mjs';

const appRoot = fileURLToPath(new URL('../', import.meta.url));
const usage = 'npm run accept:sheet -- --from <json file> --out <folder>';
function fail(message) {
  console.error(message);
  process.exit(1);
}
let values;
try {
  ({ values } = parseArgs({ options: { from: { type: 'string' }, out: { type: 'string' }, help: { type: 'boolean' } } }));
} catch {
  fail('Invalid argument.\n' + usage);
}
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (!values.from || !values.out) fail(usage);
if (statSafe('.env')?.isFile()) process.loadEnvFile('.env');
registerTsLoader(appRoot, fail);
const { SheetRefusal, jiraSiteUrl, parseOutput, renderSheet, sheetFileName } = await import('@/lib/acceptance/sheet');
const { gitRoot, outputRefusal } = await import('@/lib/acceptance/paths');

function statSafe(p) {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

const SHEET_WORDS = {
  exists: 'The sheet for this output is already in the --out folder. Nothing was written: move the old sheet away or choose another folder.',
  noFolder: 'The --out folder does not exist.',
  inside: 'The --out folder is inside the repository. The sheet holds real data: write it to a folder outside the repository.',
};

try {
  const site = jiraSiteUrl(process.env.JIRA_SITE_URL);
  const out = statSafe(values.out);
  if (!out) fail(SHEET_WORDS.noFolder);
  if (!out.isDirectory()) fail('The --out path is a file, not a folder.');
  let bytes;
  try {
    bytes = readFileSync(values.from);
  } catch {
    fail('The --from file cannot be read.');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    fail('The --from file is not UTF-8 text. Nothing was written.');
  }
  const output = parseOutput(text);
  const jsonSha256 = createHash('sha256').update(bytes).digest('hex');
  const file = path.join(values.out, sheetFileName(output));
  const refusal = outputRefusal(file, gitRoot(appRoot) ?? appRoot, SHEET_WORDS);
  if (refusal) fail(refusal);
  const html = renderSheet(output, { jsonSha256, jiraSiteUrl: site });
  // `wx`: never over a file that appeared since the check above.
  try {
    writeFileSync(file, html, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if (e?.code === 'EEXIST') fail(SHEET_WORDS.exists);
    throw e;
  }
  console.log('Wrote', file);
  console.log('Result:', output.result, ' JSON SHA-256:', jsonSha256.slice(0, 12));
} catch (e) {
  fail(e instanceof SheetRefusal ? e.message : 'The sheet could not be made. Nothing was written.');
}
