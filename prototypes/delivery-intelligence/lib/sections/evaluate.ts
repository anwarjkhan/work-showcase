/**
 * The one rule that decides what a person sees (work packet 32, section 4).
 *
 * Pure: no store, no browser. It answers "is this section visible, for which
 * portfolios, and why not". It does NOT gate any screen; the screens follow it
 * in task 32.3. Hiding is not access control: hidden code and data still ship.
 */
import { OFF, type Switch, type SwitchTable } from '@/lib/config/section-switches';
import { sectionById, type SectionDefinition, type SectionId } from '@/lib/config/sections';

/** Who is looking. Platform admins and named testers see previews. */
export interface Viewer {
  previews: boolean;
}

export type SectionReason = 'on' | 'preview' | 'off' | 'not-for-portfolio' | 'parent' | 'needs';

export interface SectionView {
  visible: boolean;
  /** Visible only because of preview. */
  preview: boolean;
  /** Portfolio ids it may show. */
  included: ReadonlySet<string>;
  /** In scope, but not included. */
  leftOut: ReadonlySet<string>;
  /** Deliverables in no portfolio. */
  includesUnassigned: boolean;
  reason: SectionReason;
}

/** What one entry allows by itself, before its parent and needs are applied. */
interface Own {
  ok: boolean;
  reason: SectionReason;
  included: Set<string>;
  unassigned: boolean;
  preview: boolean;
}

const intersect = (a: ReadonlySet<string>, b: ReadonlySet<string>): Set<string> => new Set([...a].filter((x) => b.has(x)));

/**
 * @param scopePortfolios delivery portfolio ids in the current scope (may be empty)
 * @param hasUnassigned whether the scope holds deliverables in no portfolio (only ever true for the scope `all`)
 */
export function evaluateSection(id: SectionId, switches: SwitchTable, viewer: Viewer, scopePortfolios: readonly string[] | ReadonlySet<string>, hasUnassigned: boolean): SectionView {
  const scope: ReadonlySet<string> = new Set(scopePortfolios);
  const memo = new Map<SectionId, SectionView>();

  const hidden = (reason: SectionReason): SectionView => ({ visible: false, preview: false, included: new Set(), leftOut: new Set(scope), includesUnassigned: false, reason });

  const own = (def: SectionDefinition): Own => {
    if (def.always) return { ok: true, reason: 'on', included: new Set(scope), unassigned: hasUnassigned, preview: false };
    const sw: Switch = switches[def.id] ?? OFF; // no switch means off
    const none = (reason: SectionReason): Own => ({ ok: false, reason, included: new Set(), unassigned: false, preview: false });
    switch (sw.state) {
      case 'off':
        return none('off');
      case 'preview':
        return viewer.previews ? { ok: true, reason: 'preview', included: new Set(scope), unassigned: hasUnassigned, preview: true } : none('off');
      case 'chosen': {
        if (sw.portfolios.length === 0) return none('off');
        const included = new Set([...scope].filter((p) => sw.portfolios.includes(p)));
        return included.size > 0 ? { ok: true, reason: 'on', included, unassigned: false, preview: false } : none('not-for-portfolio');
      }
      case 'on': {
        const included = new Set([...scope].filter((p) => !sw.except.includes(p)));
        const ok = included.size > 0 || hasUnassigned || scope.size === 0;
        return ok ? { ok: true, reason: 'on', included, unassigned: hasUnassigned, preview: false } : none('not-for-portfolio');
      }
    }
  };

  const resolve = (sectionId: SectionId, stack: readonly SectionId[]): SectionView => {
    const known = memo.get(sectionId);
    if (known) return known;
    if (stack.includes(sectionId)) throw new Error(`Sections loop: ${[...stack, sectionId].join(' > ')}`);
    const path = [...stack, sectionId];
    const def = sectionById(sectionId);
    let view: SectionView;
    if (def.fixed && def.parent) {
      // A fixed entry has no switch: its view is its parent's.
      const parent = resolve(def.parent, path);
      view = parent.visible ? parent : hidden('parent');
    } else {
      const mine = own(def);
      const steps: Array<{ view: SectionView; reason: SectionReason }> = [
        ...(def.parent ? [{ view: resolve(def.parent, path), reason: 'parent' as const }] : []),
        ...def.needs.map((n) => ({ view: resolve(n, path), reason: 'needs' as const })),
      ];
      const blocked = !mine.ok ? mine.reason : steps.find((s) => !s.view.visible)?.reason;
      if (blocked) view = hidden(blocked);
      else {
        // Its own set, narrowed by its parent and every need; the first step that leaves nothing names the reason.
        let included = mine.included;
        let unassigned = mine.unassigned;
        let preview = mine.preview;
        let dead: SectionReason | null = null;
        for (const s of steps) {
          included = intersect(included, s.view.included);
          unassigned = unassigned && s.view.includesUnassigned;
          preview = preview || s.view.preview;
          if (!dead && scope.size > 0 && included.size === 0 && !unassigned) dead = s.reason;
        }
        view = dead ? hidden(dead) : { visible: true, preview, included, leftOut: new Set([...scope].filter((p) => !included.has(p))), includesUnassigned: unassigned, reason: preview ? 'preview' : 'on' };
      }
    }
    memo.set(sectionId, view);
    return view;
  };

  return resolve(id, []);
}
