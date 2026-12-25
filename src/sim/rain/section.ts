// How much water a creek carries at a given level, from its shape across: the level where water in it would reach a road or a
// home. The shape comes from the map's finest ground, measured by lidar about every 1.5 m.

/** The ground across a creek: heights, m, every `step` metres from one side to the other. */
export interface Section {
  step: number;
  ground: Float32Array | number[];
}

/** The lowest point between two places in a section. */
export function lowest(s: Section, a = 0, b = s.ground.length - 1): number {
  let best = Math.max(0, a);
  for (let k = best; k <= Math.min(b, s.ground.length - 1); k++) if (s.ground[k] < s.ground[best]) best = k;
  return best;
}

/** Flow, m³/s, with the water at this level, counting only the water joined to the creek's bed. Manning's formula, with the
 * roughness of steep mountain creeks from Jarrett 1984: n = 0.39 S^0.38 R^-0.16, R in feet, on the slopes and depths he
 * measured (0.002 to 0.04, and half a foot to 7 feet), or with a roughness of its own. */
export function flowAt(s: Section, bed: number, level: number, slope: number, rough?: number): number {
  const { ground: g, step } = s;
  if (level <= g[bed]) return 0;
  let a = bed, b = bed, area = 0, wet = 0;
  while (a > 0 && g[a - 1] < level) a--;
  while (b < g.length - 1 && g[b + 1] < level) b++;
  for (let k = a - 1; k <= b; k++) {
    // The piece of bank between two heights, cut off where it leaves the water.
    const p = level - (g[k] ?? Infinity), q = level - (g[k + 1] ?? Infinity);
    if (p > 0 && q > 0) {
      area += ((p + q) / 2) * step;
      wet += Math.hypot(step, p - q);
    } else if (p > 0 || q > 0) {
      const d = Math.max(p, q), rise = Math.abs(p - q), x = Number.isFinite(rise) ? (step * d) / rise : 0;
      area += (d * x) / 2;
      wet += Math.hypot(d, x);
    }
  }
  if (!area) return 0;
  const radius = area / wet, S = Math.min(0.04, Math.max(0.002, slope)), n = rough ?? 0.39 * S ** 0.38 * Math.min(7, Math.max(0.5, radius * 3.281)) ** -0.16;
  return (area * radius ** (2 / 3) * Math.sqrt(slope)) / n;
}

/** Roughness (Manning's n) of a road's surface: asphalt from the Federal Highway Administration's HEC-22, and gravel from Chow
 * 1959. */
export const PAVEMENT = 0.016, GRAVELED = 0.025;

/** The same where a road runs along a creek: over the road itself, from `a` to `b` in the section, water runs far faster than over
 * a creek's stones and brush. Without that, a trickle down a street would seem to stand a foot deep. */
export function flowBy(s: Section, bed: number, level: number, slope: number, a: number, b: number, rough: number): number {
  const all = flowAt(s, bed, level, slope), ground = Array.from(s.ground.slice(a, b + 1)), low = lowest({ step: s.step, ground });
  // Only once the water has got there.
  if (reaches(s, bed, a + low) >= level) return all;
  const road = { step: s.step, ground };
  return all + Math.max(0, flowAt(road, low, level, slope, rough) - flowAt(road, low, level, slope));
}

/** The level at which water from the creek first gets to a place in the section: the highest ground on the way. */
export function reaches(s: Section, bed: number, place: number): number {
  let top = -Infinity;
  for (let k = Math.min(bed, place); k <= Math.max(bed, place); k++) top = Math.max(top, s.ground[k]);
  return top;
}
