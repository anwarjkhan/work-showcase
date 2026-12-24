/**
 * How the acceptance check reads a Jira or PTS value, written from the conventions in
 * `delivery/phase-2/normaliser-cases.md`, not from the sync's normaliser (packet 15, rule 2).
 */
import type { Value } from './types';

/** Text with its ends trimmed. An empty text is null. Atlassian Document Format is turned into plain text (N14). */
export function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number') return String(value);
  if (isAdf(value)) return adfText(value).trim() || null;
  return null;
}

interface AdfNode {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
}
const isAdf = (v: unknown): v is AdfNode => typeof v === 'object' && v !== null && (v as AdfNode).type === 'doc';

/**
 * N14 and S10: blocks (paragraphs, headings, lists, tables, code) joined by one blank line; list items as `- ` lines
 * with no blank line between them, a list in a list under its item; table rows as lines with cells parted by ` | `;
 * the text of mentions, dates, emoji, status labels and links is kept.
 */
export function adfText(doc: AdfNode): string {
  const inline = (n: AdfNode): string => {
    switch (n.type) {
      case 'text':
        return n.text ?? '';
      case 'hardBreak':
        return '\n';
      case 'mention':
        return String(n.attrs?.text ?? '');
      case 'emoji':
        return String(n.attrs?.text ?? n.attrs?.shortName ?? '');
      case 'date': {
        const ms = Number(n.attrs?.timestamp);
        return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : '';
      }
      case 'status':
        return String(n.attrs?.text ?? '');
      case 'inlineCard':
        return String(n.attrs?.url ?? '');
      default:
        return (n.content ?? []).map(inline).join('');
    }
  };
  const list = (n: AdfNode, depth: number): string[] =>
    (n.content ?? []).flatMap((item) => {
      const lines: string[] = [];
      let first = true;
      for (const child of item.content ?? []) {
        if (child.type === 'bulletList' || child.type === 'orderedList') lines.push(...list(child, depth + 1));
        else {
          const body = block(child);
          if (first) lines.push('  '.repeat(depth) + '- ' + body);
          else lines.push('  '.repeat(depth) + '  ' + body);
          first = false;
        }
      }
      return lines;
    });
  const block = (n: AdfNode): string => {
    switch (n.type) {
      case 'bulletList':
      case 'orderedList':
        return list(n, 0).join('\n');
      case 'table':
        return (n.content ?? []).map((row) => (row.content ?? []).map((cell) => (cell.content ?? []).map(block).join(' ').trim()).join(' | ')).join('\n');
      case 'paragraph':
      case 'heading':
      case 'codeBlock':
        return inline(n);
      default:
        return n.content ? n.content.map(block).join('\n\n') : inline(n);
    }
  };
  return (doc.content ?? []).map(block).filter((b) => b !== '').join('\n\n');
}

/** A select option's value: `{ value }`, or a plain string. */
export function option(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'object' && !Array.isArray(value) && typeof (value as { value?: unknown }).value === 'string')
    return ((value as { value: string }).value).trim() || null;
  return null;
}

/** A one-option checkbox (`Mandatory`, `Critical`, `Regulatory`): ticked when the option is in the list. */
export function ticked(value: unknown, label: string): boolean {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return list.some((v) => option(v) === label);
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** A calendar date `YYYY-MM-DD`, or null when it is not one (N10: 30 February is not a date). */
export function date(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = DATE.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (y < 1) return null;
  const at = new Date(Date.UTC(y, mo - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d ? m[0] : null;
}

/** An instant as ISO 8601 in UTC with milliseconds (N11: `+0100` is an hour ahead of UTC). Null when it is not one. */
export function instant(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  // Jira writes offsets as `+0100`; Date.parse wants `+01:00`.
  const fixed = value.trim().replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(fixed)) return null;
  const ms = Date.parse(fixed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** A number that is not negative (N08, N73): a typed 0 stays 0; -1, text or nothing is null. */
export function amount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Labels without repeats, in their order (N13). */
export function labels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => typeof v === 'string'))];
}

export interface AccountRef {
  accountId?: string;
  accountType?: string;
}
export const accountOf = (value: unknown): AccountRef | null =>
  value && typeof value === 'object' && typeof (value as AccountRef).accountId === 'string' ? (value as AccountRef) : null;

/** The directory the check reads from the database: who an account is, which pod an option names. */
export interface Directory {
  personByAccount: ReadonlyMap<string, string>;
  personByEmail: ReadonlyMap<string, string>;
  agentByHandle: ReadonlyMap<string, string>;
  agentByAccount: ReadonlyMap<string, string>;
  podByOption: ReadonlyMap<string, string>;
}

/**
 * A person, by the conventions: an `app` account is never a person; an account the directory knows is its person; any
 * other account is `acct-<account id>`.
 */
export function person(value: unknown, directory: Directory): string | null {
  const account = accountOf(value);
  // An app account, or the account of a registered agent, is no person.
  if (!account || account.accountType === 'app' || directory.agentByAccount.has(account.accountId!)) return null;
  return directory.personByAccount.get(account.accountId!) ?? 'acct-' + account.accountId;
}

/** Text compared exactly after trimming the ends; empty and null are the same. Lists keep their order. */
export function same(a: Value, b: Value): boolean {
  const norm = (v: Value) => (typeof v === 'string' ? v.trim() || null : v);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}
