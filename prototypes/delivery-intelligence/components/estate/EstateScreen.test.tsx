// @vitest-environment jsdom
/** Task 08.8: the estate discovery screen, in every state, from the stored sample view and from changed copies of it. */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ALL_ON, PREVIEWER, ORDINARY, hasId, hrefsOf, mountStore, renderPage } from '@/components/sections/harness';
import { live } from '@/components/sections/live';
import { SideNav } from '@/components/shell/SideNav';
import type { SwitchTable } from '@/lib/config/section-switches';
import { CSV_BOM, exportFiles } from '@/lib/estate/export';
import { SAMPLE_ESTATE_VIEW } from '@/lib/estate/stored-view';
import { CLASS_ORDER, configRows, headlineOf, projectClassCounts, siloRows, type EstateView, type ViewSuggestion } from '@/lib/estate/view';
import { EstateScreen, APPROVE_REASON, RESCAN_REASON, type EstateActions } from './EstateScreen';

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
Element.prototype.scrollIntoView = () => {};
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => '/estate/', useSearchParams: () => new URLSearchParams() }));
afterEach(() => cleanup());

const PREVIEW: SwitchTable = { ...ALL_ON, estate: { state: 'preview' } };
const clone = (): EstateView => structuredClone(SAMPLE_ESTATE_VIEW);

function show(view: EstateView = SAMPLE_ESTATE_VIEW, props: { actions?: EstateActions; onDownload?: (f: { name: string; content: string; type: string }[]) => void } = {}) {
  const m = mountStore(PREVIEW, PREVIEWER);
  return live(<EstateScreen view={view} {...props} />, m, PREVIEW, PREVIEWER);
}
const text = (id: string) => screen.getByTestId(id).textContent ?? '';
const num = (s: string) => Number(s.replace(/[^0-9]/g, ''));

describe('section entry (packet 32)', () => {
  it('is a preview in the sample build and shows nothing at all to anyone who may not preview', () => {
    const m = mountStore(PREVIEW, ORDINARY);
    const doc = renderPage(<EstateScreen />, m, PREVIEW, ORDINARY);
    expect(hasId(doc, 'not-available')).toBe(true);
    expect(hasId(doc, 'estate-screen')).toBe(false);
    // Hidden means hidden: no heading, figure, project or class word of the screen is in the page.
    const body = doc.body.textContent ?? '';
    for (const word of ['Projects scanned', 'Conformance by silo', 'Export gap report', SAMPLE_ESTATE_VIEW.projects[0]!.name]) expect(body).not.toContain(word);
  });

  it('is not in the navigation for them, and is, marked Preview, for a previewer', () => {
    const hidden = renderPage(<SideNav />, mountStore(PREVIEW, ORDINARY), PREVIEW, ORDINARY);
    expect(hasId(hidden, 'nav-estate')).toBe(false);
    expect(hrefsOf(hidden)).not.toContain('/estate/');
    const shown = renderPage(<SideNav />, mountStore(PREVIEW, PREVIEWER), PREVIEW, PREVIEWER);
    expect(hasId(shown, 'nav-estate')).toBe(true);
    expect(shown.querySelector('[data-testid="nav-estate"] [data-testid="preview-badge"]')).not.toBeNull();
  });

  it('is off when its switch is off, even for a previewer', () => {
    const off: SwitchTable = { ...ALL_ON, estate: { state: 'off' } };
    const doc = renderPage(<EstateScreen />, mountStore(off, PREVIEWER), off, PREVIEWER);
    expect(hasId(doc, 'not-available')).toBe(true);
    expect(hasId(doc, 'estate-screen')).toBe(false);
  });
});

describe('the screen from the sample view', () => {
  it('is marked as sample data, with the scan and template it shows', () => {
    show();
    expect(text('estate-sample')).toBe('Sample data');
    expect(text('estate-scan-info')).toContain('Last full scan finished 20 December 2026');
    expect(screen.getByTestId('estate-screen').textContent).toContain('template 0.3.0');
  });

  it('shows the three headline figures from the view', () => {
    show();
    const head = headlineOf(SAMPLE_ESTATE_VIEW);
    expect(text('estate-projects-scanned')).toContain(`${head.setAsideProjects} set aside or not assessed`);
    expect(within(screen.getByTestId('estate-projects-scanned')).getByText(String(head.projectsScanned))).toBeTruthy();
    expect(within(screen.getByTestId('estate-configurations')).getByText(String(head.configurations))).toBeTruthy();
    expect(text('estate-ready')).toContain(`${head.readyShare}%`);
    expect(text('estate-ready')).toContain(`${head.readyProjects} projects need no Jira change`);
  });

  it('lists all five classes, Not assessed included, with projects and configurations that add up', () => {
    show();
    const head = headlineOf(SAMPLE_ESTATE_VIEW);
    let projects = 0;
    let share = 0;
    for (const k of CLASS_ORDER) {
      const t = text(`estate-class-${k}`);
      const c = head.classes.find((x) => x.class === k)!;
      expect(t, k).toContain(`${c.projects} ${c.projects === 1 ? 'project' : 'projects'}`);
      expect(t, k).toContain(`${c.share}%`);
      projects += c.projects;
      share += c.share;
    }
    expect(screen.getByTestId('estate-class-not-assessed').textContent).toContain('Not assessed');
    expect(projects).toBe(SAMPLE_ESTATE_VIEW.projects.length);
    expect(share).toBe(100);
    // The bar's text says the same, and adds up too.
    const label = screen.getByTestId('estate-class-bar').getAttribute('aria-label')!;
    expect([...label.matchAll(/(\d+)%/g)].reduce((n, m) => n + Number(m[1]), 0)).toBe(100);
  });

  it('adds up in every silo row: the counts to the projects, the rounded shares to 100', () => {
    show();
    for (const s of siloRows(SAMPLE_ESTATE_VIEW)) {
      const id = s.silo.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      expect(num(text(`estate-silo-projects-${id}`))).toBe(s.projects);
      const cells = CLASS_ORDER.map((k) => text(`estate-silo-${id}-${k}`));
      expect(cells.reduce((n, c) => n + Number(/^(\d+)%/.exec(c)![1]), 0), s.silo).toBe(100);
      expect(cells.reduce((n, c) => n + Number(/(\d+) projects?$/.exec(c)![1]), 0), s.silo).toBe(s.projects);
    }
  });

  it('lists the configurations largest first, each with its projects and scores', () => {
    show();
    const rows = configRows(SAMPLE_ESTATE_VIEW);
    const ids = [...screen.getByTestId('estate-configs').querySelectorAll('[data-testid^="estate-config-id-"]')].map((e) => e.textContent);
    expect(ids).toEqual(rows.map((r) => r.shortId));
    const sizes = rows.map((r) => r.projects.length);
    expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
    const first = rows[0]!;
    expect(Number(screen.getByTestId(`estate-config-projects-${first.shortId}`).firstChild!.textContent)).toBe(first.projects.length);
    const score = first.scores.workflows;
    expect(text(`estate-score-${first.shortId}-workflows`)).toBe(score.kind === 'percent' ? String(score.value) : score.kind === 'none' ? 'None' : 'Not read');
  });

  it('shows the site warning for the duplicate field name above the results', () => {
    show();
    const w = screen.getByTestId('estate-warning');
    expect(w.getAttribute('data-code')).toBe('duplicate-field-name');
    expect(w.textContent).toContain('Deliverable ID');
    expect(screen.getByTestId('estate-warnings').compareDocumentPosition(screen.getByTestId('estate-headline')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lists projects that have no configuration or are set aside, with the reason', () => {
    show();
    const aside = screen.getByTestId('estate-set-aside');
    const counts = projectClassCounts(SAMPLE_ESTATE_VIEW);
    expect(aside.textContent).toMatch(/team-managed/i);
    const total = [...aside.querySelectorAll('tbody tr')].reduce((n, tr) => n + Number(tr.children[2]!.textContent), 0);
    expect(total).toBe(counts.incompatible + counts['not-assessed']);
  });

  it('says what is not scored and how counts are shown', () => {
    show();
    expect(text('estate-notes')).toContain('check them by hand');
    expect(text('estate-notes')).toContain('approximate');
  });
});

describe('Rescan now, Approve and Export gap report', () => {
  it('Rescan now and Approve are disabled in the static app, with their reasons in view', () => {
    show();
    const rescan = screen.getByTestId('estate-rescan');
    expect(rescan.getAttribute('aria-disabled')).toBe('true');
    expect(text('estate-server-note')).toContain(APPROVE_REASON);
    expect(RESCAN_REASON).toContain('needs the server');
    fireEvent.click(screen.getByTestId(`estate-config-open-${configRows(SAMPLE_ESTATE_VIEW).find((r) => r.suggestions.length > 0)!.shortId}`));
    const approve = screen.getAllByRole('button', { name: 'Approve' })[0]!;
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    const spy = vi.fn();
    approve.addEventListener('click', spy);
    fireEvent.click(approve);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('estate-notice')).toBeNull();
  });

  it('Export gap report gives the two files built by the pure functions, with a byte order mark', () => {
    const saved = vi.fn();
    show(SAMPLE_ESTATE_VIEW, { onDownload: saved });
    fireEvent.click(screen.getByTestId('estate-export'));
    expect(saved).toHaveBeenCalledTimes(1);
    const files = saved.mock.calls[0]![0] as Array<{ name: string; content: string }>;
    expect(files.map((f) => f.name)).toEqual(['gaps.csv', 'fix-backlog.csv']);
    for (const f of files) expect(f.content.startsWith(CSV_BOM)).toBe(true);
    expect(files).toEqual(exportFiles(SAMPLE_ESTATE_VIEW));
  });

  it('E34: a project named as a formula is exported with a leading apostrophe', () => {
    const view = clone();
    const gap = view.gaps.find((g) => g.fingerprint !== null)!;
    const config = view.configurations.find((c) => c.fingerprint === gap.fingerprint)!;
    const p = view.projects.find((x) => x.fingerprint === config.fingerprint && x.class === 'remediable')!;
    // First in key order, so its name starts the cell of names.
    p.key = 'AAAA';
    p.name = '=HYPERLINK("x")';
    const saved = vi.fn();
    show(view, { onDownload: saved });
    fireEvent.click(screen.getByTestId('estate-export'));
    const files = saved.mock.calls[0]![0] as Array<{ content: string }>;
    expect(files.some((f) => f.content.includes('"\'=HYPERLINK(""x"")'))).toBe(true);
  });

  it('Export gap report downloads real files in the browser (the Blob keeps the byte order mark)', async () => {
    const urls: Blob[] = [];
    const click = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => (urls.push(b), 'blob:x'), revokeObjectURL: () => {} }));
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(click);
    show();
    fireEvent.click(screen.getByTestId('estate-export'));
    expect(click).toHaveBeenCalledTimes(2);
    expect(urls).toHaveLength(2);
    const bytes = new Uint8Array(await urls[0]!.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    spy.mockRestore();
  });
});

describe('the detail panel of a configuration', () => {
  const open = (view: EstateView, short: string, props: Parameters<typeof show>[1] = {}) => {
    show(view, props);
    fireEvent.click(screen.getByTestId(`estate-config-open-${short}`));
    return screen.getByTestId('estate-detail');
  };

  it('opens on the next step button, and on a click on the row', () => {
    const row = configRows(SAMPLE_ESTATE_VIEW)[0]!;
    const detail = open(SAMPLE_ESTATE_VIEW, row.shortId);
    expect(text('estate-detail-title')).toBe(row.shortId);
    expect(detail).toBeTruthy();
    cleanup();
    show();
    fireEvent.click(screen.getByTestId(`estate-config-id-${row.shortId}`));
    expect(text('estate-detail-title')).toBe(row.shortId);
  });

  it('Remediable: shows all seven dimensions, the gaps with what to change, and the projects', () => {
    const row = configRows(SAMPLE_ESTATE_VIEW).find((r) => r.listedAs === 'remediable' && r.gaps.some((g) => g.kind !== 'absorbed'))!;
    const detail = open(SAMPLE_ESTATE_VIEW, row.shortId);
    const scores = within(detail).getByTestId('estate-detail-scores');
    for (const label of ['Issue types', 'Hierarchy', 'Fields', 'Workflows', 'Links', 'Screens', 'Usage']) expect(scores.textContent).toContain(label);
    expect(within(detail).getByTestId('estate-detail-gaps').querySelectorAll('li').length).toBe(row.gaps.length);
    expect(within(detail).getByTestId('estate-detail-gaps').textContent).toContain('Change:');
    expect(within(detail).getByTestId('estate-detail-projects').querySelectorAll('li').length).toBe(row.projects.length);
    expect(within(detail).queryByTestId('estate-detail-set-aside-only')).toBeNull();
  });

  it('Conformant: says there are no gaps', () => {
    const row = configRows(SAMPLE_ESTATE_VIEW).find((r) => r.class === 'conformant' && r.gaps.length === 0)!;
    const detail = open(SAMPLE_ESTATE_VIEW, row.shortId);
    expect(within(detail).getByTestId('estate-detail-gaps').textContent).toContain('None. Every item matches.');
    expect(text('estate-detail-class')).toBe('Conformant');
  });

  it('Mappable: shows its suggested map as Suggested, with its match kind, and Approve off', () => {
    const row = configRows(SAMPLE_ESTATE_VIEW).find((r) => r.class === 'mappable' && r.suggestions.length > 0)!;
    const detail = open(SAMPLE_ESTATE_VIEW, row.shortId);
    const maps = within(detail).getByTestId('estate-detail-maps');
    expect(maps.querySelector('[data-state="suggested"]')).not.toBeNull();
    expect(maps.textContent).toMatch(/Alias|Same words/);
    expect(within(maps).getAllByRole('button', { name: 'Approve' })[0]!.getAttribute('aria-disabled')).toBe('true');
  });

  it('a similar map is shown as "May be the same", counting only once approved', () => {
    const row = configRows(SAMPLE_ESTATE_VIEW).find((r) => r.suggestions.some((s) => s.match === 'similar'))!;
    const detail = open(SAMPLE_ESTATE_VIEW, row.shortId);
    expect(within(detail).getByTestId('estate-detail-maps').textContent).toContain('May be the same');
    expect(within(detail).getByTestId('estate-detail-maps').textContent).toContain('Counts only once a person approves it.');
  });

  it('an approved map is shown as Approved, with who approved it, and has no Approve button', () => {
    const view = clone();
    const s = view.suggestions.find((x) => x.match === 'alias')!;
    Object.assign(s, { state: 'approved', approvalId: 'a-1', approvedBy: 'Casey Fern', approvedAt: '2026-12-21 10:00:00+00' } satisfies Partial<ViewSuggestion>);
    const short = view.configurations.find((c) => c.fingerprint === s.fingerprint)!.shortId;
    const detail = open(view, short);
    const item = detail.querySelector('[data-state="approved"]')!;
    expect(item.textContent).toContain('Approved by Casey Fern');
    expect(within(item as HTMLElement).queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('Incompatible: shows its projects only, with the reason each is set aside', () => {
    const view = clone();
    const target = configRows(view).find((r) => r.projects.length >= 2)!;
    for (const p of view.projects) if (p.fingerprint === target.fingerprint) Object.assign(p, { class: 'incompatible', reasons: [{ code: 'stale', text: 'Nothing changed for more than a year.' }] });
    const detail = open(view, target.shortId);
    expect(text('estate-detail-class')).toBe('Incompatible');
    expect(within(detail).getByTestId('estate-detail-set-aside-only')).toBeTruthy();
    for (const id of ['estate-detail-scores', 'estate-detail-gaps', 'estate-detail-maps']) expect(within(detail).queryByTestId(id)).toBeNull();
    expect(within(detail).getByTestId('estate-detail-projects').querySelectorAll('li').length).toBeGreaterThanOrEqual(target.projects.length);
    expect(detail.textContent).toContain('Nothing changed for more than a year.');
    // The table row shows no scores for it either.
    cleanup();
    show(view);
    expect(screen.queryByTestId(`estate-score-${target.shortId}-fields`)).toBeNull();
  });

  it('a project that could not be assessed is listed as Not assessed, with the reason', () => {
    const view = clone();
    const p = view.projects.find((x) => x.class === 'conformant')!;
    Object.assign(p, { class: 'not-assessed', fingerprint: null, reasons: [{ code: 'not-read:workflows', text: 'The workflows could not be read.' }] });
    show(view);
    expect(screen.getByTestId('estate-set-aside').textContent).toContain('The workflows could not be read.');
    expect(screen.getByTestId('estate-set-aside').textContent).toContain('Not assessed');
    expect(text('estate-class-not-assessed')).toContain(`${projectClassCounts(view)['not-assessed']} project`);
  });

  it('a score that was not read, and one with nothing to score, are not shown as a number', () => {
    const view = clone();
    const c = view.configurations[0]!;
    c.dimensions.links = { total: null, items: null };
    c.dimensions.screens = { total: 0, items: 0 };
    show(view);
    expect(text(`estate-score-${c.shortId}-links`)).toBe('Not read');
    expect(text(`estate-score-${c.shortId}-screens`)).toBe('None');
  });

  it('shows a usage field that has not been counted as its own warning', () => {
    const view = clone();
    view.warnings.push({ code: 'usage-not-measured', text: 'The usage of "Deliverable ID" has not been counted in 2 projects.' });
    show(view);
    const warnings = screen.getAllByTestId('estate-warning');
    expect(warnings.at(-1)!.getAttribute('data-code')).toBe('usage-not-measured');
    expect(warnings.at(-1)!.textContent).toContain('Usage not measured');
  });

  it('says what a usage gap is in the detail panel', () => {
    const view = clone();
    const usage = view.gaps.find((g) => g.dimension === 'usage')!;
    const fp = view.projects.find((p) => p.id === usage.projectId)!.fingerprint!;
    const short = view.configurations.find((c) => c.fingerprint === fp)!.shortId;
    const detail = open(view, short);
    expect(within(detail).getByTestId('estate-score-detail-usage').textContent).toMatch(/with a gap/);
  });
});

describe('usage in the detail panel', () => {
  const openRow = (view: EstateView, pick: (r: ReturnType<typeof configRows>[number]) => boolean) => {
    const row = configRows(view).find(pick)!;
    show(view);
    fireEvent.click(screen.getByTestId(`estate-config-open-${row.shortId}`));
    return row;
  };

  it('a missing field is not measured: the panel says No gap only for the fields that were counted, and names the rest', () => {
    const row = openRow(SAMPLE_ESTATE_VIEW, (r) => r.gaps.some((g) => g.dimension === 'fields' && g.item === 'Deliverable ID' && g.kind === 'missing'));
    const usage = text('estate-score-detail-usage');
    expect(usage).toBe(`No gap in ${row.usage.measuredFields.length} of ${SAMPLE_ESTATE_VIEW.usageFields.length} fields`);
    expect(text('estate-usage-not-measured')).toContain('Deliverable ID');
  });

  it('a field made present only by an approved map has no count and is not measured (b5)', () => {
    const view = clone();
    const row = configRows(view).find((r) => r.class === 'conformant' && r.usage.notMeasured.length === 0)!;
    const ids = new Set(row.projects.map((p) => p.id));
    view.usage = view.usage.filter((u) => !(ids.has(u.projectId) && u.field === 'Deliverable ID'));
    openRow(view, (r) => r.fingerprint === row.fingerprint);
    expect(text('estate-usage-not-measured')).toContain('Deliverable ID');
    expect(text('estate-score-detail-usage')).not.toBe('No gap in 8 of 8 fields');
  });

  it('with no count at all, usage is Not measured', () => {
    const view = clone();
    view.usage = [];
    view.gaps = view.gaps.filter((g) => g.dimension !== 'usage');
    openRow(view, (r) => r.live > 0);
    expect(text('estate-score-detail-usage')).toBe('Not measured');
  });

  it('a configuration with every field counted and no gap says so', () => {
    const row = openRow(SAMPLE_ESTATE_VIEW, (r) => r.class === 'conformant' && r.usage.notMeasured.length === 0 && r.usage.lowProjects === 0);
    expect(text('estate-score-detail-usage')).toBe(`No gap in ${row.usage.measuredFields.length} of ${row.usage.measuredFields.length} fields`);
    expect(screen.queryByTestId('estate-usage-not-measured')).toBeNull();
  });
});

describe('the empty states', () => {
  it('an estate with no projects shows empty tables and zero counts, and the percentages stay zero', () => {
    const view = clone();
    Object.assign(view, { projects: [], configurations: [], gaps: [], targets: [], suggestions: [], warnings: [] });
    show(view);
    expect(screen.getByTestId('estate-configs').textContent).toContain('No configurations');
    expect(screen.getByTestId('estate-set-aside').textContent).toContain('Nothing is set aside');
    expect(screen.getByTestId('estate-class-bar').getAttribute('aria-label')).toContain('Conformant 0%');
    expect(screen.queryByTestId('estate-warnings')).toBeNull();
  });
});

describe('a rescan through a server', () => {
  it('shows a rejected rescan as an alert and does not reload', async () => {
    const rescan = vi.fn(async () => {
      throw new Error('Jira refused the scan.');
    });
    const reload = vi.fn();
    show(SAMPLE_ESTATE_VIEW, { actions: { rescan, reload } });
    fireEvent.click(screen.getByTestId('estate-rescan'));
    await waitFor(() => expect(screen.getByTestId('estate-notice').getAttribute('role')).toBe('alert'));
    expect(text('estate-notice')).toBe('Jira refused the scan.');
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('approval through a server (the build that has one)', () => {
  const mappable = () => configRows(SAMPLE_ESTATE_VIEW).find((r) => r.class === 'mappable' && r.suggestions.length > 0)!;
  const approveFirst = async (actions: EstateActions) => {
    show(SAMPLE_ESTATE_VIEW, { actions });
    fireEvent.click(screen.getByTestId(`estate-config-open-${mappable().shortId}`));
    fireEvent.click(screen.getAllByRole('button', { name: 'Approve' })[0]!);
  };

  it('enables Approve and Rescan and passes the suggestion with the scan shown', async () => {
    const approve = vi.fn(async (_s: ViewSuggestion, _runId: string | null) => undefined);
    const reload = vi.fn();
    show(SAMPLE_ESTATE_VIEW, { actions: { approve, reload, rescan: async () => undefined } });
    expect(screen.getByTestId('estate-rescan').getAttribute('aria-disabled')).toBeNull();
    cleanup();
    await approveFirst({ approve, reload, rescan: async () => undefined });
    await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
    expect(approve.mock.calls[0]![0]).toMatchObject({ itemKind: expect.any(String), candidate: expect.any(String) });
    expect(approve.mock.calls[0]![1]).toBe(SAMPLE_ESTATE_VIEW.runId);
    await waitFor(() => expect(reload).toHaveBeenCalled());
    expect(text('estate-notice')).toContain('The classes were worked out again.');
  });

  it('"not the scan shown": loads the page again and says a newer scan has finished', async () => {
    const approve = vi.fn(async (_s: ViewSuggestion, _runId: string | null) => {
      throw new Error('Scan abc is not the scan shown: a newer scan has finished. Reload the page and approve again.');
    });
    const reload = vi.fn();
    await approveFirst({ approve, reload });
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(text('estate-notice')).toContain('A newer scan has finished');
    expect(screen.getByTestId('estate-notice').getAttribute('role')).toBe('status');
  });

  it('another refusal is shown as it is, as an alert, and the page is not reloaded', async () => {
    const approve = vi.fn(async (_s: ViewSuggestion, _runId: string | null) => {
      throw new Error('An approval needs the name of a person.');
    });
    const reload = vi.fn();
    await approveFirst({ approve, reload });
    await waitFor(() => expect(screen.getByTestId('estate-notice').getAttribute('role')).toBe('alert'));
    expect(text('estate-notice')).toBe('An approval needs the name of a person.');
    expect(reload).not.toHaveBeenCalled();
  });
});
