// How far from Tollgate Canyon anyone may go, for everything that moves: the view and the car. The land goes on past it, as scenery.

/** A line up the canyon from the way in to below Lewis Peak, in metres east and north of the region's corner (data/region.json), and how
 * far from it one may go, m. By eye, so that the pins, the canyon's own roads and the first view are inside, with about a mile past Lewis Peak and Tollgate Entrance alike. */
const LINE = [[4150, 2600], [2900, 6100], [3700, 9500]] as const, REACH = 2700;

/** How far past the limit a place is, m (below 0 inside it), and which way is straight out: 1 m of that, east and north. */
export interface Past {
  by: number;
  east: number;
  north: number;
}
export function past(e: number, n: number): Past {
  let off = Infinity, east = 0, north = 0;
  for (let k = 1; k < LINE.length; k++) {
    const [[a, b], [c, d]] = [LINE[k - 1], LINE[k]], t = Math.max(0, Math.min(1, ((e - a) * (c - a) + (n - b) * (d - b)) / ((c - a) ** 2 + (d - b) ** 2)));
    const x = e - a - t * (c - a), y = n - b - t * (d - b), far = Math.hypot(x, y);
    if (far < off) [off, east, north] = [far, x / (far || 1), y / (far || 1)];
  }
  return { by: off - REACH, east, north };
}
