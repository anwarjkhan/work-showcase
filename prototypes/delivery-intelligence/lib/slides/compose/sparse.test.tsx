// @vitest-environment jsdom
import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { runAgent } from '@/lib/agents';
import { computeAll } from '@/lib/engine';
import { CLOCK } from '@/lib/engine/test-fixtures';
import { sparseBook } from '@/lib/engine/sparse-fixture';
import { CATALOGUE_LIST } from '../catalogue';
import type { SlideScope } from '../types';
import { DeckPreviewGrid } from '../render/html';
import { renderPptx } from '../render/pptx';
import { buildDeck, buildSlides } from './packs';

const invalid =
  /\b(?:undefined|NaN|Infinity|null)\b|Invalid Date|0 of 0|agree for every|reported status matches evidence|Not recorded (?:requires|to Not recorded)|is reported Not recorded/i;

it('shows gaps consistently across slide scopes, previews, charts and speaker notes', async () => {
  const data = sparseBook();
  const d = data.deliverables[0]!;
  const product = data.pdlcRuns[0]!.stages[d.pdlcStage].workProducts[0]!;
  product.jira = { key: 'DEMO-501', ownerId: 'p-owner', documentLink: 'https://docs.example.com/DEMO-501' };
  product.state = 'complete';
  const ctx = { data, result: computeAll(data, CLOCK), clock: CLOCK };
  for (const agent of ['status-reporting', 'executive-briefing'] as const) {
    const run = runAgent(agent, { kind: 'portfolio' }, { data, results: ctx.result, clock: CLOCK });
    expect(run.ok && JSON.stringify(run.output.draft)).toContain('No deliverables have both a reported status');
  }
  const scopes: SlideScope[] = [
    { kind: 'portfolio' },
    { kind: 'pm-node', pmNodeId: 'pm-1' },
    { kind: 'deliverable', deliverableId: 'td-1' },
    { kind: 'outcome', outcomeId: data.outcomes[0]!.id },
    { kind: 'blueprint' },
  ];
  const specs = scopes.flatMap((scope) =>
    buildSlides(
      scope,
      CATALOGUE_LIST.filter((entry) => entry.scopes.includes(scope.kind)).map((entry) => entry.kind),
      ctx,
    ),
  );
  for (const spec of specs) {
    const text = JSON.stringify(spec, (_, value) => (value === null ? '' : value));
    expect(text.match(invalid), spec.kind).toBeNull();
  }
  const deck = buildDeck(specs, ctx);
  const preview = renderToStaticMarkup(<DeckPreviewGrid deck={deck} />);
  expect(preview.match(invalid)).toBeNull();
  expect(preview).toContain('No comparable deliverable statuses');
  expect(preview).toContain('Risk tier not recorded');
  const zip = await JSZip.loadAsync(await renderPptx(deck, PptxGenJS));
  const docs = await Promise.all(zip.file(/^ppt\/(slides|charts|notesSlides)\/[^/]+\.xml$/).map((file) => file.async('string')));
  const xml = docs.join('\n');
  expect(xml.match(invalid)).toBeNull();
  expect(xml).toContain('DEMO-501');
  expect(xml).toContain('Document linked');
  expect(xml).not.toContain('docs.example.com');
  expect(xml).toContain('Not recorded');
  expect(xml).toContain('No comparable deliverable statuses');
  expect(xml).toContain('Risk tier not recorded');
}, 30000);
