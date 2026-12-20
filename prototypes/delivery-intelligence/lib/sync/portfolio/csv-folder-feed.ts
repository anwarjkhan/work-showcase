import { createHash } from 'node:crypto';
import { open, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { PORTFOLIO_FEED } from '@/lib/config/portfolio-feed';
import { checkManifestRow } from './checks';
import { parseCsv, PTS_COLUMNS, type PtsFile } from './csv';
import type { FeedResult, PortfolioFeed, PortfolioFile, PortfolioRows } from './feed';
import type { ManifestRecord } from './records';

const names: PortfolioFile[] = ['investment_requests', 'investment_request_links', 'reported_status', 'portfolio_nodes'];
function reject(code: 'structure' | 'manifest' | 'transport', message: string, details: string[] = []): FeedResult {
  return { ok: false, code, message, details };
}

export class CsvFolderFeed implements PortfolioFeed {
  readonly kind = 'csv-folder';
  private readonly folder: string;
  constructor(folderPath: string) {
    this.folder = resolve(folderPath);
  }

  async read(): Promise<FeedResult> {
    const extractId = basename(this.folder);
    const notes: string[] = [];
    let file: PtsFile = 'manifest.csv';
    try {
      const entries = await readdir(this.folder, { withFileTypes: true });
      const present = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
      if (entries.some((e) => !e.isFile() || !Object.hasOwn(PTS_COLUMNS, e.name)))
        return reject('manifest', 'Unexpected file or directory in extract.');
      const listed = new Map<string, ManifestRecord>();
      const files: Partial<Record<PortfolioFile, PortfolioRows>> = {};
      let asOf: string | undefined;
      for (const key of ['manifest', ...names] as const) {
        file = `${key}.csv`;
        const item = listed.get(file);
        if (key === 'portfolio_nodes' && !item && !present.has(file)) continue;
        if (!present.has(file) || (!item && key !== 'manifest'))
          return reject('manifest', file + ' is missing from the folder or manifest.');
        const handle = await open(join(this.folder, file), 'r');
        let bytes: Buffer;
        try {
          if ((await handle.stat()).size > PORTFOLIO_FEED.maxFileBytes) return reject('structure', file + ' exceeds the file size limit.');
          bytes = await handle.readFile();
        } finally {
          await handle.close();
        }
        if (bytes.length > PORTFOLIO_FEED.maxFileBytes) return reject('structure', file + ' exceeds the file size limit.');
        if (item && createHash('sha256').update(bytes).digest('hex') !== item.sha256)
          return reject('manifest', file + ' checksum mismatch.');
        const data = parseCsv(bytes, PTS_COLUMNS[file]);
        if (!data.ok) return reject('structure', file + ', line ' + data.error.line + ': ' + data.error.message);
        for (const column of data.unknownColumns) notes.push(file + ' has an unknown column ' + column + '.');
        if (key === 'manifest') {
          for (const [n, row] of data.rows.entries()) {
            const check = checkManifestRow(row);
            const where = file + ', line ' + data.lines[n];
            if (!check.ok)
              return reject(
                'manifest',
                where + ' is invalid.',
                check.errors.map((e) => e.message),
              );
            const v = check.value;
            if (v.extractId !== extractId || (asOf && v.asOf !== asOf))
              return reject('manifest', where + ' has an inconsistent extract ID or time.');
            if (!names.some((name) => name + '.csv' === v.file) || listed.has(v.file))
              return reject('manifest', where + ' lists an unexpected or duplicate file.');
            listed.set(v.file, v);
            asOf = v.asOf;
          }
        } else {
          if (data.rows.length !== item?.rowCount) return reject('manifest', file + ' row count mismatch.');
          files[key] = { rows: data.rows, rowNumbers: data.lines };
        }
      }
      const { investment_requests, investment_request_links, reported_status } = files;
      if (!asOf || !investment_requests || !investment_request_links || !reported_status)
        return reject('manifest', 'Incomplete portfolio manifest.');
      return {
        ok: true,
        extract: { extractId, asOf, files: { ...files, investment_requests, investment_request_links, reported_status }, notes },
      };
    } catch {
      return reject('transport', 'Could not read the extract folder or ' + file + '.');
    }
  }
}
