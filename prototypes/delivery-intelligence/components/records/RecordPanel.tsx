'use client';

/**
 * Record panel: click a key (Epic, story-level item, sub-task, outcome) to see the
 * record's fields as its source system holds them. Authorised people (the
 * deliverable's Core Four and its delivery lead) also see an edit mode. A visual
 * stub: edits are kept only in this panel, are thrown away on close or send, and
 * never change the store, so no figure in the app moves.
 *
 *   <RecordPanelProvider>…<RecordKey to={{ kind: 'work-item', id: 'CCR-142' }} />…</RecordPanelProvider>
 *
 * Deep link: `#record=CCR-142` (Jira key) or `#record=OC-1001-2` (outcome ref).
 */
import { ArrowRight, Ban, CircleAlert, Lock, Pencil, Send, ShieldCheck, Undo2 } from 'lucide-react';
import { SectionLink } from '@/components/sections/SectionLink';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { Badge, Button, Drawer, SeverityBadge, cx } from '@/components/ui';
import { FOCUS_RING } from '@/components/ui/cx';
import { canEditRecord, editorsOf, grantLabel, type RecordPanelRef } from '@/lib/config/permissions';
import { PRESENTER_PERSON_ID } from '@/lib/config/story';
import { hrefs } from '@/lib/config/routes';
import { terms } from '@/lib/config/terminology';
import { useActingAs, useDemoActions, useEngineResult, usePortfolioData, usePortfolioIndex } from '@/lib/store';
import type { PortfolioIndex } from '@/lib/store/indexes';
import type { Finding, PortfolioData } from '@/lib/types';
import { subscribeHash } from '@/lib/nav/hash';
import { diffDraft, findingsFor, refFromHash, resolveRecord, RULE_FIELDS, valuesOf, type FieldChange, type FieldValues, type ResolvedRecord } from './model';
import { FieldInput, FieldValue, fieldText } from './RecordFields';

const t = terms.recordPanel;

type Mode = 'view' | 'edit' | 'review' | 'sent';

interface PanelContextValue {
  open: (ref: RecordPanelRef) => void;
}
const PanelContext = createContext<PanelContextValue | null>(null);

/** Opens the record panel. A no-op outside a `RecordPanelProvider`. */
export function useOpenRecordPanel(): (ref: RecordPanelRef) => void {
  return useContext(PanelContext)?.open ?? noop;
}
const noop = () => {};

export function RecordPanelProvider({ children }: { children: ReactNode }) {
  const data = usePortfolioData();
  const [ref, setRef] = useState<RecordPanelRef | null>(null);
  const value = useMemo<PanelContextValue>(() => ({ open: setRef }), []);

  // Deep link on arrival and on hash changes.
  useEffect(() => {
    const read = () => {
      const r = refFromHash(window.location.hash, data);
      if (r) setRef(r);
    };
    read();
    return subscribeHash(read);
    // Only on mount: later data changes must not reopen a closed panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <PanelContext.Provider value={value}>
      {children}
      <PanelDrawer panelRef={ref} onOpen={setRef} onClose={() => setRef(null)} />
    </PanelContext.Provider>
  );
}

function PanelDrawer({ panelRef, onOpen, onClose }: { panelRef: RecordPanelRef | null; onOpen: (r: RecordPanelRef) => void; onClose: () => void }) {
  const data = usePortfolioData();
  const idx = usePortfolioIndex();
  const results = useEngineResult();
  const actingAs = useActingAs();
  const [mode, setMode] = useState<Mode>('view');
  const [draft, setDraft] = useState<FieldValues>({});
  const [sentChanges, setSentChanges] = useState<FieldChange[]>([]);

  const resolved = useMemo(() => (panelRef ? resolveRecord(data, panelRef) : null), [data, panelRef]);
  const original = useMemo(() => (resolved ? valuesOf(resolved) : {}), [resolved]);
  const decision = useMemo(() => (panelRef ? canEditRecord(data, actingAs, panelRef) : null), [data, actingAs, panelRef]);
  const changes = useMemo(() => (resolved ? diffDraft(resolved.fields, original, draft) : []), [resolved, original, draft]);
  const findings = useMemo(() => (panelRef ? findingsFor(results.findings, panelRef) : []), [results.findings, panelRef]);

  // A new record (or closing) always starts in view mode with nothing kept.
  const key = panelRef ? `${panelRef.kind}:${panelRef.id}` : '';
  const [shownKey, setShownKey] = useState(key);
  if (key !== shownKey) {
    setShownKey(key);
    setMode('view');
    setDraft({});
    setSentChanges([]);
  }
  // Losing the right to edit (persona switched) drops back to view and discards the draft.
  if (decision && !decision.allowed && (mode === 'edit' || mode === 'review')) {
    setMode('view');
    setDraft({});
  }

  const startEdit = () => {
    setDraft(original);
    setMode('edit');
  };
  const send = () => {
    setSentChanges(changes);
    setDraft({});
    setMode('sent');
  };
  const sourceName = resolved ? terms.systems[resolved.source] : '';

  const footer = !resolved ? null : mode === 'view' ? (
    decision?.allowed ? (
      <Button variant="primary" icon={<Pencil className="size-4" />} onClick={startEdit} data-testid="record-edit">
        {`${t.editIn} ${sourceName}`}
      </Button>
    ) : null
  ) : mode === 'edit' ? (
    <>
      <Button variant="ghost" onClick={() => setMode('view')} data-testid="record-cancel">
        {t.cancel}
      </Button>
      <Button variant="primary" icon={<ArrowRight className="size-4" />} onClick={() => setMode('review')} data-testid="record-review">
        {`${t.review}${changes.length ? ` (${changes.length})` : ''}`}
      </Button>
    </>
  ) : mode === 'review' ? (
    <>
      <Button variant="ghost" icon={<Undo2 className="size-4" />} onClick={() => setMode('edit')} data-testid="record-back">
        {t.backToEdit}
      </Button>
      <Button variant="primary" icon={<Send className="size-4" />} onClick={send} disabled={changes.length === 0} data-testid="record-send">
        {`${t.sendTo} ${sourceName}`}
      </Button>
    </>
  ) : (
    <Button variant="primary" onClick={onClose} data-testid="record-close">
      {t.close}
    </Button>
  );

  return (
    <Drawer
      open={panelRef !== null}
      onClose={onClose}
      width="lg"
      eyebrow={resolved ? `${resolved.typeLabel} · ${resolved.displayKey}` : undefined}
      title={resolved ? resolved.title : panelRef ? t.notFound : ''}
      footer={footer}
    >
      {resolved && decision ? (
        <div className="flex flex-col gap-5" data-testid="record-panel" data-record-key={resolved.displayKey} data-mode={mode}>
          <SourceBanner r={resolved} />
          <AccessLine r={resolved} decision={decision} idx={idx} actingAs={actingAs} />
          {mode !== 'view' ? <Guidance /> : null}
          {mode === 'view' ? <ViewBody r={resolved} values={original} findings={findings} idx={idx} onOpen={onOpen} /> : null}
          {mode === 'edit' ? <EditBody r={resolved} draft={draft} findings={findings} data={data} idx={idx} onChange={(p) => setDraft((d) => ({ ...d, ...p }))} /> : null}
          {mode === 'review' ? <ReviewBody r={resolved} changes={changes} values={draft} original={original} idx={idx} /> : null}
          {mode === 'sent' ? <SentBody r={resolved} changes={sentChanges} original={original} idx={idx} /> : null}
        </div>
      ) : panelRef ? (
        <p className="text-[13px] text-fg-muted">{t.notFound}</p>
      ) : null}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- Header blocks */

/** Names the system of record plainly, in the same colours as the hierarchy boundary. */
function SourceBanner({ r }: { r: ResolvedRecord }) {
  const jira = r.source === 'work-tracker';
  const d = r.deliverable;
  const data = usePortfolioData();
  const ir = d ? data.investmentRequests.find((x) => x.id === d.investmentRequestId) : undefined;
  const portfolio = ir ? data.portfolios.find((x) => x.id === ir.portfolioId) : undefined;
  return (
    <div
      data-testid="record-source"
      data-source={r.source}
      className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line bg-surface-2 py-2 pr-3 pl-3', jira ? 'border-l-[3px] border-l-chart-2' : 'border-l-[3px] border-l-accent')}
    >
      <span className="text-[13px] text-fg">
        <span className="text-fg-muted">{t.source}:</span> <span className="font-semibold text-title">{terms.systems[r.source]}</span>
        <span className="text-fg-muted">{` · ${t.sourceOfRecord} for this ${r.typeLabel.toLowerCase()}`}</span>
      </span>
      <span className="font-mono text-[12px] text-fg-muted">{r.displayKey}</span>
      {d ? (
        <span className="ml-auto inline-flex items-center gap-2 text-[12px]">
          {portfolio ? (
            <span className="text-fg-muted" data-testid="record-portfolio">
              {portfolio.name} ›
            </span>
          ) : null}
          <SectionLink href={hrefs.deliverable(d.id)} className={cx('rounded-sm font-mono text-accent hover:underline', FOCUS_RING)}>
            {d.ref}
          </SectionLink>
        </span>
      ) : null}
    </div>
  );
}

/** Who is viewing, whether they may edit, and a quick switch to someone who can. */
function AccessLine({ r, decision, idx, actingAs }: { r: ResolvedRecord; decision: NonNullable<ReturnType<typeof canEditRecord>>; idx: PortfolioIndex; actingAs: string }) {
  const actions = useDemoActions();
  const selectId = useId();
  const list = r.deliverable ? editorsOf(r.deliverable).map((e) => ({ id: e.personId, note: grantLabel(e.grant) })) : [];
  for (const id of [PRESENTER_PERSON_ID, actingAs]) if (!list.some((x) => x.id === id)) list.push({ id, note: '' });
  const options = list.filter((x) => idx.people.has(x.id));

  return (
    <div className="flex flex-col gap-1.5" data-testid="record-access" data-can-edit={decision.allowed}>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={selectId} className="text-xs text-fg-muted">
          {t.viewingAs}
        </label>
        <select
          id={selectId}
          data-testid="record-viewing-as"
          value={actingAs}
          onChange={(e) => actions.setActingAs(e.target.value)}
          className={cx('h-7 max-w-[320px] rounded-md border border-line-strong bg-surface px-2 text-xs text-fg', FOCUS_RING)}
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {idx.people.get(o.id)?.name}
              {o.note ? ` · ${o.note}` : ''}
            </option>
          ))}
        </select>
        {decision.allowed ? (
          <Badge size="sm" tone="green" icon={<ShieldCheck />}>
            {t.canEdit}
          </Badge>
        ) : (
          <Badge size="sm" icon={<Lock />}>
            {t.viewOnly}
          </Badge>
        )}
      </div>
      <p className="text-xs text-fg-muted" data-testid="record-access-reason">
        {decision.reason}
      </p>
    </div>
  );
}

/** Always shown in edit, review and sent states, whatever the labels toggle says. */
function Guidance() {
  return (
    <p data-testid="record-guidance" role="note" className="flex items-start gap-2 rounded-md border border-status-amber-line bg-status-amber-soft px-3 py-2 text-[12.5px] text-status-amber-fg">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{t.guidance}</span>
    </p>
  );
}

/* ---------------------------------------------------------------- Bodies */

function flaggedFields(findings: Finding[]): Map<string, Finding[]> {
  const m = new Map<string, Finding[]>();
  for (const f of findings) for (const k of RULE_FIELDS[f.ruleId] ?? []) m.set(k, [...(m.get(k) ?? []), f]);
  return m;
}

function FieldFlag({ list }: { list: Finding[] | undefined }) {
  if (!list?.length) return null;
  return (
    <span className="ml-1.5 inline-flex items-center gap-1 font-mono text-[10.5px] text-status-amber-fg" title={list.map((f) => f.message).join(' ')}>
      <CircleAlert aria-hidden className="size-3" />
      {list.map((f) => f.ruleId).join(' ')}
    </span>
  );
}

function ViewBody({ r, values, findings, idx, onOpen }: { r: ResolvedRecord; values: FieldValues; findings: Finding[]; idx: PortfolioIndex; onOpen: (ref: RecordPanelRef) => void }) {
  const flags = flaggedFields(findings);
  return (
    <>
      <section data-testid="record-fields-section" className="flex flex-col gap-2.5">
        <h3 className="di-eyebrow">{t.fields}</h3>
        <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-3" data-testid="record-fields">
          {r.fields.map((f) => (
            <div key={f.key} className={cx('min-w-0', f.input === 'textarea' && 'col-span-2')} data-field={f.key}>
              <dt className="di-eyebrow mb-1 flex items-center">
                {f.label}
                <FieldFlag list={flags.get(f.key)} />
              </dt>
              <dd className="m-0 text-[13px] text-fg">
                {f.input === 'readonly-key' && values[f.key] ? (
                  <KeyLink id={String(values[f.key])} onOpen={onOpen} />
                ) : (
                  <FieldValue field={f} values={values} idx={idx} />
                )}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <Related r={r} idx={idx} onOpen={onOpen} />
      <section data-testid="record-findings-section" className="flex flex-col gap-2">
        <h3 className="di-eyebrow">{t.findings}</h3>
        {findings.length === 0 ? (
          <p className="text-[13px] text-fg-muted">{t.noFindings}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0" data-testid="record-findings">
            {findings.map((f) => (
              <li key={f.id} className="flex items-start gap-2 text-[13px]">
                <SeverityBadge severity={f.severity} size="sm" />
                <span className="font-mono text-xs text-fg-muted">{f.ruleId}</span>
                <span className="text-fg">{f.message}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function KeyLink({ id, onOpen }: { id: string; onOpen: (ref: RecordPanelRef) => void }) {
  return (
    <button type="button" onClick={() => onOpen({ kind: 'work-item', id })} className={cx('rounded-sm font-mono text-[12.5px] text-accent hover:underline', FOCUS_RING)}>
      {id}
    </button>
  );
}

function Related({ r, idx, onOpen }: { r: ResolvedRecord; idx: PortfolioIndex; onOpen: (ref: RecordPanelRef) => void }) {
  let rows: { ref: RecordPanelRef; key: string; label: string; meta: string }[] = [];
  let heading = t.related;
  if (r.item.kind === 'outcome') {
    const o = r.item.record;
    const crit = idx.criteriaByOutcome.get(o.id) ?? [];
    const stories = r.deliverable ? r.deliverable.epicKeys.flatMap((k) => idx.workItemsByEpic.get(k) ?? []).filter((w) => w.outcomeId === o.id) : [];
    rows = stories.map((w) => ({ ref: { kind: 'work-item', id: w.key }, key: w.key, label: w.summary, meta: w.status }));
    heading = `${terms.systems['work-tracker']} items carrying this ${terms.hierarchy.outcomeIdField} (${stories.length})`;
    return (
      <>
        <section data-testid="record-acceptances-section" className="flex flex-col gap-2">
          <h3 className="di-eyebrow">Acceptances ({crit.length})</h3>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {crit.map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-[13px]">
                <Badge size="sm" tone={c.state === 'accepted' ? 'green' : c.state === 'rejected' ? 'red' : 'neutral'} icon={c.state === 'rejected' ? <Ban /> : undefined}>
                  {terms.criterionStates[c.state]}
                </Badge>
                <span className="text-fg-muted">{c.text}</span>
              </li>
            ))}
          </ul>
        </section>
        <RelatedList heading={heading} rows={rows} onOpen={onOpen} />
      </>
    );
  }
  const w = r.item.record;
  if (r.level === 'epic') {
    const children = idx.workItemsByEpic.get(w.key) ?? [];
    rows = children.map((c) => ({ ref: { kind: 'work-item', id: c.key }, key: c.key, label: c.summary, meta: c.status }));
    heading = `Items in this ${terms.hierarchy.epic} (${children.length})`;
  } else {
    const outcome = w.outcomeId ? idx.outcomes.get(w.outcomeId) : undefined;
    const subs = [...idx.workItems.values()].filter((x) => x.parentKey === w.key && x.type === 'sub-task');
    if (outcome) rows.push({ ref: { kind: 'outcome', id: outcome.id }, key: outcome.ref, label: outcome.title, meta: `${terms.hierarchy.outcome} · ${terms.systems['portfolio-system']}` });
    rows.push(...subs.map((s) => ({ ref: { kind: 'work-item' as const, id: s.key }, key: s.key, label: s.summary, meta: `${terms.hierarchy.subTask} · ${s.status}` })));
  }
  return <RelatedList heading={heading} rows={rows} onOpen={onOpen} />;
}

function RelatedList({ heading, rows, onOpen }: { heading: string; rows: { ref: RecordPanelRef; key: string; label: string; meta: string }[]; onOpen: (ref: RecordPanelRef) => void }) {
  if (rows.length === 0) return null;
  const shown = rows.slice(0, 12);
  return (
    <section data-testid="record-related-section" className="flex flex-col gap-2">
      <h3 className="di-eyebrow">{heading}</h3>
      <ul className="m-0 flex list-none flex-col p-0" data-testid="record-related">
        {shown.map((x) => (
          <li key={x.key} className="flex items-center gap-2 border-b border-line/70 py-1.5 text-[13px] last:border-b-0">
            <button type="button" onClick={() => onOpen(x.ref)} className={cx('shrink-0 rounded-sm font-mono text-[12px] text-accent hover:underline', FOCUS_RING)}>
              {x.key}
            </button>
            <span className="min-w-0 flex-1 truncate text-fg">{x.label}</span>
            <span className="shrink-0 text-[11.5px] text-fg-muted">{x.meta}</span>
          </li>
        ))}
      </ul>
      {rows.length > shown.length ? <p className="text-xs text-fg-muted">and {rows.length - shown.length} more</p> : null}
    </section>
  );
}

function EditBody({ r, draft, findings, data, idx, onChange }: { r: ResolvedRecord; draft: FieldValues; findings: Finding[]; data: PortfolioData; idx: PortfolioIndex; onChange: (p: FieldValues) => void }) {
  const base = useId();
  const flags = flaggedFields(findings);
  return (
    <section className="flex flex-col gap-3" data-testid="record-form">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="di-eyebrow">{t.fields}</h3>
        <span className="text-[11px] text-fg-subtle">{t.fieldIdsPlaceholder}</span>
      </div>
      <div className="grid grid-cols-2 gap-x-5 gap-y-3.5">
        {r.fields.map((f) => {
          const id = `${base}-${f.key}`;
          return (
            <div key={f.key} className={cx('flex min-w-0 flex-col gap-1', (f.input === 'textarea' || f.input === 'text') && 'col-span-2')} data-field={f.key}>
              <label htmlFor={f.editable ? id : undefined} className="flex items-center text-xs font-medium text-fg">
                {f.label}
                <FieldFlag list={flags.get(f.key)} />
                <span className="ml-auto font-mono text-[10.5px] font-normal text-fg-subtle">{f.sourceField}</span>
              </label>
              {f.editable ? (
                <FieldInput id={id} field={f} values={draft} data={data} idx={idx} record={r.item.record} onChange={onChange} />
              ) : (
                <div className="flex min-h-8 flex-col justify-center text-[13px] text-fg-muted">
                  <span>{fieldText(f, draft[f.key], draft, idx)}</span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-fg-subtle">
                    <Lock aria-hidden className="size-3" />
                    {f.lockedReason ?? t.lockedHint}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ChangeTable({ changes, after, original, idx }: { changes: FieldChange[]; after: FieldValues; original: FieldValues; idx: PortfolioIndex }) {
  return (
    <table className="w-full border-collapse text-[13px]" data-testid="record-changes">
      <thead>
        <tr className="text-left text-[11px] tracking-wide text-fg-subtle uppercase">
          <th className="py-1.5 pr-3 font-semibold">Field</th>
          <th className="py-1.5 pr-3 font-semibold">Now</th>
          <th className="py-1.5 font-semibold">Change to</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.field.key} className="border-t border-line align-top">
            <td className="py-2 pr-3 font-medium text-fg">
              {c.field.label}
              <div className="font-mono text-[10.5px] font-normal text-fg-subtle">{c.field.sourceField}</div>
            </td>
            <td className="py-2 pr-3 text-fg-muted">{fieldText(c.field, c.before, original, idx)}</td>
            <td className="py-2 font-medium text-fg">{fieldText(c.field, c.after, after, idx)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReviewBody({ r, changes, values, original, idx }: { r: ResolvedRecord; changes: FieldChange[]; values: FieldValues; original: FieldValues; idx: PortfolioIndex }) {
  return (
    <section data-testid="record-changes-section" className="flex flex-col gap-2.5">
      <h3 className="di-eyebrow">
        {t.changesHeading} · {terms.systems[r.source]} {r.displayKey}
      </h3>
      {changes.length === 0 ? <p className="text-[13px] text-fg-muted">{t.noChanges}</p> : <ChangeTable changes={changes} after={values} original={original} idx={idx} />}
    </section>
  );
}

function SentBody({ r, changes, original, idx }: { r: ResolvedRecord; changes: FieldChange[]; original: FieldValues; idx: PortfolioIndex }) {
  const after = useMemo(() => Object.fromEntries(changes.map((c) => [c.field.key, c.after])) as FieldValues, [changes]);
  return (
    <section className="flex flex-col gap-3" data-testid="record-not-sent" role="status">
      <div className="rounded-lg border border-line-strong bg-surface-2 p-4">
        <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold text-title">
          <Ban aria-hidden className="size-4 text-fg-muted" />
          {t.notSentTitle}
        </h3>
        <p className="mt-2 text-[13px] text-fg">
          Nothing was sent to {terms.systems[r.source]}. {t.notSentDiscarded}
        </p>
        <p className="mt-1.5 text-[13px] text-fg-muted">{t.notSentInFirm}</p>
      </div>
      {changes.length ? (
        <div className="opacity-80">
          <h4 className="di-eyebrow mb-1.5">
            What would have been sent to {terms.systems[r.source]} {r.displayKey}
          </h4>
          <ChangeTable changes={changes} after={{ ...original, ...after }} original={original} idx={idx} />
        </div>
      ) : null}
    </section>
  );
}

/* ---------------------------------------------------------------- Entry point */

/**
 * A key that opens the record panel: `<RecordKey to={{ kind: 'work-item', id: w.key }} />`.
 * In a tree or grid with its own keyboard model, pass `tabIndex={-1}` and offer a shortcut;
 * `stopPropagation` keeps a click from also toggling the row.
 */
export function RecordKey({ to, label, className, tabIndex }: { to: RecordPanelRef; label: string; className?: string; tabIndex?: number }) {
  const open = useOpenRecordPanel();
  const onClick = useCallback(
    (e: MouseEvent) => {
      e.stopPropagation();
      open(to);
    },
    [open, to],
  );
  return (
    <button
      type="button"
      data-record-key={label}
      tabIndex={tabIndex}
      onClick={onClick}
      title={`${t.openHint} ${label}`}
      aria-label={`${t.openHint} ${label}`}
      className={cx('rounded-sm font-mono text-[12px] text-accent underline-offset-2 hover:underline', FOCUS_RING, className)}
    >
      {label}
    </button>
  );
}
