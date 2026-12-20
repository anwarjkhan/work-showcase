/**
 * Personal data traps for case E43. Every name is invented and every address uses the reserved
 * `.invalid` ending. Each person has markers that appear in the raw replies: a crawler that
 * stores raw JSON must have reduced every user object to its account id first, so none of the
 * markers may appear in any table.
 *
 * The account ids are not markers. The packet keeps them.
 */
import type { SamplePerson } from './model';
import { SAMPLE_ORIGIN } from './model';

const PEOPLE: ReadonlyArray<[string, string, string]> = [
  ['marlowe-quillfeather', 'Marlowe Quillfeather', 'marlowe.quillfeather'],
  ['isolde-thistlewick', 'Isolde Thistlewick', 'isolde.thistlewick'],
  ['corvin-marrowby', 'Corvin Marrowby', 'corvin.marrowby'],
  ['tamsin-oddlethorpe', 'Tamsin Oddlethorpe', 'tamsin.oddlethorpe'],
  ['hobart-pennyworth', 'Hobart Pennyworth-Vale', 'hobart.pennyworth'],
  ['perpetua-gallowglass', 'Perpetua Gallowglass', 'perpetua.gallowglass'],
  ['lucan-brindlemoor', 'Lucan Brindlemoor', 'lucan.brindlemoor'],
  ['odalys-nettlebed', 'Odalys Nettlebed', 'odalys.nettlebed'],
  ['fenwick-larkspur', 'Fenwick Larkspur-Hale', 'fenwick.larkspur'],
  ['winsome-dunmore', 'Winsome Dunmore-Reed', 'winsome.dunmore'],
];

export const PEOPLE_BY_ID: Record<string, SamplePerson> = Object.fromEntries(
  PEOPLE.map(([id, displayName, local], i) => [
    id,
    {
      accountId: `sample-account-${String(i + 1).padStart(2, '0')}`,
      displayName,
      // Two people keep their address private, as Jira's privacy settings allow.
      emailAddress: i % 5 === 4 ? null : `${local}@sample.invalid`,
      avatarToken: `zz-avatar-${id}`,
    } satisfies SamplePerson,
  ]),
);

export const PERSON_IDS = Object.keys(PEOPLE_BY_ID);

/** Boards that belong to a person, not a project. */
export const PERSONAL_BOARDS: ReadonlyArray<{ person: string; name: string; type: 'kanban' | 'scrum' }> = [
  { person: 'marlowe-quillfeather', name: "Marlowe's sandbox board", type: 'kanban' },
  { person: 'isolde-thistlewick', name: "Isolde's planning board", type: 'scrum' },
  { person: 'corvin-marrowby', name: 'Corvin Marrowby personal kanban', type: 'kanban' },
];

export function avatarUrl(token: string, size: string): string {
  return `${SAMPLE_ORIGIN}/avatar/${token}/${size}.png`;
}

/** Where a personal board says it lives. The packet says never to store it. */
export function personalBoardLocation(person: string): string {
  return `${SAMPLE_ORIGIN}/boards/zz-board-location-${person}.png`;
}

export type MarkerKind = 'display-name' | 'email' | 'avatar' | 'board-name' | 'board-location';

export interface PersonalMarker {
  marker: string;
  kind: MarkerKind;
  /** The person it belongs to, as a key of `PEOPLE_BY_ID`. */
  person: string;
}

/** Every string that must not be found in any stored table. Account ids are left out on purpose. */
export const PERSONAL_MARKERS: readonly PersonalMarker[] = [
  ...PERSON_IDS.flatMap((id): PersonalMarker[] => {
    const p = PEOPLE_BY_ID[id]!;
    return [
      { marker: p.displayName, kind: 'display-name', person: id },
      ...(p.emailAddress ? [{ marker: p.emailAddress, kind: 'email' as const, person: id }] : []),
      { marker: p.avatarToken, kind: 'avatar', person: id },
    ];
  }),
  ...PERSONAL_BOARDS.flatMap((b): PersonalMarker[] => [
    { marker: b.name, kind: 'board-name', person: b.person },
    { marker: `zz-board-location-${b.person}`, kind: 'board-location', person: b.person },
  ]),
];
