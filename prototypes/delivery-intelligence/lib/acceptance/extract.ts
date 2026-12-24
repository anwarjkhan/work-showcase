/**
 * The PTS extract folder, read with the check's own CSV reader (packet 15, rule 2). Every file the manifest lists must
 * be there with its SHA-256 and row count, and nothing else may be in the folder. Otherwise the check stops.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readCsv, type CsvTable } from './csv';
import { AcceptanceStop } from './types';

export interface Extract {
  extractId: string;
  asOf: string;
  /** By file name without `.csv`. */
  files: Record<string, CsvTable>;
}

const stop = (why: string) => new AcceptanceStop(`The extract cannot be used: ${why} Use the extract the database loaded last, unchanged.`);

export function readExtract(folder: string): Extract {
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    throw stop('its folder cannot be read.');
  }
  if (!names.includes('manifest.csv')) throw stop('it has no manifest.csv.');
  let manifest: CsvTable;
  try {
    manifest = readCsv(readFileSync(path.join(folder, 'manifest.csv'), 'utf8'));
  } catch {
    throw stop('its manifest cannot be read.');
  }
  const ids = new Set(manifest.rows.map((r) => r.extract_id?.trim()));
  const asOfs = new Set(manifest.rows.map((r) => r.as_of?.trim()));
  const [extractId] = [...ids];
  const [asOf] = [...asOfs];
  if (!manifest.rows.length || ids.size !== 1 || asOfs.size !== 1 || !extractId || !asOf) throw stop('its manifest does not name one extract.');
  const listed = new Set(manifest.rows.map((r) => r.file?.trim() ?? ''));
  if (names.some((n) => n !== 'manifest.csv' && !listed.has(n))) throw stop('it holds a file the manifest does not list.');
  const files: Record<string, CsvTable> = {};
  for (const entry of manifest.rows) {
    const name = entry.file?.trim() ?? '';
    if (!/^[a-z_]+\.csv$/.test(name) || !names.includes(name)) throw stop('a file the manifest lists is missing.');
    const bytes = readFileSync(path.join(folder, name));
    if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256?.trim()) throw stop('a file does not match the checksum in its manifest.');
    let table: CsvTable;
    try {
      table = readCsv(bytes.toString('utf8'));
    } catch {
      throw stop('a file cannot be read as CSV.');
    }
    if (String(table.rows.length) !== entry.row_count?.trim()) throw stop('a file does not have the number of rows its manifest says.');
    files[name.slice(0, -4)] = table;
  }
  return { extractId, asOf, files };
}
