/** A meter with no limit, for tests of the client alone. Tests only: J02 fails when any other file imports it. */
import type { JiraMeter } from './transport';

export function testMeter(): JiraMeter {
  return { beforeRequest: () => {}, afterResponse: () => {}, items: () => {} };
}
