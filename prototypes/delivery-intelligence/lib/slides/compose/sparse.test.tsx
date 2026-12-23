// @vitest-environment jsdom
import JSZip from 'jszip';
import PptxGenJS from 'pptxgenjs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { runAgent } from '@/lib/agents';
import { computeAll } from '@/lib/engine';
import { baseline, CLOCK, evidence } from '@/lib/engine/test-fixtures';
import { emptyValuesBook, sparseBook } from '@/lib/engine/sparse-fixture';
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

it('shows the values the Jira sync left empty in words on every slide and in the notes', async () => {
  const data = emptyValuesBook();
  data.dependencies[0]!.status = 'blocked';
  const ctx = { data, result: computeAll(data, CLOCK), clock: CLOCK };
  const scopes: SlideScope[] = [{ kind: 'portfolio' }, { kind: 'pm-node', pmNodeId: 'pm-1' }, { kind: 'deliverable', deliverableId: 'td-1' }, ...data.outcomes.map((o) => ({ kind: 'outcome' as const, outcomeId: o.id }))];
  const specs = scopes.flatMap((scope) => buildSlides(scope, CATALOGUE_LIST.filter((entry) => entry.scopes.includes(scope.kind)).map((entry) => entry.kind), ctx));
  const of = (kind: string) => specs.filter((s) => s.kind === kind).map((s) => JSON.stringify(s)).join('\n');
  for (const spec of specs) expect(JSON.stringify(spec, (_, value) => (value === null ? '' : value)).match(invalid), spec.kind).toBeNull();
  expect(JSON.stringify(specs)).not.toContain('1970');
  expect(of('td-outcomes')).toContain('Weight not recorded');
  expect(of('td-outcomes')).toContain('Status not recorded');
  expect(of('td-outcomes')).toContain('accepted outcomes are not computable');
  expect(of('td-readiness')).toContain('Date not recorded');
  expect(of('td-plan')).toContain('Milestones not plotted, date not recorded');
  expect(of('node-plan')).toContain('Milestone ms-miss (missed, regulatory)');
  expect(of('portfolio-quarter')).toContain('Milestone ms-miss, Not recorded: Missed');
  expect(of('portfolio-quarter')).toContain('1 with no date');
  expect(of('portfolio-hubs')).toContain('Late dependencies with no hub recorded, not counted above');
  expect(of('portfolio-hubs')).toContain('0 cross-hub dependencies late');
  expect(of('outcome-summary')).toContain('has no reported status and is not accepted');
  expect(of('outcome-summary')).toContain('Not recorded');
  expect(of('outcome-summary')).toContain('Total not computable: an outcome has no weight');
  expect(of('outcome-criteria')).toContain('Date not recorded, so it does not count');
  expect(of('outcome-evidence')).toContain('with no date');
  // Every passing record in this book has no date, and no milestone at risk can be told from one with no date.
  expect(of('outcome-evidence')).toContain('"Pass"');
  expect(of('outcome-evidence')).not.toContain('"green"');
  expect(renderToStaticMarkup(<DeckPreviewGrid deck={buildDeck(specs, ctx)} />).match(invalid)).toBeNull();
}, 30000);

it.each([
  ['planned', 'unknown'],
  ['met', 'green'],
] as const)('a %s regulatory milestone with no date makes "Regulatory at risk" %s', (status, tone) => {
  const data = emptyValuesBook();
  data.milestones = data.milestones.filter((m) => m.id === 'ms-plan');
  data.milestones[0]!.status = status;
  const ctx = { data, result: computeAll(data, CLOCK), clock: CLOCK };
  const text = JSON.stringify(buildSlides({ kind: 'pm-node', pmNodeId: 'pm-1' }, ['node-plan'], ctx));
  expect(text).toContain(`"label":"Regulatory at risk","value":"0","tone":"${tone}"`);
});

it('the outcome criteria slide does not show a business acceptance as green when a later record failed', () => {
  const data = baseline();
  data.evidence.push(evidence('ev-ba-fail', 'td-1', 'business-acceptance', { outcomeId: 'oc-1', result: 'fail', observedAt: '2027-03-06T10:00:00.000Z' }));
  const ctx = { data, result: computeAll(data, CLOCK), clock: CLOCK };
  const [slide] = buildSlides({ kind: 'outcome', outcomeId: 'oc-1' }, ['outcome-criteria'], ctx);
  const text = JSON.stringify(slide);
  expect(text).toContain('A failing record stands against it');
  expect(text).not.toMatch(/"label":"Business acceptance[^}]*"tone":"green"/);
});
