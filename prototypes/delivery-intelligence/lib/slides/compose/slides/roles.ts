/**
 * The By role view as a slide (`role-queue`): for each of the Core Four, how
 * many confirmations wait on that role, which deliverables they are, what is
 * coming up, and where a seat is empty or was filled late. Built from the same
 * derivation as the screen (`lib/roles/boards.ts`), so the two cannot disagree.
 */
import { CORE_ROLES, GATE_ROLE } from '@/lib/config/pdlc';
import { terms } from '@/lib/config/terminology';
import { buildRoleBoards, seatGapCount, seatGaps, type RoleBoard } from '@/lib/roles/boards';
import type { CoreRole, EntityRef } from '@/lib/types';
import { plural } from '../../extract';
import type { Cell } from '../../types';
import { at, col, makeSlide, table, toned, type SlideBuilder } from '../kit';

const refsOf = (items: readonly { ref: string }[]) => [...new Set(items.map((i) => i.ref))];

/** References that fit the cell whole: the first few, then "and n more" (the notes list them all). */
const REFS_SHOWN = 7;
function refList(refs: readonly string[]): string {
  if (refs.length === 0) return '—';
  if (refs.length <= REFS_SHOWN) return refs.join(', ');
  return `${refs.slice(0, REFS_SHOWN).join(', ')} and ${refs.length - REFS_SHOWN} more`;
}

function gapCell(board: RoleBoard): Cell {
  const { empty, late } = seatGaps(board);
  if (empty.length === 0 && late.length === 0) return 'None';
  const parts = [empty.length > 0 ? `${terms.coreTeam.missing}: ${empty.join(', ')}` : null, late.length > 0 ? `${terms.coreTeam.joinedLate}: ${late.join(', ')}` : null].filter(Boolean);
  return toned(parts.join('; '), empty.length > 0 ? 'red' : 'amber');
}

function kpiCaption(board: RoleBoard): string {
  const { empty } = seatGaps(board);
  return `${board.comingUp.length} coming up${empty.length > 0 ? ` · ${plural(empty.length, 'seat')} empty` : ''}`;
}

function queueNote(role: CoreRole, board: RoleBoard): string {
  const name = terms.coreRoles[role];
  if (board.waiting.length === 0) return `${name}: nothing waiting.`;
  const lines = board.waiting.map((i) => `- ${i.ref} ${i.title}: ${i.what} (${i.stageName}, ${i.done} of ${i.total} done), ${i.personName ?? terms.coreTeam.missing}`);
  return `${name}, waiting:\n${lines.join('\n')}`;
}

export const roleQueue: SlideBuilder = (input) => {
  const { env } = input;
  const boards = buildRoleBoards(env.data, env.result);
  const total = CORE_ROLES.reduce((n, r) => n + boards[r].waiting.length, 0);
  const busiest = CORE_ROLES.reduce((a, b) => (boards[b].waiting.length > boards[a].waiting.length ? b : a), CORE_ROLES[0]!);
  const gaps = CORE_ROLES.flatMap((r) => boards[r].gaps);
  const gapSeats = CORE_ROLES.reduce((n, r) => n + seatGapCount(boards[r]), 0);

  const rows: Cell[][] = CORE_ROLES.map((r) => {
    const b = boards[r];
    return [
      { text: terms.coreRoles[r], bold: true },
      String(b.waiting.length),
      String(b.comingUp.length),
      refList(refsOf(b.waiting)),
      gapCell(b),
    ];
  });

  const title =
    total === 0
      ? `Nothing is waiting on the ${terms.coreTeam.name}`
      : `${plural(total, 'confirmation')} waiting; the ${terms.coreRolesShort[busiest]} has most (${boards[busiest].waiting.length})`;

  const refs: EntityRef[] = [
    ...CORE_ROLES.flatMap((r) => boards[r].waiting.map((i) => ({ kind: 'deliverable' as const, id: i.deliverableId }))),
    ...gaps.map((g) => ({ kind: 'deliverable' as const, id: g.deliverableId })),
  ];

  return [
    makeSlide(input, {
      kind: 'role-queue',
      title,
      layout: 'kpis-over-table',
      blocks: [
        at('top', {
          type: 'kpis',
          items: CORE_ROLES.map((r) => ({
            label: `Waiting on the ${terms.coreRolesShort[r]}`,
            value: String(boards[r].waiting.length),
            caption: kpiCaption(boards[r]),
          })),
        }),
        at(
          'main',
          table(
            [col('Role', 3), col('Waiting', 1, { align: 'right' }), col('Coming up', 1, { align: 'right' }), col('Waiting on this role', 6, { maxChars: 90 }), col('Seat gaps', 5, { maxChars: 56 })],
            rows,
          ),
        ),
      ],
      say: `What each of the ${terms.coreTeam.name} must confirm now, and what is queued behind another review. The ${terms.coreRoles[GATE_ROLE]} decides each stage gate last, so most of that role's reviews are coming up rather than waiting.${gapSeats > 0 ? ` ${plural(gapSeats, 'seat')} with a gap: an empty seat means nobody can decide that role's reviews, and a late one means work started before the ${terms.coreTeam.name} was complete.` : ''}`,
      refs,
      provenance: ['computed'],
      extraNotes: [
        ...CORE_ROLES.map((r) => queueNote(r, boards[r])),
        ...(gaps.length > 0 ? [`Seat gaps:\n${gaps.map((g) => `- ${g.text}`).join('\n')}`] : []),
      ],
    }),
  ];
};
