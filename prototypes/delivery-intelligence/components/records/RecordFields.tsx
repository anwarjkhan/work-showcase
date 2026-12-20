'use client';

/** Field values (read) and inputs (edit) for the record panel. Text forms feed the change review. */
import type { ReactNode } from 'react';
import { Avatar, cx } from '@/components/ui';
import { FOCUS_RING } from '@/components/ui/cx';
import { formatDate } from '@/lib/config/clock';
import type { RecordField } from '@/lib/config/record-fields';
import { terms } from '@/lib/config/terminology';
import type { PortfolioIndex } from '@/lib/store/indexes';
import type { Outcome, PortfolioData, RiskTier, WorkItem } from '@/lib/types';
import { statusOptions, type FieldValues } from './model';

export const INPUT = cx(
  'h-8 w-full min-w-0 rounded-md border border-line-strong bg-surface px-2 text-[13px] text-fg transition-colors hover:border-accent-line',
  FOCUS_RING,
);

const RISK_TIERS: RiskTier[] = ['T1', 'T2', 'T3', 'T4'];
const REPORTED: NonNullable<Outcome['reportedStatus']>[] = ['on-track', 'at-risk', 'off-track', 'complete'];

const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/** Plain-text value, used in the change review and as accessible text. */
export function fieldText(field: RecordField, value: unknown, values: FieldValues, idx: PortfolioIndex): string {
  if (field.input === 'risk-tier' && empty(value)) return 'Inherits the deliverable’s tier';
  if (empty(value)) return 'Not set';
  switch (field.input) {
    case 'person':
      return idx.people.get(String(value))?.name ?? String(value);
    case 'assignee': {
      if (values.assigneeType === 'agent') return `${idx.agentIdentities.get(String(value))?.handle ?? String(value)} (agent)`;
      return idx.people.get(String(value))?.name ?? String(value);
    }
    case 'outcome': {
      const o = idx.outcomes.get(String(value));
      return o ? `${o.ref} ${o.title}` : `${String(value)} (not found)`;
    }
    case 'sprint':
      return idx.sprints.get(String(value))?.name ?? String(value);
    case 'date':
    case 'readonly-datetime':
      return formatDate(String(value).slice(0, 10));
    case 'risk-tier':
      return terms.riskTiers[value as RiskTier];
    case 'labels':
      return (value as string[]).join(', ');
    case 'reported-status':
      return terms.outcomeStatus[value as NonNullable<Outcome['reportedStatus']>];
    case 'deliverable-id': {
      const d = idx.deliverables.get(String(value));
      return d ? d.ref : `${String(value)} (not found)`;
    }
    default:
      return String(value);
  }
}

/** Value as shown in the read view, with avatars for people. */
export function FieldValue({ field, values, idx }: { field: RecordField; values: FieldValues; idx: PortfolioIndex }) {
  const value = values[field.key];
  const text = fieldText(field, value, values, idx);
  if (empty(value) && field.input !== 'risk-tier') return <span className="text-fg-subtle">{text}</span>;
  if (field.input === 'person' || (field.input === 'assignee' && values.assigneeType !== 'agent')) {
    const p = idx.people.get(String(value));
    return p ? (
      <span className="inline-flex items-center gap-2">
        <Avatar initials={p.initials} name={p.name} size="xs" />
        {p.name}
      </span>
    ) : (
      <>{text}</>
    );
  }
  if (field.input === 'assignee') {
    const ag = idx.agentIdentities.get(String(value));
    return (
      <span className="inline-flex items-center gap-2">
        <Avatar kind="agent" name={ag?.handle ?? 'agent'} size="xs" />
        <span className="font-mono text-xs">{ag?.handle ?? String(value)}</span>
      </span>
    );
  }
  if (field.input === 'readonly-key' || field.input === 'deliverable-id') return <span className="font-mono text-[12.5px]">{text}</span>;
  if (field.input === 'labels')
    return (
      <span className="flex flex-wrap gap-1">
        {(value as string[]).map((l) => (
          <span key={l} className="rounded-sm border border-line bg-surface-2 px-1.5 text-[11.5px] text-fg-muted">
            {l}
          </span>
        ))}
      </span>
    );
  return <span className={cx(field.input === 'textarea' && 'leading-relaxed')}>{text}</span>;
}

function Select({ id, value, onChange, children }: { id: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <select id={id} className={INPUT} value={value} onChange={(e) => onChange(e.target.value)}>
      {children}
    </select>
  );
}

/** Input for one editable field. `onChange` receives a partial patch of the draft. */
export function FieldInput({
  id,
  field,
  values,
  data,
  idx,
  record,
  onChange,
}: {
  id: string;
  field: RecordField;
  values: FieldValues;
  data: PortfolioData;
  idx: PortfolioIndex;
  record: WorkItem | Outcome;
  onChange: (patch: FieldValues) => void;
}) {
  const value = values[field.key];
  const str = value === null || value === undefined ? '' : String(value);
  const set = (v: unknown) => onChange({ [field.key]: v });
  const people = [...idx.people.values()].sort((a, b) => a.name.localeCompare(b.name));

  switch (field.input) {
    case 'text':
      return <input id={id} className={INPUT} value={str} onChange={(e) => set(e.target.value)} />;
    case 'textarea':
      return <textarea id={id} rows={3} className={cx(INPUT, 'h-auto py-1.5 leading-relaxed')} value={str} onChange={(e) => set(e.target.value)} />;
    case 'number':
      return <input id={id} type="number" min={0} className={cx(INPUT, 'w-28')} value={str} onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))} />;
    case 'date':
      return <input id={id} type="date" className={cx(INPUT, 'w-44')} value={str.slice(0, 10)} onChange={(e) => set(e.target.value || null)} />;
    case 'labels':
      return (
        <input
          id={id}
          className={INPUT}
          value={Array.isArray(value) ? value.join(', ') : ''}
          placeholder="Comma-separated"
          onChange={(e) =>
            set(
              e.target.value
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean),
            )
          }
        />
      );
    case 'status': {
      const opts = statusOptions(data, record as WorkItem);
      return (
        <Select id={id} value={str} onChange={set}>
          {(['to-do', 'in-progress', 'done'] as const).map((cat) => (
            <optgroup key={cat} label={terms.statusCategories[cat]}>
              {opts
                .filter((o) => o.category === cat)
                .map((o) => (
                  <option key={o.status} value={o.status}>
                    {o.status}
                  </option>
                ))}
            </optgroup>
          ))}
        </Select>
      );
    }
    case 'person':
      return (
        <Select id={id} value={str} onChange={(v) => set(v || null)}>
          <option value="">Not set</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.title}
            </option>
          ))}
        </Select>
      );
    case 'assignee': {
      const current = values.assigneeId ? `${String(values.assigneeType)}:${String(values.assigneeId)}` : '';
      return (
        <Select
          id={id}
          value={current}
          onChange={(v) => {
            if (!v) return onChange({ assigneeId: null, assigneeType: 'human' });
            const [type, pid] = v.split(':');
            onChange({ assigneeType: type, assigneeId: pid });
          }}
        >
          <option value="">Unassigned</option>
          <optgroup label="People">
            {people.map((p) => (
              <option key={p.id} value={`human:${p.id}`}>
                {p.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Agents (need a named reviewer)">
            {[...idx.agentIdentities.values()].map((a) => (
              <option key={a.id} value={`agent:${a.id}`}>
                {a.handle}
              </option>
            ))}
          </optgroup>
        </Select>
      );
    }
    case 'outcome': {
      const w = record as WorkItem;
      const epic = w.epicKey;
      const deliverable = data.deliverables.find((d) => epic && d.epicKeys.includes(epic));
      const outcomes = deliverable ? (idx.outcomesByDeliverable.get(deliverable.id) ?? []) : [];
      return (
        <Select id={id} value={str} onChange={(v) => set(v || null)}>
          <option value="">None</option>
          {outcomes.map((o) => (
            <option key={o.id} value={o.id}>
              {o.ref} · {o.title}
            </option>
          ))}
        </Select>
      );
    }
    case 'sprint':
      return (
        <Select id={id} value={str} onChange={(v) => set(v || null)}>
          <option value="">Not in a sprint</option>
          {data.sprints.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      );
    case 'risk-tier':
      return (
        <Select id={id} value={str} onChange={(v) => set(v || null)}>
          <option value="">Inherit from the deliverable</option>
          {RISK_TIERS.map((t) => (
            <option key={t} value={t}>
              {terms.riskTiers[t]}
            </option>
          ))}
        </Select>
      );
    case 'reported-status':
      return (
        <Select id={id} value={str} onChange={(v) => set(v || null)}>
          {str === '' ? <option value="">Not set</option> : null}
          {REPORTED.map((s) => (
            <option key={s} value={s}>
              {terms.outcomeStatus[s]}
            </option>
          ))}
        </Select>
      );
    case 'deliverable-id':
      return (
        <Select id={id} value={str} onChange={(v) => set(v || null)}>
          <option value="">None</option>
          {data.deliverables.map((d) => (
            <option key={d.id} value={d.id}>
              {d.ref} · {d.title}
            </option>
          ))}
          {str && !data.deliverables.some((d) => d.id === str) ? <option value={str}>{str} (not found)</option> : null}
        </Select>
      );
    default:
      return null;
  }
}
