/**
 * Writes a build-time snapshot of a `DataSource`: `bundle.ts` (what the alias
 * `@di/portfolio-bundle` resolves to in a `db` build) and `meta.json`.
 *
 * Build-time and test use only; the browser never imports this. Nothing is
 * written unless the source loads: the files go to temporary names first and are
 * renamed into place, so a failure never leaves a half snapshot.
 */
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PortfolioData } from '@/lib/types';
import { splitFunctions } from './merge';
import type { DataSource } from './source';

export interface SnapshotMeta {
  sourceId: PortfolioData['meta']['sourceId'];
  generatedAt: string;
  /** Number of records in each array of the portfolio. */
  counts: Record<string, number>;
  freshness: PortfolioData['meta']['freshness'];
  /** Functions held back from `bundle.data` and loadable on request. Empty: the snapshot holds everything. */
  onRequest: string[];
}

export function snapshotMeta(data: PortfolioData, onRequest: readonly string[] = []): SnapshotMeta {
  const counts: Record<string, number> = {};
  for (const [key, value] of Object.entries(data)) if (Array.isArray(value)) counts[key] = value.length;
  return { sourceId: data.meta.sourceId, generatedAt: data.meta.generatedAt, counts, freshness: data.meta.freshness, onRequest: [...onRequest] };
}

/** The text of `bundle.ts`. The data is a JSON string passed to `JSON.parse`, which is faster to load than an object literal. */
export function snapshotModule(data: PortfolioData, slices: Record<string, PortfolioData> = {}): string {
  const ids = Object.keys(slices);
  return [
    '// Written by `npm run snapshot` from the database. Git-ignored. May hold real data: never commit or publish it.',
    "import type { PortfolioBundle } from '@/lib/data/bundle';",
    "import type { PortfolioData } from '@/lib/types';",
    '',
    `const data = JSON.parse(${JSON.stringify(JSON.stringify(data))}) as PortfolioData;`,
    `const slices = JSON.parse(${JSON.stringify(JSON.stringify(slices))}) as Record<string, PortfolioData>;`,
    '',
    'export const bundle: PortfolioBundle = {',
    "  sourceId: 'db',",
    "  label: 'Postgres snapshot',",
    '  data,',
    `  loadable: ${JSON.stringify(ids)},`,
    '  loadFunction(functionId) {',
    '    const slice = Object.hasOwn(slices, functionId) ? slices[functionId] : undefined;',
    '    if (!slice) throw new Error(`This snapshot cannot load "${functionId}".`);',
    '    return slice;',
    '  },',
    '};',
    '',
  ].join('\n');
}

/**
 * Loads `source` and writes `bundle.ts` and `meta.json` into `dir`. Throws, writing nothing, when the source cannot load.
 * `onRequest` names functions held back from the bundle's data and offered as loadable slices.
 */
export async function writeSnapshot(source: Pick<DataSource, 'load'>, dir: string, onRequest: readonly string[] = []): Promise<SnapshotMeta> {
  const full = await source.load();
  const present = [...new Set(full.portfolios.map((p) => p.functionId))];
  for (const f of onRequest) {
    if (!present.includes(f)) throw new Error(`Cannot hold back "${f}": no portfolio in the database belongs to it. Functions present: ${present.join(', ') || 'none'}.`);
  }
  const { base, slices } = onRequest.length > 0 ? splitFunctions(full, onRequest) : { base: full, slices: {} };
  const data = base;
  for (const id of [full.meta.heroDeliverableId, full.meta.workflowDeliverableId]) {
    if (onRequest.length > 0 && !base.deliverables.some((d) => d.id === id)) throw new Error(`Cannot hold back the function that owns deliverable "${id}": the hero and workflow screens need it in the loaded book.`);
  }
  const meta = snapshotMeta(data, onRequest);
  await mkdir(dir, { recursive: true });
  const files: Array<[string, string]> = [
    ['bundle.ts', snapshotModule(data, slices)],
    ['meta.json', `${JSON.stringify(meta, null, 2)}\n`],
  ];
  const temporary = files.map(([name]) => path.join(dir, `${name}.tmp`));
  try {
    for (const [i, [, text]] of files.entries()) await writeFile(temporary[i]!, text, 'utf8');
    for (const [i, [name]] of files.entries()) await rename(temporary[i]!, path.join(dir, name));
  } catch (error) {
    await Promise.all(temporary.map((file) => rm(file, { force: true })));
    throw error;
  }
  return meta;
}
