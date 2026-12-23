/**
 * Other names that mean the same as a template name (packet 08, section 5). An alias is absorbed without
 * anyone's approval, so add one only when it can mean nothing else. Raise `FINGERPRINT_VERSION` in
 * `lib/estate/match.ts` with every change here.
 */
import type { MapItem } from './types';

export const ALIASES: Readonly<Partial<Record<MapItem, Readonly<Record<string, readonly string[]>>>>> = {
  status: { 'In review': ['Peer Review'] },
};
