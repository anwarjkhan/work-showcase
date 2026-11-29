/**
 * Blueprint slides: the Blueprint screen (components/blueprint) as a shareable
 * pack. Each slide redraws one screen section with the same structure, look and
 * colours (cards, badges, chips, the mapping diagram, the charts) as a canvas
 * block, from the same configuration the screen reads (lib/config/blueprint,
 * risk-tiers, estate). Nothing here reads portfolio records.
 */
import {
  AUTOMATION_RULES,
  CAPABILITIES,
  CURRENT_HIERARCHY,
  GOVERNANCE_TYPES,
  MAPPING_ROWS,
  NEW_FIELDS,
  ROLLOUT_PLACEHOLDER_NOTE,
  TEMPLATE_PROFILES,
  TIER_ORDER,
  WORKFLOWS,
  type NewField,
  type Support,
} from '@/lib/config/blueprint';
import { ESTATE } from '@/lib/config/estate';
import { RISK_TIER_POLICIES } from '@/lib/config/risk-tiers';
import { terms } from '@/lib/config/terminology';
import type { Provenance, TemplateId } from '@/lib/types';
import type { CanvasColour, CanvasParagraph, SlideKind, SlideSpec } from '../../types';
import { Canvas, CHIP_H, lineCount, linesH, measure, para, paragraphsH, run, type ChipLook } from '../canvas';
import { at, makeSlide, type BuildInput, type SlideBuilder } from '../kit';
import { pageTitle } from '../paginate';

/** The `title-only` main region (render/theme.ts): every blueprint canvas is drawn at this size. */
const W = 12.333;
const H = 5.15;
const GAP = 0.25;
const PAD = 0.22;

const portfolio = () => terms.systems['portfolio-system'];
const tracker = () => terms.systems['work-tracker'];
const TEMPLATE_ORDER: TemplateId[] = ['rapid', 'advanced', 'target'];
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const word = (n: number) => WORDS[n] ?? String(n);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Parts {
  kind: SlideKind;
  title: string;
  subtitle: string;
  canvas: Canvas;
  label: string;
  say: string;
  provenance?: Provenance[];
}

function slide(input: BuildInput, p: Parts): SlideSpec {
  return makeSlide(input, {
    kind: p.kind,
    title: p.title,
    subtitle: p.subtitle,
    layout: 'title-only',
    blocks: [at('main', p.canvas.block(p.label))],
    say: p.say,
    refs: [],
    provenance: p.provenance ?? ['planned'],
  });
}

// --- Three templates side by side ------------------------------------------------

export const blueprintTemplates: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  const cw = (W - 2 * GAP) / 3;
  TEMPLATE_ORDER.forEach((id, i) => {
    const p = TEMPLATE_PROFILES.find((t) => t.id === id)!;
    const target = id === 'target';
    const x = i * (cw + GAP);
    const ix = x + PAD;
    const iw = cw - 2 * PAD;
    c.card(x, 0, cw, H, target);
    const badge = target ? 'Planned' : 'In use today';
    const bw = c.chipWidth(badge);
    c.chip(ix + iw - bw, PAD, badge, { look: target ? 'accent' : 'neutral' });
    const th = c.text(ix, PAD, iw - bw - 0.1, [para(run(terms.templates[id], 14, { bold: true, colour: 'ink' }))]);
    let y = PAD + Math.max(th, CHIP_H) + 0.06;
    y += c.text(ix, y, iw, [para(run(p.purpose, 11, { colour: 'muted' }))]) + 0.12;
    y += c.eyebrow(ix, y, iw, 'Hierarchy') + 0.05;
    y += c.chipFlow(ix, y, iw, p.hierarchy.map((h) => ({ text: h, opts: { look: 'step' as ChipLook, pill: false } })), '›') + 0.14;
    y += c.eyebrow(ix, y, iw, `Issue types (${p.issueTypes.length + p.extraWorkTypes.length})`) + 0.05;
    y += c.chipFlow(ix, y, iw, [
      ...p.issueTypes.map((t) => ({ text: terms.workItemTypes[t], opts: { look: (t === 'tech-deliverable' ? 'accent' : 'neutral') as ChipLook, size: 9 } })),
      ...p.extraWorkTypes.map((t) => ({ text: t, opts: { look: 'accent' as ChipLook, dashed: true, size: 9 } })),
    ]);
    // Workflow depth sits at the foot of every card, so the three line up, unless the chips reach it.
    const wy = Math.max(H - PAD - 0.62, y + 0.14);
    c.eyebrow(ix, wy, iw, 'Workflow depth');
    const n = String(p.workflowCount);
    const nw = measure(n, 22, { bold: true }) + 0.1;
    c.text(ix, wy + 0.2, nw, [para(run(n, 22, { bold: true, colour: 'ink' }))], 'middle', 0.42);
    c.text(ix + nw, wy + 0.2, iw - nw, [para(run(`${p.workflowCount === 1 ? 'workflow' : 'workflows'}: ${p.workflowDepth}`, 11, { colour: 'muted' }))], 'middle', 0.42);
  });
  const target = TEMPLATE_PROFILES.find((t) => t.id === 'target')!;
  return [
    slide(input, {
      kind: 'blueprint-templates',
      title: 'Three templates, and a target that joins both systems',
      subtitle: 'What each is for, how deep it goes, and the issue types it carries',
      canvas: c,
      label: `Three template cards: ${TEMPLATE_ORDER.map((id) => terms.templates[id]).join(', ')}. The target is highlighted.`,
      say: `Teams use the ${terms.templates.rapid.toLowerCase()} and the ${terms.templates.advanced.toLowerCase()} today. The ${terms.templates.target.toLowerCase()} carries ${target.issueTypes.length + target.extraWorkTypes.length} issue types and ${word(target.workflowCount)} workflows, and joins ${tracker()} to the ${portfolio().toLowerCase()}.`,
    }),
  ];
};

// --- Capability matrix -------------------------------------------------------------

const SUPPORT: Record<Support, { text: string; look: ChipLook }> = {
  yes: { text: '● Yes', look: 'green' },
  partial: { text: '▲ Partial', look: 'amber' },
  no: { text: '○ No', look: 'unknown' },
};

export const blueprintCapabilities: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  c.card(0, 0, W, H);
  const capW = 6.9;
  const tw = (W - PAD - capW) / 3;
  const headerH = 0.42;
  c.text(PAD, 0.08, capW - PAD, [para(run('Capability', 10.5, { bold: true, colour: 'muted' }))], 'middle', headerH - 0.08);
  TEMPLATE_ORDER.forEach((id, i) => c.text(capW + i * tw, 0.08, tw, [para(run(terms.templates[id], 10.5, { bold: true, colour: 'muted' }), 'center')], 'middle', headerH - 0.08));
  c.line(0, headerH, W, 0, 'line');
  const textW = capW - PAD - 0.15;
  const need = CAPABILITIES.map((r) => linesH(lineCount(r.label, 12, textW, { bold: true }), 12) + linesH(lineCount(r.detail, 10.5, textW), 10.5));
  const spare = Math.max(0, (H - headerH - 0.06 - need.reduce((a, b) => a + b, 0)) / CAPABILITIES.length);
  let y = headerH;
  CAPABILITIES.forEach((r, i) => {
    const h = (need[i] ?? 0) + spare;
    c.text(PAD, y, textW, [para(run(r.label, 12, { bold: true, colour: 'body' })), para(run(r.detail, 10.5, { colour: 'muted' }))], 'middle', h);
    TEMPLATE_ORDER.forEach((id, j) => {
      const s = SUPPORT[r.support[id]];
      const cw = c.chipWidth(s.text, { bold: true });
      c.chip(capW + j * tw + (tw - cw) / 2, y + (h - CHIP_H) / 2, s.text, { look: s.look, bold: true });
    });
    if (i < CAPABILITIES.length - 1) c.line(PAD, y + h, W - 2 * PAD, 0, 'line');
    y += h;
  });
  const all = CAPABILITIES.every((r) => r.support.target === 'yes');
  return [
    slide(input, {
      kind: 'blueprint-capabilities',
      title: all ? 'Only the target template supports every capability' : 'What each template can support',
      subtitle: 'New-model capabilities by template: yes, partial or no',
      canvas: c,
      label: `Capability matrix: ${CAPABILITIES.length} capabilities against three templates, each marked yes, partial or no.`,
      say: `${CAPABILITIES.length} capabilities the new model needs. ${all ? `The ${terms.templates.target.toLowerCase()} supports all of them; the templates in use today support some partly or not at all.` : 'Each mark shows how far a template supports the capability.'}`,
    }),
  ];
};

// --- Current hierarchy and target additions ------------------------------------------

export const blueprintHierarchy: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  const cw = (W - GAP) / 2;
  // Current hierarchy
  c.card(0, 0, cw, H);
  let y = c.cardHeader(PAD, PAD, cw - 2 * PAD, 'Current hierarchy', `In ${tracker()} today`) + 0.3;
  CURRENT_HIERARCHY.forEach((band, i) => {
    const indent = Math.min(i, 3) * 0.2;
    const lx = PAD + indent;
    c.text(lx, y, 1.3, [para(run(band.label, 12, { bold: true, colour: 'body' }))], 'middle', CHIP_H);
    const fx = lx + 1.35;
    const h = c.chipFlow(fx, y, cw - PAD - fx, band.types.map((t) => ({ text: terms.workItemTypes[t] })));
    y += Math.max(h, CHIP_H) + 0.24;
  });
  // Target additions
  const x = cw + GAP;
  const ix = x + PAD;
  const iw = cw - 2 * PAD;
  c.card(x, 0, cw, H, true);
  const headEnd = c.cardHeader(ix, PAD, iw, 'Target additions', 'At Epic level, one deliverable can have many Epics');
  const captionText = `Many Epics to one deliverable, each Epic carrying the same ${terms.hierarchy.deliverableIdField}. Plain Epics stay valid; the ${terms.workItemTypes['tech-deliverable']} type is the target option.`;
  const diagramH = 0.56 + 0.32 + 0.44 + 0.28 + linesH(lineCount(captionText, 11, iw - 0.4), 11);
  // The diagram sits in the middle of the space between the header and the footer.
  y = headEnd + Math.max(0.3, (H - 0.5 - headEnd - diagramH) / 2);
  c.box({
    x: ix,
    y,
    w: iw,
    h: 0.56,
    fill: 'accentSoft',
    line: 'accentLine',
    radius: 0.08,
    valign: 'middle',
    text: [para([run(terms.workItemTypes['tech-deliverable'], 13, { bold: true, colour: 'accent' }), run(`   carries ${terms.hierarchy.deliverableIdField}`, 10, { mono: true, colour: 'accent' })], 'center')],
  });
  y += 0.56;
  c.line(ix + iw / 2, y, 0, 0.32, 'lineStrong', 1);
  y += 0.32;
  const ew = (iw - 2 * 0.16) / 3;
  ['Epic A', 'Epic B', 'Epic C'].forEach((e, i) => c.box({ x: ix + i * (ew + 0.16), y, w: ew, h: 0.44, fill: 'card', line: 'line', radius: 0.08, valign: 'middle', text: [para(run(e, 11, { colour: 'body' }), 'center')] }));
  y += 0.44 + 0.28;
  c.text(ix + 0.2, y, iw - 0.4, [para(run(captionText, 11, { colour: 'muted' }), 'center')]);
  c.line(x, H - 0.5, cw, 0, 'line');
  c.chip(ix, H - 0.38, 'Planned', { look: 'accent' });
  return [
    slide(input, {
      kind: 'blueprint-hierarchy',
      title: `The target adds a ${terms.workItemTypes['tech-deliverable']} type at Epic level`,
      subtitle: `${tracker()} today runs ${CURRENT_HIERARCHY.map((b) => b.label).join(', ')}`,
      canvas: c,
      label: `Current ${tracker()} hierarchy beside the target addition: a ${terms.workItemTypes['tech-deliverable']} with many Epics.`,
      say: `${tracker()} today runs ${CURRENT_HIERARCHY.length} levels. The target adds a ${terms.workItemTypes['tech-deliverable']} type at Epic level: one deliverable can have many Epics, each carrying the same ${terms.hierarchy.deliverableIdField}.`,
    }),
  ];
};

// --- Mapping diagram ---------------------------------------------------------------

export const blueprintMapping: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  c.card(0, 0, W, H);
  const iw = W - 2 * PAD;
  const mid = 2.1;
  const colGap = 0.25;
  const side = (iw - mid - 2 * colGap) / 2;
  const lx = PAD;
  const mx = lx + side + colGap;
  const rx = mx + mid + colGap;
  const eyebrow = (x: number, w: number, label: string) => c.text(x, PAD, w, [para(run(label, 9.5, { bold: true, caps: true, colour: 'subtle' }), 'center')]);
  eyebrow(lx, side, `${portfolio()} · ${terms.bookOfRecord}`);
  eyebrow(mx, mid, 'Joined by');
  eyebrow(rx, side, tracker());
  const top = PAD + 0.36;
  const legendH = 0.4;
  const rowGap = 0.08;
  const rowH = (H - top - legendH - rowGap * (MAPPING_ROWS.length - 1) - 0.08) / MAPPING_ROWS.length;
  const centre = mx + mid / 2;
  c.line(centre, top - 0.06, 0, MAPPING_ROWS.length * rowH + (MAPPING_ROWS.length - 1) * rowGap + 0.12, 'accentLine', 1.5, true);
  MAPPING_ROWS.forEach((row, i) => {
    const y = top + i * (rowH + rowGap);
    const strong = Boolean(row.join);
    const fill: CanvasColour = strong ? 'card' : 'paper';
    const line: CanvasColour = strong ? 'lineStrong' : 'line';
    c.box({ x: lx, y, w: side, h: rowH, fill, line, radius: 0.08, pad: 0.12, valign: 'middle', text: [para(run(row.portfolioLabel, 12, { bold: true, colour: 'body' })), para(run(row.portfolioNote, 10, { colour: 'muted' }))] });
    if (row.join) {
      const text = `↔ ${row.join}`;
      const w = c.chipWidth(text, { bold: true, size: 10.5 });
      c.chip(centre - w / 2, y + (rowH - CHIP_H) / 2, text, { look: 'accent', bold: true, size: 10.5 });
    } else {
      const w = measure('no join', 10) + 0.2;
      c.box({ x: centre - w / 2, y: y + (rowH - 0.22) / 2, w, h: 0.22, fill: 'canvas', radius: 0.11, valign: 'middle', text: [para(run('no join', 10, { colour: 'subtle' }), 'center')] });
    }
    c.box({ x: rx, y, w: side, h: rowH, fill, line, radius: 0.08 });
    const noteH = linesH(lineCount(row.trackerNote, 10, side - 0.24), 10);
    const chips = row.trackerLabel.map((t) => ({ text: t, opts: { look: (t === terms.workItemTypes['tech-deliverable'] ? 'accent' : 'neutral') as ChipLook } }));
    const probe = new Canvas(W, H);
    const chipsH = probe.chipFlow(0, 0, side - 0.24, chips);
    const cy = y + Math.max(0.05, (rowH - chipsH - 0.05 - noteH) / 2);
    c.chipFlow(rx + 0.12, cy, side - 0.24, chips);
    c.text(rx + 0.12, cy + chipsH + 0.05, side - 0.24, [para(run(row.trackerNote, 10, { colour: 'muted' }))]);
  });
  // Legend
  const ly = H - legendH + 0.06;
  const label = terms.bookOfRecordBoundary;
  const note = `Reads flow from the tracker to the portfolio view. The portfolio record is never overwritten from ${tracker()}.`;
  const labelW = measure(label, 10.5) + 0.1;
  const noteW = Math.min(iw - 0.45 - labelW - 0.3, measure(note, 10.5) + 0.1);
  const lx0 = (W - (0.45 + labelW + 0.3 + noteW)) / 2;
  c.line(lx0, ly + 0.11, 0.35, 0, 'accentLine', 1.5, true);
  c.text(lx0 + 0.45, ly, labelW, [para(run(label, 10.5, { colour: 'muted' }))], 'middle', 0.22);
  c.text(lx0 + 0.45 + labelW + 0.3, ly, noteW, [para(run(note, 10.5, { colour: 'muted' }))], 'middle', Math.max(0.22, linesH(lineCount(note, 10.5, noteW), 10.5) + 0.02));
  const joins = MAPPING_ROWS.filter((r) => r.join).map((r) => r.join!);
  return [
    slide(input, {
      kind: 'blueprint-mapping',
      title: `${portfolio()} holds the record; ${tracker()} holds the work`,
      subtitle: `How ${portfolio()} levels map to ${tracker()} issue types, joined by ${word(joins.length)} fields`,
      canvas: c,
      label: `Mapping diagram: ${MAPPING_ROWS.length} ${portfolio()} levels against ${tracker()} issue types, joined by ${joins.join(' and ')}, either side of the ${terms.bookOfRecordBoundary.toLowerCase()}.`,
      say: `The ${portfolio().toLowerCase()} is the book of record down to the outcome; ${tracker()} holds the work. ${capital(word(joins.length))} fields join them: ${joins.join(' and ')}. Reads flow one way; the portfolio record is never overwritten from ${tracker()}.`,
    }),
  ];
};

// --- New fields ------------------------------------------------------------------------

const FIELD_COLS = [
  { header: 'Field', w: 1.8 },
  { header: 'Purpose', w: 3.9 },
  { header: 'Type', w: 1.75 },
  { header: 'Carried by', w: 1.95 },
  { header: 'Maintained by', w: 0 },
];

function fieldCells(f: NewField, widths: number[]) {
  const cellW = (i: number) => (widths[i] ?? 1) - 0.15;
  const chipsH = new Canvas(W, H).chipFlow(0, 0, cellW(3), f.carriedBy.map((t) => ({ text: t, opts: { size: 9.5 } })));
  const h = Math.max(
    linesH(lineCount(f.name, 11, cellW(0), { bold: true }), 11),
    linesH(lineCount(f.purpose, 10.5, cellW(1)), 10.5),
    linesH(lineCount(f.fieldType, 9.5, cellW(2), { mono: true }), 9.5),
    chipsH,
    linesH(lineCount(f.maintainedBy, 10.5, cellW(4)), 10.5),
  );
  return h + 0.1;
}

export const blueprintFields: SlideBuilder = (input) => {
  const iw = W - 2 * PAD;
  const fixed = FIELD_COLS.reduce((s, col) => s + col.w, 0);
  const widths = FIELD_COLS.map((col) => col.w || iw - fixed);
  const xs = widths.map((_, i) => PAD + widths.slice(0, i).reduce((a, b) => a + b, 0));
  const headerH = 0.42;
  const room = H - headerH - 0.08;
  // The fewest pages with the rows shared evenly between them, each page's rows within its height.
  const heights = NEW_FIELDS.map((f) => fieldCells(f, widths));
  let pages: NewField[][] = [];
  for (let k = 1; k <= NEW_FIELDS.length; k++) {
    const per = Math.ceil(NEW_FIELDS.length / k);
    const chunks = Array.from({ length: k }, (_, i) => [i * per, Math.min(NEW_FIELDS.length, (i + 1) * per)] as const).filter(([a, b]) => b > a);
    if (chunks.every(([a, b]) => heights.slice(a, b).reduce((sum, h) => sum + h, 0) <= room)) {
      pages = chunks.map(([a, b]) => NEW_FIELDS.slice(a, b));
      break;
    }
  }
  const title = `${capital(word(NEW_FIELDS.length))} new fields join, trace and govern the work`;
  return pages.map((rows, pi) => {
    const c = new Canvas(W, H);
    c.card(0, 0, W, H);
    FIELD_COLS.forEach((col, i) => c.text(xs[i]!, 0.08, widths[i]! - 0.15, [para(run(col.header, 10.5, { bold: true, colour: 'muted' }))], 'middle', headerH - 0.08));
    c.line(0, headerH, W, 0, 'line');
    const rowHs = rows.map((f) => fieldCells(f, widths));
    const spare = Math.min(0.2, Math.max(0, (room - rowHs.reduce((a, b) => a + b, 0)) / rows.length));
    let y = headerH;
    rows.forEach((f, ri) => {
      const h = (rowHs[ri] ?? 0) + spare;
      const ty = y + 0.05 + spare / 2;
      const cw = (i: number) => widths[i]! - 0.15;
      c.text(xs[0]!, ty, cw(0), [para(run(f.name, 11, { bold: true, colour: 'body' }))]);
      c.text(xs[1]!, ty, cw(1), [para(run(f.purpose, 10.5, { colour: 'muted' }))]);
      c.text(xs[2]!, ty, cw(2), [para(run(f.fieldType, 9.5, { mono: true, colour: 'muted' }))]);
      c.chipFlow(xs[3]!, ty, cw(3), f.carriedBy.map((t) => ({ text: t, opts: { size: 9.5 } })));
      c.text(xs[4]!, ty, cw(4), [para(run(f.maintainedBy, 10.5, { colour: 'muted' }))]);
      if (ri < rows.length - 1) c.line(PAD, y + h, iw, 0, 'line');
      y += h;
    });
    const spec = slide(input, {
      kind: 'blueprint-fields',
      title: pageTitle(title, pi + 1, pages.length),
      subtitle: `Purpose, the issue types that carry each field, and who or what keeps it current`,
      canvas: c,
      label: `Table of new fields ${pages.length > 1 ? `(page ${pi + 1} of ${pages.length}) ` : ''}with purpose, type, carrying issue types and maintainer: ${rows.map((f) => f.name).join(', ')}.`,
      say:
        pi === 0
          ? `${capital(word(NEW_FIELDS.length))} fields in the ${terms.templates.target.toLowerCase()}. The first join and trace the work; the rest name the ${terms.coreTeam.name} and record their decisions.`
          : `The remaining fields: ${rows.map((f) => f.name).join(', ')}.`,
    });
    return pages.length > 1 ? { ...spec, id: pi === 0 ? spec.id : `${spec.id}:p${pi + 1}`, page: { index: pi + 1, of: pages.length } } : spec;
  });
};

// --- Governance work types and automation ---------------------------------------------

/** A list whose items start at even steps when they fit (so wrapping estimates do not show), else stacked with a fixed gap. */
function evenList(c: Canvas, x: number, y: number, w: number, room: number, items: CanvasParagraph[][]) {
  const hs = items.map((p) => paragraphsH(p, w) + 0.02);
  const step = Math.max(...hs) + 0.1;
  const even = step * items.length <= room;
  let cy = y;
  items.forEach((p, i) => {
    c.text(x, cy, w, p, 'top', hs[i]);
    cy += even ? step : (hs[i] ?? 0) + 0.14;
  });
}

export const blueprintGovernance: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  const lw = 4.6;
  const rw = W - lw - GAP;
  c.card(0, 0, lw, H);
  let y = c.cardHeader(PAD, PAD, lw - 2 * PAD, 'Further work types', 'Candidates; each is optional per project.') + 0.24;
  evenList(c, PAD, y, lw - 2 * PAD, H - PAD - y, GOVERNANCE_TYPES.map((g) => [para(run(g.name, 12, { bold: true, colour: 'body' })), para(run(g.purpose, 11, { colour: 'muted' }))]));
  const x = lw + GAP;
  c.card(x, 0, rw, H);
  y = c.cardHeader(x + PAD, PAD, rw - 2 * PAD, 'Automation rules', 'Written generically; no system is overwritten.') + 0.24;
  evenList(
    c,
    x + PAD,
    y,
    rw - 2 * PAD,
    H - PAD - y,
    AUTOMATION_RULES.map((r) => [para([run('When ', 11, { bold: true, colour: 'accent' }), run(`${r.when}. `, 11, { colour: 'body' }), run('Then ', 11, { bold: true, colour: 'accent' }), run(r.then, 11, { colour: 'muted' })])]),
  );
  return [
    slide(input, {
      kind: 'blueprint-governance',
      title: 'Governance work lives next to delivery work',
      subtitle: 'Further work types and the automation rules the target template adds',
      canvas: c,
      label: `${GOVERNANCE_TYPES.length} further work types and ${AUTOMATION_RULES.length} automation rules, each written as when and then.`,
      say: `${capital(word(GOVERNANCE_TYPES.length))} further work types bring governance into ${tracker()}, each optional per project. ${capital(word(AUTOMATION_RULES.length))} automation rules keep the data honest without overwriting any system.`,
    }),
  ];
};

// --- Workflow library -------------------------------------------------------------------

export const blueprintWorkflows: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  c.card(0, 0, W, H);
  const head = c.cardHeader(PAD, PAD, W - 2 * PAD, `${capital(word(WORKFLOWS.length))} reusable workflows`, 'Status routes; a marked step needs evidence or a named person.') + 0.18;
  const perCol = Math.ceil(WORKFLOWS.length / 2);
  const colW = (W - 2 * PAD - 0.4) / 2;
  const rowH = (H - head - PAD + 0.1) / perCol;
  WORKFLOWS.forEach((w, i) => {
    const col = Math.floor(i / perCol);
    const row = i % perCol;
    const x = PAD + col * (colW + 0.4);
    const y = head + row * rowH;
    if (row > 0) c.line(x, y - 0.06, colW, 0, 'line');
    const nameW = measure(w.name, 12, { bold: true }) + 0.15;
    c.text(x, y, nameW, [para(run(w.name, 12, { bold: true, colour: 'body' }))]);
    c.text(x + nameW, y + 0.02, colW - nameW, [para(run(w.appliesTo, 10, { colour: 'subtle' }), 'right')]);
    const ch = c.chipFlow(x, y + 0.26, colW, w.route.map((s) => ({ text: s, opts: { look: 'route' as ChipLook, pill: false, size: 10 } })), '→');
    if (w.gate) c.text(x, y + 0.26 + ch + 0.06, colW, [para([run('Gate  ', 10, { bold: true, colour: 'accent' }), run(w.gate, 10, { colour: 'muted' })])]);
  });
  const gated = WORKFLOWS.filter((w) => w.gate).length;
  return [
    slide(input, {
      kind: 'blueprint-workflows',
      title: `${capital(word(WORKFLOWS.length))} reusable workflows, ${word(gated)} with evidence gates`,
      subtitle: 'The status route of each workflow and the step that needs evidence or a named person',
      canvas: c,
      label: `Workflow library: ${WORKFLOWS.map((w) => w.name).join(', ')}, each with its status route.`,
      say: `${capital(word(WORKFLOWS.length))} workflows cover every issue type. ${capital(word(gated))} have a gate: a step that needs evidence or a named person before the item moves on.`,
    }),
  ];
};

// --- Agent autonomy by risk tier ---------------------------------------------------------

const EVIDENCE_LINE = ' evidence kinds required for readiness';

export const blueprintAutonomy: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  const cw = (W - 3 * GAP) / 4;
  const iw = cw - 2 * PAD;
  const descW = iw - 0.55;
  // One height for all four cards: the tallest content.
  const contentH = (tier: (typeof TIER_ORDER)[number]) => {
    const pol = RISK_TIER_POLICIES[tier];
    const chipsH = new Canvas(W, H).chipFlow(0, 0, iw, pol.requiredEvidence.map((k) => ({ text: terms.evidenceKinds[k], opts: { size: 9.5 } })));
    const evidenceH = linesH(lineCount(`${pol.requiredEvidence.length}${EVIDENCE_LINE}`, 11, iw), 11) + 0.02;
    return 0.22 + linesH(lineCount(terms.autonomy[pol.autonomy], 14, iw, { bold: true }), 14) + 0.16 + Math.max(0.46, linesH(lineCount(pol.description, 11, descW), 11)) + 0.18 + evidenceH + 0.08 + chipsH;
  };
  const cardH = Math.min(H - 0.5, Math.max(...TIER_ORDER.map(contentH)) + 2 * PAD);
  TIER_ORDER.forEach((tier, i) => {
    const pol = RISK_TIER_POLICIES[tier];
    const x = i * (cw + GAP);
    const ix = x + PAD;
    c.card(x, 0, cw, cardH);
    let y = PAD + c.eyebrow(ix, PAD, iw, terms.riskTiers[tier]);
    y += c.text(ix, y, iw, [para(run(terms.autonomy[pol.autonomy], 14, { bold: true, colour: 'ink' }))]) + 0.16;
    c.box({ x: ix, y, w: 0.44, h: 0.44, fill: 'accentSoft', line: 'accentLine', radius: 0.08, valign: 'middle', text: [para(run(tier, 11, { bold: true, colour: 'accent' }), 'center')] });
    const dh = c.text(ix + 0.55, y, descW, [para(run(pol.description, 11, { colour: 'muted' }))]);
    y += Math.max(0.46, dh) + 0.18;
    y += c.text(ix, y, iw, [para([run(String(pol.requiredEvidence.length), 11, { bold: true, colour: 'body' }), run(EVIDENCE_LINE, 11, { colour: 'muted' })])]) + 0.08;
    c.chipFlow(ix, y, iw, pol.requiredEvidence.map((k) => ({ text: terms.evidenceKinds[k], opts: { size: 9.5 } })));
  });
  c.text(0, cardH + 0.18, W, [para(run('Ceilings and required evidence come from the risk-tier policy in the configuration. Illustrative for the prototype, not the firm’s policy.', 10.5, { colour: 'muted' }))]);
  return [
    slide(input, {
      kind: 'blueprint-autonomy',
      title: 'The risk tier sets how far an agent may act',
      subtitle: 'The work-item risk tier, kept separate from activity risk, sets the agent autonomy ceiling',
      canvas: c,
      label: `Four risk tiers, each with its agent autonomy ceiling and the evidence it requires for readiness.`,
      say: `At ${terms.riskTiers.T1} agents may auto-apply a few allowed changes; at ${terms.riskTiers.T4} they may advise only. Higher tiers also require more evidence before a deliverable is ready.`,
    }),
  ];
};

// --- Rollout across the estate --------------------------------------------------------------

export const blueprintRollout: SlideBuilder = (input) => {
  const c = new Canvas(W, H);
  const lw = (W - GAP) * 0.4;
  const rw = W - GAP - lw;
  const p = ESTATE.projectsByTemplate;
  const segments: { label: string; value: number; colour: CanvasColour }[] = [
    { label: terms.templates.rapid, value: p.rapid, colour: 'chart1' },
    { label: terms.templates.advanced, value: p.advanced, colour: 'chart2' },
    { label: terms.templates.target, value: p.target, colour: 'chart3' },
    { label: 'Other templates', value: ESTATE.projectsOnOtherTemplates, colour: 'chart6' },
  ];
  // Left: projects by template today
  c.card(0, 0, lw, H);
  const iw = lw - 2 * PAD;
  let y = c.cardHeader(PAD, PAD, iw, 'Projects by template today') + 0.2;
  c.box({ x: PAD, y, w: iw, h: 1.1, fill: 'card', line: 'line', radius: 0.08, pad: 0.14, text: [para(run('Projects in scope', 11, { colour: 'muted' })), para(run(String(ESTATE.projects), 26, { bold: true, colour: 'ink' })), para(run('Placeholder', 10.5, { colour: 'muted' }))] });
  y += 1.1 + 0.3;
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  let sx = PAD;
  segments.forEach((s, i) => {
    const w = (s.value / total) * iw;
    if (w > 0) c.box({ x: sx, y, w: Math.max(0.01, w - (i < segments.length - 1 ? 0.03 : 0)), h: 0.4, fill: s.colour });
    sx += w;
  });
  y += 0.4 + 0.2;
  for (const s of segments) {
    c.box({ x: PAD, y: y + 0.05, w: 0.14, h: 0.14, fill: s.colour, radius: 0.03 });
    c.text(PAD + 0.24, y, iw - 0.24, [para([run(`${s.label}  `, 11, { colour: 'body' }), run(String(s.value), 11, { bold: true, colour: 'body' })])], 'middle', 0.24);
    y += 0.3;
  }
  c.line(0, H - 0.72, lw, 0, 'line');
  c.text(PAD, H - 0.62, iw, [para(run(ROLLOUT_PLACEHOLDER_NOTE.replace(/ Replace with .*$/, ''), 10, { colour: 'muted' }))]);

  // Right: planned waves
  const x = lw + GAP;
  const rix = x + PAD;
  const riw = rw - 2 * PAD;
  c.card(x, 0, rw, H);
  y = c.cardHeader(rix, PAD, riw, 'Planned waves to the target template', 'Projects moving per wave (placeholder)') + 0.35;
  const waves = ESTATE.rolloutWaves;
  const cumulative = waves.map((_, i) => waves.slice(0, i + 1).reduce((s, w) => s + w.projects, 0));
  const chartTop = y + 0.25;
  const chartH = H - 1.15 - chartTop - 0.35;
  const max = Math.max(1, ...waves.map((w) => w.projects));
  const slot = riw / Math.max(1, waves.length);
  for (let g = 1; g <= 3; g++) c.line(rix, chartTop + chartH - (chartH * g) / 3, riw, 0, 'line', 0.5);
  waves.forEach((w, i) => {
    const bh = (w.projects / max) * chartH;
    const bw = slot * 0.5;
    const bx = rix + i * slot + (slot - bw) / 2;
    c.box({ x: bx, y: chartTop + chartH - bh, w: bw, h: bh, fill: 'chart3', radius: 0.04 });
    c.text(rix + i * slot, chartTop + chartH - bh - 0.26, slot, [para(run(String(w.projects), 11, { bold: true, colour: 'body' }), 'center')], 'bottom', 0.24);
    c.text(rix + i * slot, chartTop + chartH + 0.06, slot, [para(run(`${w.label} ${w.quarter}`, 10.5, { colour: 'muted' }), 'center')]);
  });
  c.line(rix, chartTop + chartH, riw, 0, 'lineStrong', 1);
  const ly = H - 1.0;
  c.box({ x: rix, y: ly + 0.05, w: 0.14, h: 0.14, fill: 'chart3', radius: 0.03 });
  c.text(rix + 0.24, ly, riw - 0.24, [para(run(`Cumulative on ${terms.templates.target.toLowerCase()}: ${cumulative.join(', ')} of ${ESTATE.projects}`, 11, { colour: 'body' }))], 'middle', 0.24);
  c.line(x, H - 0.5, rw, 0, 'line');
  c.chip(rix, H - 0.38, 'Planned', { look: 'accent' });
  const last = waves[waves.length - 1];
  const reachesAll = last !== undefined && cumulative[cumulative.length - 1] === ESTATE.projects;
  return [
    slide(input, {
      kind: 'blueprint-rollout',
      title: reachesAll ? `All ${ESTATE.projects} projects on the target template by ${last.quarter}` : 'Planned waves to the target template',
      subtitle: 'Projects by template today, and the planned waves for the target template',
      canvas: c,
      label: `Projects by template today as a stacked bar, and a bar chart of projects per planned wave: ${waves.map((w) => `${w.label} ${w.projects}`).join(', ')}.`,
      say: `${ESTATE.projects} projects are in scope. ${waves.length} waves move them to the ${terms.templates.target.toLowerCase()}, starting with a pilot of ${waves[0]?.projects ?? 0}. These numbers are round placeholders.`,
      provenance: ['planned', 'sample'],
    }),
  ];
};

// --- Cover --------------------------------------------------------------------------------

/** The blueprint pack's cover: the screen's opening statement, and what kind of content follows. */
export function blueprintCoverLead(): string {
  return `We own the ${tracker()} templates for a large project estate, so we can make the new model real. This is the target template.`;
}
