// Where the box of air goes over a fire, and when it has to move.

/** How far a fire reaches in the world, m. */
export interface Reach {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
/** The north-west corner and side of a square of the world, m. */
export interface Box {
  x: number;
  z: number;
  side: number;
}

/** Room for the fire, for it to grow, and for its smoke, with more on the side the smoke will go: in whole fire cells of 10 m
 * so flames stand exactly on them. */
export function boxFor(e: Reach, aloft: [number, number], least: number): Box {
  const side = 10 * Math.round(Math.min(10000, Math.max(least, 1.35 * Math.max(e.x1 - e.x0, e.z1 - e.z0) + 900)) / 10);
  const speed = Math.hypot(...aloft) || 1, corner = (a: number, b: number, k: number) => Math.round(((a + b) / 2 + (0.14 * side * aloft[k]) / speed - side / 2) / 10) * 10;
  return { x: corner(e.x0, e.x1, 0), z: corner(e.z0, e.z1, 1), side };
}

/** From the fire to the nearest side of the box, m; below zero when it reaches out of it. */
export const room = (b: Box, e: Reach) => Math.min(e.x0 - b.x, e.z0 - b.z, b.x + b.side - e.x1, b.z + b.side - e.z1);

/** Whether a box still suits a fire: neither far too big, nor cramped when a new one would have clearly more room. Moving the
 * box takes a tenth of a second, and no box has much room for a fire over 1.5 km across. */
export function suits(b: Box, e: Reach, aloft: [number, number], least: number): boolean {
  const next = boxFor(e, aloft, least), most = room(next, e);
  return b.side < 2.2 * next.side && room(b, e) > Math.min(0.1 * b.side, 0.5 * most, most - 50);
}
