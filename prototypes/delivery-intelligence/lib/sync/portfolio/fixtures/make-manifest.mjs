// Writes manifest.csv for a sample extract folder: one row per data file present,
// with its data-row count and the sha256 of the file bytes as they sit on disk.
//
//   node lib/sync/portfolio/fixtures/make-manifest.mjs <folder> <as_of> [--lines]
//
// `--lines` counts lines instead of parsing RFC 4180 (for the fixture with broken quoting).
// Not wired into package.json: it only exists to regenerate the sample manifests.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_FILES = ['investment_requests.csv', 'investment_request_links.csv', 'reported_status.csv', 'portfolio_nodes.csv'];

const [folderArg, asOf, flag] = process.argv.slice(2);
if (!folderArg || !asOf) {
  console.error('usage: node make-manifest.mjs <folder> <as_of> [--lines]');
  process.exit(1);
}
const folder = path.resolve(folderArg);
const extractId = path.basename(folder);

/** Counts records outside quotes, header excluded. */
function countRows(text, byLines) {
  let records = 0;
  let inQuotes = false;
  let sawContent = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' && !byLines) inQuotes = !inQuotes;
    if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (sawContent) records++;
      sawContent = false;
    } else if (!(ch === '\n' || ch === '\r')) {
      sawContent = true;
    }
  }
  if (sawContent) records++;
  return Math.max(records - 1, 0);
}

const rows = ['extract_id,as_of,file,row_count,sha256'];
for (const file of DATA_FILES) {
  const full = path.join(folder, file);
  if (!fs.existsSync(full)) continue;
  const bytes = fs.readFileSync(full);
  const sha = createHash('sha256').update(bytes).digest('hex');
  rows.push([extractId, asOf, file, countRows(bytes.toString('utf8'), flag === '--lines'), sha].join(','));
}
fs.writeFileSync(path.join(folder, 'manifest.csv'), rows.join('\n') + '\n');
console.log(`${extractId}: ${rows.length - 1} files`);
