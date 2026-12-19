/**
 * Canvas kit: builds a `canvas` block (types.ts) from the app's visual parts
 * (cards, badges, chips, eyebrow labels, wrapped text), so a slide can keep a
 * screen's structure, look and colours. Both renderers draw the result as
 * native shapes, so the slide stays editable in PowerPoint.
 *
 * Text is measured with a rough Arial width model (as layout.ts does) and
 * wrapped greedily by word; builders lay out from the heights it returns.
 * All sizes are inches; text sizes are points.
 */
import type { Block, CanvasColour, CanvasItem, CanvasParagraph, CanvasRun } from '../types';

/** Average glyph width as a share of the point size. */
const WIDTH = { regular: 0.5, bold: 0.56, mono: 0.6 } as const;
/** Line height as a multiple of the point size (both renderers draw text at 1.2). */
export const LINE = 1.2;

const charW = (size: number, kind: keyof typeof WIDTH) => (size * WIDTH[kind]) / 72;
const kindOf = (r: Pick<CanvasRun, 'bold' | 'mono'>): keyof typeof WIDTH => (r.mono ? 'mono' : r.bold ? 'bold' : 'regular');

/** Width in inches of one line of text. Caps add the eyebrow letter spacing. */
export function measure(text: string, size: number, opts: Pick<CanvasRun, 'bold' | 'mono' | 'caps'> = {}): number {
  const base = text.length * charW(size, kindOf(opts));
  return opts.caps ? base * 1.12 + (text.length * 0.8) / 72 : base;
}

/** Lines a text needs in `width` inches, wrapping on spaces. */
export function lineCount(text: string, size: number, width: number, opts: Pick<CanvasRun, 'bold' | 'mono'> = {}): number {
  const cw = charW(size, kindOf(opts));
  const perLine = Math.max(1, Math.floor(width / cw));
  let lines = 1;
  let used = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const len = word.length;
    if (used === 0) used = len;
    else if (used + 1 + len <= perLine) used += 1 + len;
    else {
      lines += 1;
      used = len;
    }
    while (used > perLine) {
      lines += 1;
      used -= perLine;
    }
  }
  return lines;
}

/** Height in inches of `lines` lines at `size` points. */
export const linesH = (lines: number, size: number): number => (lines * size * LINE) / 72;

/** Height of wrapped paragraphs (each paragraph's runs measured as one string, at its largest size). */
export function paragraphsH(paragraphs: readonly CanvasParagraph[], width: number): number {
  return paragraphs.reduce((h, p) => {
    const size = Math.max(...p.runs.map((r) => r.size));
    const text = p.runs.map((r) => r.text).join('');
    const bold = p.runs.every((r) => r.bold);
    const mono = p.runs.every((r) => r.mono);
    return h + linesH(lineCount(text, size, width, { bold, mono }), size);
  }, 0);
}

export const run = (text: string, size: number, opts: Omit<CanvasRun, 'text' | 'size'> = {}): CanvasRun => ({ text, size, ...opts });
export const para = (runs: CanvasRun | CanvasRun[], align?: CanvasParagraph['align']): CanvasParagraph => (align ? { runs: Array.isArray(runs) ? runs : [runs], align } : { runs: Array.isArray(runs) ? runs : [runs] });

/** Badge and chip looks, copied from components/ui/Badge.tsx and the Blueprint screen. */
export type ChipLook = 'neutral' | 'accent' | 'green' | 'amber' | 'unknown' | 'step' | 'route';

const LOOKS: Record<ChipLook, { fill: CanvasColour; line?: CanvasColour; text: CanvasColour }> = {
  neutral: { fill: 'card', line: 'lineStrong', text: 'muted' },
  accent: { fill: 'accentSoft', line: 'accentLine', text: 'accent' },
  green: { fill: 'greenSoft', line: 'greenLine', text: 'greenFg' },
  amber: { fill: 'amberSoft', line: 'amberLine', text: 'amberFg' },
  unknown: { fill: 'unknownSoft', line: 'unknownLine', text: 'unknownFg' },
  /** Hierarchy steps: bordered surface boxes with body text. */
  step: { fill: 'card', line: 'line', text: 'body' },
  /** Workflow route steps: inset fill, no border. */
  route: { fill: 'inset', text: 'muted' },
};

export interface ChipOptions {
  look?: ChipLook;
  size?: number;
  dashed?: boolean;
  bold?: boolean;
  /** Pill corners (the default) or the small radius of hierarchy and route steps. */
  pill?: boolean;
}

export const CHIP_H = 0.26;
const CHIP_PAD = 0.08;

/** Collects canvas items; `block()` returns the finished canvas block. */
export class Canvas {
  readonly items: CanvasItem[] = [];
  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  box(item: Omit<Extract<CanvasItem, { kind: 'box' }>, 'kind'>): void {
    this.items.push({ kind: 'box', ...item });
  }

  line(x: number, y: number, w: number, h: number, colour: CanvasColour, width = 0.75, dashed = false): void {
    this.items.push(dashed ? { kind: 'line', x, y, w, h, colour, width, dashed } : { kind: 'line', x, y, w, h, colour, width });
  }

  /** Wrapped text at (x, y) in `w`; returns its height. */
  text(x: number, y: number, w: number, paragraphs: CanvasParagraph[], valign: 'top' | 'middle' | 'bottom' = 'top', h?: number): number {
    const height = h ?? paragraphsH(paragraphs, w) + 0.02;
    this.box({ x, y, w, h: height, text: paragraphs, valign });
    return height;
  }

  /** Eyebrow label (upper case, spaced, subtle), as `.di-eyebrow`; returns its height. */
  eyebrow(x: number, y: number, w: number, label: string, size = 9.5): number {
    return this.text(x, y, w, [para(run(label, size, { bold: true, caps: true, colour: 'subtle' }))]);
  }

  /** Width a chip will take. */
  chipWidth(text: string, opts: ChipOptions = {}): number {
    return measure(text, opts.size ?? 10, { bold: opts.bold }) + CHIP_PAD * 2 + 0.04;
  }

  /** One chip; returns its width. */
  chip(x: number, y: number, text: string, opts: ChipOptions = {}): number {
    const look = LOOKS[opts.look ?? 'neutral'];
    const size = opts.size ?? 10;
    const w = this.chipWidth(text, opts);
    this.box({
      x,
      y,
      w,
      h: CHIP_H,
      fill: look.fill,
      ...(look.line ? { line: look.line } : {}),
      ...(opts.dashed ? { dashed: true } : {}),
      radius: opts.pill === false ? 0.05 : CHIP_H / 2,
      text: [para(run(text, size, { colour: look.text, bold: opts.bold }), 'center')],
      valign: 'middle',
    });
    return w;
  }

  /**
   * Chips laid left to right, wrapping within `w`; `separator` (e.g. "›") is
   * drawn between chips on the same row. Returns the height used.
   */
  chipFlow(x: number, y: number, w: number, chips: { text: string; opts?: ChipOptions }[], separator?: string, gap = 0.06): number {
    let cx = x;
    let cy = y;
    const sepW = separator ? measure(separator, 10) + 0.08 : 0;
    chips.forEach((c, i) => {
      const cw = this.chipWidth(c.text, c.opts);
      const lead = i > 0 ? (separator ? sepW : gap) : 0;
      if (i > 0 && cx + lead + cw > x + w) {
        cx = x;
        cy += CHIP_H + gap;
      } else if (i > 0) {
        if (separator) this.text(cx + 0.02, cy, sepW - 0.04, [para(run(separator, 10, { colour: 'subtle' }), 'center')], 'middle', CHIP_H);
        cx += lead;
      }
      cx += this.chip(cx, cy, c.text, c.opts);
    });
    return cy + CHIP_H - y;
  }

  /** The app's card: paper, hairline border, large radius, soft shadow; `selected` adds the accent outline. */
  card(x: number, y: number, w: number, h: number, selected = false): void {
    this.box({ x, y, w, h, fill: 'paper', line: selected ? 'accentLine' : 'line', lineWidth: selected ? 1.75 : 0.75, radius: 0.12, shadow: true });
  }

  /** Card title and optional description at the card's top-left; returns the y below them. */
  cardHeader(x: number, y: number, w: number, title: string, description?: string, titleSize = 14): number {
    let cy = y + this.text(x, y, w, [para(run(title, titleSize, { bold: true, colour: 'ink' }))]);
    if (description) cy += 0.03 + this.text(x, cy + 0.03, w, [para(run(description, 11, { colour: 'muted' }))]);
    return cy;
  }

  block(label: string): Block {
    return { type: 'canvas', width: this.width, height: this.height, label, items: this.items };
  }
}
