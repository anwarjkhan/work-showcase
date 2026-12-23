import type { JiraAdfNode } from '../types';

const inline = new Set(['paragraph', 'heading', 'codeBlock', 'caption', 'taskItem', 'decisionItem']);
const lists = new Set(['bulletList', 'orderedList', 'taskList', 'decisionList']);
const string = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * Rich text as plain text. Blocks, list items, rows and cells stay apart, and the nodes that carry their
 * text as a property (mentions, dates, links, emoji, status labels) print it. `ids` prints an account id for a mention.
 */
function plain(n: JiraAdfNode | null | undefined, ids: boolean): string {
  if (!n || typeof n !== 'object') return '';
  if (typeof n.text === 'string') return n.text;
  const attrs = n.attrs ?? {};
  switch (n.type) {
    case 'hardBreak':
      return '\n';
    case 'mention':
      return ids ? string(attrs.id) : string(attrs.text) || string(attrs.id);
    case 'emoji':
      return string(attrs.text) || string(attrs.shortName);
    case 'status':
      return string(attrs.text);
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return string(attrs.url);
    case 'media':
      return string(attrs.alt);
    case 'date': {
      const at = new Date(Number(attrs.timestamp));
      return Number.isFinite(at.getTime()) ? at.toISOString().slice(0, 10) : String(attrs.timestamp ?? '');
    }
  }
  const content = Array.isArray(n.content) ? n.content : [];
  if (inline.has(n.type)) return content.map((v) => plain(v, ids)).join('');
  // A second block inside an item, such as a list in a list, sits under it.
  if (lists.has(n.type))
    return content
      .flatMap((v) => {
        const item = plain(v, ids).trim().replaceAll('\n', '\n  ');
        return item ? [(lists.has(v.type) ? '  ' : '- ') + item] : [];
      })
      .join('\n');
  const parts = content.map((v) => plain(v, ids).trim()).filter(Boolean);
  if (n.type === 'table' || n.type === 'listItem') return parts.join('\n');
  if (n.type === 'tableRow') return content.map((v) => plain(v, ids).trim().replace(/\s*\n\s*/g, ' / ')).join(' | ');
  return parts.join('\n\n');
}

export function text(value: unknown, ids = false): string | null {
  if (value && typeof value === 'object') {
    if ('value' in value) return text(value.value, ids);
    if ('type' in value && value.type === 'doc') return plain(value as JiraAdfNode, ids).trim() || null;
  }
  return typeof value === 'string' ? value.trim() || null : null;
}

/** Nothing was typed. A value the sync cannot read is not blank: it is reported. */
export function blank(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === 'string') return !value.trim();
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'object' && 'type' in value && value.type === 'doc' && text(value) === null;
}

const EMAIL = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/g;
/** A user is named by account id only: an error must not hold a name or an email address. */
const withoutNames = (key: string, value: unknown) =>
  key === 'displayName' || key === 'emailAddress'
    ? undefined
    : value && typeof value === 'object' && 'accountId' in value && typeof value.accountId === 'string'
      ? value.accountId
      : value;

/** A value as an error shows it: at most 200 whole characters. */
export function shown(value: unknown): string | null {
  if (value == null) return null;
  let v = text(value, true);
  if (v === null && typeof value === 'object') {
    const safe = JSON.stringify(value, withoutNames);
    v = safe.startsWith('"') ? (JSON.parse(safe) as string) : safe;
  }
  v = (v ?? String(value)).slice(0, 2000).replace(EMAIL, '(email left out)');
  return [...v].slice(0, 200).join('');
}
