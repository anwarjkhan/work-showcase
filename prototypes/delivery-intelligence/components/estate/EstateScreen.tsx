'use client';

import { Download, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SectionGate } from '@/components/sections/SectionGate';
import { Badge, Button, Card, DataTable, EmptyState, StatTile, cx, type Column } from '@/components/ui';
import { TONE } from '@/components/ui/status';
import { exportFiles } from '@/lib/estate/export';
import { SAMPLE_ESTATE_VIEW } from '@/lib/estate/stored-view';
import {
  CLASS_LABEL,
  CLASS_MEANING,
  CLASS_ORDER,
  TABLE_DIMENSIONS,
  DIMENSION_LABEL,
  configRows,
  gapSummary,
  headlineOf,
  isNotTheScanShown,
  scanTime,
  setAsideRows,
  siloRows,
  warningsOf,
  type ConfigRow,
  type EstateView,
  type SetAsideRow,
  type SiloRow,
  type ViewSuggestion,
} from '@/lib/estate/view';
import { ClassBadge, CLASS_BAR, ScoreBadge } from './badges';
import { ConfigDetail } from './ConfigDetail';
import { downloadFiles, type DownloadFile } from './download';

/** What only a server can do. The static app passes none, so those buttons are disabled with their reason. */
export interface EstateActions {
  rescan?: () => Promise<void>;
  /** Approves one suggested map on the scan shown. Rejects with the server's message. */
  approve?: (suggestion: ViewSuggestion, runId: string | null) => Promise<void>;
  /** Loads the view again, from the scan shown now. */
  reload?: () => Promise<void> | void;
}

export interface EstateScreenProps {
  view?: EstateView;
  actions?: EstateActions;
  /** Saves the two files. Defaults to the browser's download. */
  onDownload?: (files: DownloadFile[]) => void;
}

export const RESCAN_REASON = 'Rescanning needs the server and a Jira connection. This static app shows a stored sample scan.';
export const APPROVE_REASON = 'Approving a map needs the server and a named person. This static app shows a stored sample scan.';

/** Estate discovery: every Jira project&apos;s configuration against template 0.3.0 (work packet 08, section 10). */
export function EstateScreen({ view = SAMPLE_ESTATE_VIEW, actions, onDownload = downloadFiles }: EstateScreenProps) {
  return (
    <SectionGate id="estate">
      <EstateBody view={view} actions={actions} onDownload={onDownload} />
    </SectionGate>
  );
}

function EstateBody({ view, actions, onDownload }: Required<Pick<EstateScreenProps, 'view' | 'onDownload'>> & Pick<EstateScreenProps, 'actions'>) {
  const head = useMemo(() => headlineOf(view), [view]);
  const rows = useMemo(() => configRows(view), [view]);
  const silos = useMemo(() => siloRows(view), [view]);
  const aside = useMemo(() => setAsideRows(view), [view]);
  const warnings = useMemo(() => warningsOf(view), [view]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const open = rows.find((r) => r.fingerprint === openId) ?? null;
  const isSample = view.runId === null;

  const approve = actions?.approve;
  const onApprove = approve
    ? async (s: ViewSuggestion) => {
        setBusy(true);
        setNotice(null);
        try {
          await approve(s, view.runId);
          await actions?.reload?.();
          setNotice({ tone: 'info', text: `Approved “${s.candidate}” for ${s.templateItem}. The classes were worked out again.` });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          if (isNotTheScanShown(message)) {
            // A newer scan has finished: what is on the screen is out of date. Load the scan shown now, and say so.
            await actions?.reload?.();
            setNotice({ tone: 'info', text: 'A newer scan has finished, so the page was loaded again. Look at it again, then approve.' });
          } else setNotice({ tone: 'error', text: message });
        } finally {
          setBusy(false);
        }
      }
    : undefined;

  const rescan = async () => {
    if (!actions?.rescan) return;
    setRescanning(true);
    setNotice(null);
    try {
      await actions.rescan();
      await actions.reload?.();
    } catch (e) {
      setNotice({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setRescanning(false);
    }
  };

  const exportReport = () => onDownload(exportFiles(view));

  return (
    <div data-testid="estate-screen" className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-72 flex-1 text-sm text-fg-muted">
          Read-only scan of every Jira project&apos;s configuration against template {view.scan.templateVersion}. Each configuration is compared once, then every project that shares it is classed.
        </p>
        {isSample ? <Badge tone="neutral" data-testid="estate-sample">Sample data</Badge> : null}
        <span className="text-[12.5px] text-fg-muted" data-testid="estate-scan-info">
          Last {view.scan.kind} scan finished {scanTime(view.scan.finishedAt)}
        </span>
        <Button variant="secondary" icon={<Download />} onClick={exportReport} data-testid="estate-export">
          Export gap report
        </Button>
        <Button variant="primary" icon={<RefreshCw />} loading={rescanning} disabledReason={actions?.rescan ? undefined : RESCAN_REASON} onClick={() => void rescan()} data-testid="estate-rescan">
          Rescan now
        </Button>
      </div>
      {actions?.rescan && actions.approve ? null : (
        <p className="-mt-6 text-xs text-fg-muted" data-testid="estate-server-note">
          Rescan now and Approve need the server, so they are off here. {APPROVE_REASON}
        </p>
      )}

      {notice ? (
        <div role={notice.tone === 'error' ? 'alert' : 'status'} data-testid="estate-notice" className={cx('rounded-md border px-4 py-3 text-sm', notice.tone === 'error' ? TONE.red.pill : TONE.amber.pill)}>
          {notice.text}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <Card level={2} title="Site warnings" description="About the whole site. They change no class." data-testid="estate-warnings">
          <ul className="flex flex-col gap-3">
            {warnings.map((w, i) => (
              <li key={`${w.code}-${i}`} data-testid="estate-warning" data-code={w.code} className="flex flex-wrap items-start gap-2 text-sm text-fg">
                <Badge tone="amber" size="sm">{w.usageNotMeasured ? 'Usage not measured' : 'Site'}</Badge>
                <span className="min-w-0 flex-1">{w.text}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div data-testid="estate-headline" className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <StatTile label="Projects scanned" value={head.projectsScanned.toLocaleString('en-GB')} caption={`${head.setAsideProjects.toLocaleString('en-GB')} set aside or not assessed`} data-testid="estate-projects-scanned" />
        <StatTile label="Distinct configurations" value={head.configurations.toLocaleString('en-GB')} caption="The unit of remediation work" data-testid="estate-configurations" />
        <StatTile label="Ready or mappable" value={`${head.readyShare}%`} caption={`${head.readyProjects.toLocaleString('en-GB')} ${head.readyProjects === 1 ? 'project needs' : 'projects need'} no Jira change`} data-testid="estate-ready" />
      </div>

      <Card level={2} title="Projects by class" data-testid="estate-classes">
        <div className="flex flex-col gap-4">
          <div
            role="img"
            data-testid="estate-class-bar"
            aria-label={head.classes.map((c) => `${CLASS_LABEL[c.class]} ${c.share}%`).join(', ')}
            className="flex h-3.5 gap-0.5 overflow-hidden rounded-pill"
          >
            {head.classes.filter((c) => c.projects > 0).map((c) => (
              <span key={c.class} title={CLASS_LABEL[c.class]} style={{ width: `${c.exactShare}%` }} className={CLASS_BAR[c.class]} />
            ))}
          </div>
          <div data-testid="estate-class-legend" className="flex flex-wrap gap-x-6 gap-y-3">
            {head.classes.map((c) => (
              <div key={c.class} data-testid={`estate-class-${c.class}`} className="flex min-w-36 flex-1 flex-col gap-0.5" title={CLASS_MEANING[c.class]}>
                <span className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                  <span aria-hidden className={cx('size-2.5 rounded-xs', CLASS_BAR[c.class])} />
                  {CLASS_LABEL[c.class]}
                  <span className="font-normal text-fg-muted tabular-nums">{c.share}%</span>
                </span>
                <span className="text-[12.5px] text-fg-muted tabular-nums">
                  {c.projects.toLocaleString('en-GB')} {c.projects === 1 ? 'project' : 'projects'} · {c.configurations.toLocaleString('en-GB')} {c.configurations === 1 ? 'configuration' : 'configurations'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card level={2} title="Configurations, largest first" description="Scores out of 100 per dimension. Select a row for the detail." padding="none" data-testid="estate-configs">
        <ConfigTable rows={rows} selectedId={openId} onOpen={setOpenId} />
      </Card>

      <Card level={2} title="Conformance by silo" description="Share of each silo's projects, with the number beside it." padding="none" data-testid="estate-silos">
        <SiloTable rows={silos} />
      </Card>

      <Card level={2} title="Set aside and not assessed" description="Projects with no comparable configuration, or set aside by a rule about the project." padding="none" data-testid="estate-set-aside">
        <SetAsideTable rows={aside} />
      </Card>

      <p className="text-xs text-fg-muted" data-testid="estate-notes">
        Automations, validators and conditions are not scored: check them by hand. Usage counts come from Jira&apos;s approximate count and never change a class. Percentages are rounded so that the shares beside the counts add up to 100.
      </p>

      {open ? <ConfigDetail row={open} view={view} onClose={() => setOpenId(null)} onApprove={onApprove} approveReason={onApprove ? undefined : APPROVE_REASON} busy={busy} /> : null}
    </div>
  );
}

function ConfigTable({ rows, selectedId, onOpen }: { rows: ConfigRow[]; selectedId: string | null; onOpen: (fingerprint: string) => void }) {
  const columns: Column<ConfigRow>[] = [
    { id: 'config', header: 'Config', accessor: (r) => r.shortId, minWidth: 104, cell: (r) => <span className="font-mono text-xs font-semibold" data-testid={`estate-config-id-${r.shortId}`}>{r.shortId}</span> },
    {
      id: 'projects',
      header: 'Projects',
      accessor: (r) => r.projects.length,
      numeric: true,
      minWidth: 96,
      cell: (r) => (
        <span data-testid={`estate-config-projects-${r.shortId}`}>
          {r.projects.length}
          {r.setAside > 0 ? <span className="block text-[11px] text-fg-muted">{r.setAside} set aside</span> : null}
        </span>
      ),
    },
    { id: 'class', header: 'Class', accessor: (r) => r.listedAs, minWidth: 120, cell: (r) => <ClassBadge cls={r.listedAs} testId={`estate-config-class-${r.shortId}`} /> },
    ...TABLE_DIMENSIONS.map(
      (d): Column<ConfigRow> => ({
        id: d,
        header: DIMENSION_LABEL[d],
        accessor: (r) => (r.listedAs === 'incompatible' ? null : r.scores[d].kind === 'percent' ? r.scores[d].value : null),
        minWidth: 84,
        cell: (r) => (r.listedAs === 'incompatible' ? <span className="text-fg-subtle">–</span> : <ScoreBadge score={r.scores[d]} testId={`estate-score-${r.shortId}-${d}`} />),
      }),
    ),
    {
      id: 'gap',
      header: 'Biggest gap',
      minWidth: 220,
      sortable: false,
      cell: (r) => (r.listedAs === 'incompatible' ? <span className="text-fg-muted">Every project is set aside</span> : r.biggestGap ? gapSummary(r.biggestGap) : 'None'),
    },
    {
      id: 'next',
      header: 'Next step',
      minWidth: 220,
      sortable: false,
      cell: (r) => (
        <button type="button" onClick={() => onOpen(r.fingerprint)} data-testid={`estate-config-open-${r.shortId}`} className="text-left font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-focus">
          {r.nextStep}
        </button>
      ),
    },
  ];
  return <DataTable ariaLabel="Configurations" columns={columns} rows={rows} getRowId={(r) => r.fingerprint} onRowClick={(r) => onOpen(r.fingerprint)} selectedId={selectedId} empty={<EmptyState variant="inline" title="No configurations" description="The scan found no project with a configuration to compare." />} />;
}

function SiloTable({ rows }: { rows: SiloRow[] }) {
  const columns: Column<SiloRow>[] = [
    { id: 'silo', header: 'Silo', accessor: (r) => r.silo, minWidth: 180, cell: (r) => <span className="font-semibold">{r.silo}</span> },
    { id: 'projects', header: 'Projects', accessor: (r) => r.projects, numeric: true, minWidth: 90, cell: (r) => <span data-testid={`estate-silo-projects-${r.silo.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>{r.projects}</span> },
    ...CLASS_ORDER.map(
      (k): Column<SiloRow> => ({
        id: k,
        header: CLASS_LABEL[k],
        accessor: (r) => r.shares[k],
        numeric: true,
        minWidth: 108,
        cell: (r) => (
          <span data-testid={`estate-silo-${r.silo.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${k}`}>
            {r.shares[k]}%<span className="block text-[11px] text-fg-muted">{r.counts[k]} {r.counts[k] === 1 ? 'project' : 'projects'}</span>
          </span>
        ),
      }),
    ),
  ];
  return <DataTable ariaLabel="Conformance by silo" columns={columns} rows={rows} getRowId={(r) => r.silo} empty={<EmptyState variant="inline" title="No projects" />} />;
}

function SetAsideTable({ rows }: { rows: SetAsideRow[] }) {
  const columns: Column<SetAsideRow>[] = [
    { id: 'class', header: 'Class', accessor: (r) => r.class, minWidth: 130, cell: (r) => <ClassBadge cls={r.class} /> },
    { id: 'reason', header: 'Reason', accessor: (r) => r.reason, minWidth: 320, cell: (r) => r.reason },
    { id: 'count', header: 'Projects', accessor: (r) => r.projects.length, numeric: true, minWidth: 90 },
    { id: 'keys', header: 'Keys', minWidth: 240, sortable: false, cell: (r) => <span className="font-mono text-xs">{r.projects.map((p) => p.key).join(', ')}</span> },
  ];
  return <DataTable ariaLabel="Projects set aside or not assessed" columns={columns} rows={rows} getRowId={(r) => `${r.class}|${r.reason}`} empty={<EmptyState variant="inline" title="Nothing is set aside" description="Every project was compared." />} />;
}
