/**
 * Blueprint pack: the Blueprint screen as slides. Every slide passes the spec
 * contract, every canvas shape sits inside its canvas and its region, every
 * text box is tall enough for its wrapped text, and nothing on the screen is
 * left out (every capability, mapping row, field, workflow and tier appears).
 */
import { describe, expect, it } from 'vitest';
import { AUTOMATION_RULES, CAPABILITIES, GOVERNANCE_TYPES, MAPPING_ROWS, NEW_FIELDS, TEMPLATE_PROFILES, WORKFLOWS } from '@/lib/config/blueprint';
import { terms } from '@/lib/config/terminology';
import { placeBlocks } from '../render/layout';
import type { Block, SlideSpec } from '../types';
import { paragraphsH } from './canvas';
import { buildPack, buildPackDeck } from './packs';
import { specProblems, syntheticContext } from './test-helpers';

const ctx = syntheticContext();
const slides = buildPack('blueprint', { kind: 'blueprint' }, {}, ctx);
type CanvasBlock = Extract<Block, { type: 'canvas' }>;
const canvasOf = (s: SlideSpec): CanvasBlock | undefined => s.blocks.map((b) => b.block).find((b): b is CanvasBlock => b.type === 'canvas');
const textOf = (s: SlideSpec): string =>
  (canvasOf(s)?.items ?? [])
    .flatMap((it) => (it.kind === 'box' ? (it.text ?? []) : []))
    .map((p) => p.runs.map((r) => r.text).join(''))
    .join('\n');
const allText = slides.map(textOf).join('\n');

describe('blueprint pack', () => {
  it('builds cover, contents and one slide per screen section, every one valid', () => {
    expect(slides[0]?.kind).toBe('cover');
    expect(slides[1]?.kind).toBe('contents');
    expect(slides.filter((s) => s.kind.startsWith('blueprint-')).length).toBeGreaterThanOrEqual(9);
    const problems = slides.flatMap((s) => specProblems(s, ctx.data));
    expect(problems).toEqual([]);
    for (const s of slides) if (s.kind !== 'contents') expect(s.provenance, s.id).toContain('planned');
  });

  it('names the deck and file after the blueprint', () => {
    const deck = buildPackDeck('blueprint', { kind: 'blueprint' }, {}, ctx);
    expect(deck.title).toContain('template blueprint');
    expect(deck.fileName).toMatch(/^Blueprint-blueprint-pack-\d{4}-\d{2}-\d{2}\.pptx$/);
  });

  it('keeps every canvas shape inside its canvas, and the canvas at its region size', () => {
    for (const s of slides) {
      const c = canvasOf(s);
      if (!c) continue;
      const box = placeBlocks(s).boxes.find((b) => b.block.type === 'canvas')!;
      expect(c.width, `${s.id} width`).toBeLessThanOrEqual(box.rect.w + 0.001);
      expect(c.height, `${s.id} height`).toBeLessThanOrEqual(box.rect.h + 0.001);
      for (const it of c.items) {
        const where = `${s.id}: ${it.kind} at ${it.x.toFixed(2)},${it.y.toFixed(2)}`;
        expect(it.x, where).toBeGreaterThanOrEqual(-0.001);
        expect(it.y, where).toBeGreaterThanOrEqual(-0.001);
        expect(it.x + it.w, where).toBeLessThanOrEqual(c.width + 0.01);
        expect(it.y + it.h, where).toBeLessThanOrEqual(c.height + 0.01);
      }
    }
  });

  it('gives every text box room for its wrapped text', () => {
    for (const s of slides) {
      for (const it of canvasOf(s)?.items ?? []) {
        if (it.kind !== 'box' || !it.text?.length) continue;
        const pad = it.pad ?? 0;
        const need = paragraphsH(it.text, it.w - 2 * pad) + 2 * pad;
        expect(need, `${s.id}: "${it.text.map((p) => p.runs.map((r) => r.text).join('')).join(' / ').slice(0, 60)}"`).toBeLessThanOrEqual(it.h + 0.03);
      }
    }
  });

  it('keeps the mapping rows’ chips and notes inside their boxes', () => {
    const mapping = canvasOf(slides.find((s) => s.kind === 'blueprint-mapping')!)!;
    const boxes = mapping.items.filter((it) => it.kind === 'box' && it.fill && !it.text && it.radius === 0.08);
    const inner = mapping.items.filter((it) => it.kind === 'box' && it.text && it.y > 0.5 && it.y < mapping.height - 0.5 && !it.fill);
    for (const t of inner) {
      const host = boxes.find((b) => t.x >= b.x && t.x < b.x + b.w && t.y >= b.y && t.y < b.y + b.h);
      if (!host) continue;
      expect(t.y + t.h, `"${t.kind === 'box' ? t.text?.[0]?.runs[0]?.text : ''}" in its row`).toBeLessThanOrEqual(host.y + host.h + 0.005);
    }
  });

  it('leaves nothing on the screen out', () => {
    for (const p of TEMPLATE_PROFILES) expect(allText).toContain(terms.templates[p.id]);
    for (const r of CAPABILITIES) expect(allText).toContain(r.label);
    for (const r of MAPPING_ROWS) expect(allText).toContain(r.portfolioLabel);
    for (const f of NEW_FIELDS) expect(allText).toContain(f.name);
    for (const g of GOVERNANCE_TYPES) expect(allText).toContain(g.name);
    for (const r of AUTOMATION_RULES) expect(allText).toContain(r.when);
    for (const w of WORKFLOWS) for (const step of w.route) expect(allText).toContain(step);
    for (const t of ['T1', 'T2', 'T3', 'T4'] as const) expect(allText).toContain(terms.riskTiers[t]);
  });

  it('keeps the screen’s look: the target card and the joins in the accent colours', () => {
    const templates = canvasOf(slides.find((s) => s.kind === 'blueprint-templates')!)!;
    const outlined = templates.items.filter((it) => it.kind === 'box' && it.line === 'accentLine' && it.radius === 0.12);
    expect(outlined).toHaveLength(1);
    const mapping = canvasOf(slides.find((s) => s.kind === 'blueprint-mapping')!)!;
    const joins = mapping.items.filter((it) => it.kind === 'box' && it.fill === 'accentSoft');
    expect(joins.length).toBe(MAPPING_ROWS.filter((r) => r.join).length + MAPPING_ROWS.flatMap((r) => r.trackerLabel).filter((t) => t === terms.workItemTypes['tech-deliverable']).length);
    expect(mapping.items.some((it) => it.kind === 'line' && it.dashed && it.colour === 'accentLine')).toBe(true);
  });
});
