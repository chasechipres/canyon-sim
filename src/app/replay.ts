// The real past fires that can be run again.
import type { Meta } from "../map/decode.ts";

/** Real fires on the map. `where` is a start, in metres from the region's corner. `early` is how many minutes before it was
 * reported it's lit here, to be as big by then as it was said to be; scripts/replay.ts works that out the same way. */
export const PAST_FIRES = [{ id: "parleys-canyon-2021", name: "2021 Parleys Canyon Fire", where: [-11606, -2043] as [number, number], early: 5 }];
export type PastPick = (typeof PAST_FIRES)[number];

/** The ones this map covers: the small demo's has none. */
export const replaysOn = (m: Meta): PastPick[] =>
  PAST_FIRES.filter(({ where: [x, y] }) => x > m.whole[0] && y > m.whole[1] && x < m.whole[2] && y < m.whole[3]);
