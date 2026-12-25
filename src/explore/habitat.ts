// Where animals would stand, going by what grows there, how steep it is, and how far it is from homes, roads and water. These are
// invented animals in likely places, not sightings. The numbers come from the wildlife agency's counts for this side of I-80
// (Utah DWR, East Canyon unit 5): 2,700 mule deer on 1,336 km² (2024) and 2,900 elk on 631 km² (2023), so about 18 and 41 on
// a 9 km² square. Moose live here too, but no count for the unit was found: theirs is a guess.
import type { Road } from "../map/decode.ts";
import type { Grids } from "../map/decode.ts";

export type Kind = "deer" | "elk" | "moose";
export interface Group {
  kind: Kind;
  /** Metres from the square's west and north sides. */
  x: number;
  y: number;
  /** Grown ones, how many of them are bucks or bulls, and this year's young. */
  grown: number;
  males: number;
  young: number;
  seed: number;
}
/** A square of the map with its 10 m cells, row 0 in the north. */
export interface Ground {
  n: number;
  cell: number;
  grids: Grids;
  elev: Float32Array;
  /** 1 where an animal may stand: not on or near a road or a building, in water, or on a cliff. */
  free: Uint8Array;
  /** Metres to the nearest stream or pond, up to 250. */
  water: Float32Array;
}
type Line = [number, number][];

export function dice(...of: number[]): number {
  let h = 374761393;
  for (const v of of) h = Math.imul(h ^ Math.imul((v | 0) + 0x9e3779b9, 668265263), 1274126177) ^ (h >>> 15);
  h = Math.imul(h ^ (h >>> 13), 2147483629);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Fuel codes for town, water and bare ground (Scott and Burgan 2005). */
const TOWN = 91, WATER = 98, BARE = 99;
/** Clear of a road's edge and of a building's middle, m. */
const ROAD = 22, HOME = 60;

/** Everything in metres from the square's south-west corner, as the map's squares have it. */
export function readGround(side: number, cell: number, grids: Grids, elev: Float32Array, roads: Pick<Road, "line" | "width">[], buildings: { ring: Line }[], water: Line[]): Ground {
  const n = Math.round(side / cell), free = new Uint8Array(n * n).fill(1), wet = new Float32Array(n * n).fill(250);
  /** Keep animals off everything within reach of a spot. */
  const bar = (x: number, y: number, reach: number) => {
    const c = x / cell, r = n - y / cell, q = Math.ceil(reach / cell);
    for (let j = Math.max(0, Math.floor(r) - q); j <= Math.min(n - 1, Math.floor(r) + q); j++) for (let i = Math.max(0, Math.floor(c) - q); i <= Math.min(n - 1, Math.floor(c) + q); i++) {
      if (((i + 0.5 - c) ** 2 + (j + 0.5 - r) ** 2) * cell * cell <= reach * reach) free[j * n + i] = 0;
    }
  };
  const walk = (line: Line, step: number, each: (x: number, y: number) => void) => line.forEach(([x, y], k) => {
    const [a, b] = line[k + 1] ?? [x, y], far = Math.hypot(a - x, b - y), m = Math.max(1, Math.ceil(far / step));
    for (let s = 0; s < m; s++) each(x + ((a - x) * s) / m, y + ((b - y) * s) / m);
  });
  for (const r of roads) walk(r.line, 14, (x, y) => bar(x, y, ROAD + r.width / 2));
  for (const b of buildings) bar(...b.ring[0], HOME);
  // Distance to water: 0 where it is, then handed on from cell to cell, once down the square and once back up. Good to about a tenth.
  for (const line of water) walk(line, cell, (x, y) => {
    const c = Math.floor(x / cell), r = Math.floor(n - y / cell);
    if (c >= 0 && r >= 0 && c < n && r < n) wet[r * n + c] = 0;
  });
  const near = cell, across = cell * Math.SQRT2, from = (i: number, j: number, d: number) => { if (wet[j] + d < wet[i]) wet[i] = wet[j] + d; };
  for (const s of [1, -1]) for (let k = 0; k < n * n; k++) {
    const i = s > 0 ? k : n * n - 1 - k, c = i % n, r = (i - c) / n, back = c - s, up = r - s, side = c + s;
    if (back >= 0 && back < n) from(i, i - s, near);
    if (up < 0 || up >= n) continue;
    from(i, i - s * n, near);
    if (back >= 0 && back < n) from(i, i - s * n - s, across);
    if (side >= 0 && side < n) from(i, i - s * n + s, across);
  }
  const g: Ground = { n, cell, grids, elev, free, water: wet };
  for (let i = 0; i < n * n; i++) if (grids.fuel[i] === TOWN || grids.fuel[i] === WATER || grids.fuel[i] === BARE || slope(g, i) > 0.55) free[i] = 0;
  return g;
}
function slope({ n, cell, elev }: Ground, i: number): number {
  const c = i % n, r = (i / n) | 0, w = r * n + Math.max(0, c - 1), e = r * n + Math.min(n - 1, c + 1), a = Math.max(0, r - 1) * n + c, b = Math.min(n - 1, r + 1) * n + c;
  return Math.sqrt((elev[e] - elev[w]) ** 2 + (elev[b] - elev[a]) ** 2) / (2 * cell);
}

const rise = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** How much of winter it is, 0 to 1, by day of the year: deer and elk come down before the snow and go up after it. */
export const winter = (day: number) => Math.max(1 - rise(95, 140, day), rise(300, 335, day));

/** How well a place suits, 0 to 1 or so. From the agency's plans for the unit, the moose plan and its page on mule deer: deer browse
 * shrubs, low sagebrush in winter; elk graze high meadows beside aspen and conifers in summer and lower ground in winter; moose keep to streams, aspen and mountain shrubs. */
export function suits(kind: Kind, g: Ground, i: number, day: number): number {
  if (!g.free[i]) return 0;
  const { grids: { fuel, tallCover, tallHeight }, elev } = g, f = fuel[i], shade = tallCover[i] / 100, cold = winter(day), high = rise(1950, 2350, elev[i]), steep = slope(g, i);
  const grass = f >= 101 && f <= 109 ? 1 : f >= 121 && f <= 124 ? 0.8 : 0, shrub = f >= 121 && f <= 149 ? 1 : 0.3, level = 1 - rise(0.2, 0.5, steep);
  // Never deep in the trees, where nobody would see them.
  const open = 1 - rise(0.35, 0.6, shade);
  if (kind === "deer") return (0.25 + 0.75 * shrub) * (0.4 + 0.6 * rise(0.02, 0.15, shade)) * open * (0.5 + 0.5 * level) * (1 - cold * 0.8 * high);
  if (kind === "elk") return (0.15 + 0.85 * grass) * open * level * (cold * (1 - high) + (1 - cold) * (0.2 + 0.8 * high));
  return (0.15 + 0.85 * (1 - rise(40, 180, g.water[i]))) * (0.3 + 0.7 * rise(0.05, 0.25, shade) * (tallHeight[i] < 16 ? 1 : 0.6)) * (1 - rise(0.55, 0.75, shade)) * level;
}

/** The herds of one square: the same every time for the same square. */
export function groupsIn(g: Ground, square: string, day: number): Group[] {
  const [a, b] = square.split("-").map(Number), out: Group[] = [], cold = winter(day) > 0.5;
  // Elk gather into bigger herds in winter, and so do deer. Sizes are guesses that add up to the counts above.
  const plan: [Kind, number, number, number][] = [["deer", cold ? 3 : 5, 2, cold ? 8 : 4], ["elk", cold ? 2 : 4, 7, cold ? 24 : 12], ["moose", 1, 1, 1]];
  for (const [kind, herds, few, many] of plan) for (let k = 0; k < herds; k++) {
    const seed = Math.floor(dice(a, b, kind.length * 31 + k) * 1e9);
    let best = -1, most = 0.12;
    for (let t = 0; t < 70; t++) {
      const c = 6 + Math.floor(dice(seed, t, 1) * (g.n - 12)), r = 6 + Math.floor(dice(seed, t, 2) * (g.n - 12)), i = r * g.n + c;
      if (out.some((o) => Math.hypot(o.x / g.cell - c, o.y / g.cell - r) * g.cell < 260)) continue;
      const fits = suits(kind, g, i, day) * (0.8 + 0.4 * dice(seed, t, 3));
      if (fits > most) [most, best] = [fits, i];
    }
    if (best < 0) continue;
    const grown = few + Math.floor(dice(seed, 5) * (many - few + 1)), alone = kind === "moose";
    // Born in June, and as big as the rest by the next spring.
    const born = day > 160 || day < 90, young = born ? Math.round(grown * (alone ? (dice(seed, 7) < 0.4 ? 1 : 0) : 0.35)) : 0;
    const males = alone ? (young || dice(seed, 8) < 0.5 ? 0 : 1) : Math.max(dice(seed, 9) < 0.7 ? 1 : 0, Math.round(grown * 0.16));
    out.push({ kind, x: ((best % g.n) + 0.5) * g.cell, y: (((best / g.n) | 0) + 0.5) * g.cell, grown, males: Math.min(grown, males), young, seed });
  }
  return out;
}

/** How big antlers are on a day of the year, 0 to 1: grown from spring to August, dropped in winter. The months are the National Park
 * Service's for Yellowstone: mule deer grow them from April or May to August or September and drop them in late winter; elk drop
 * theirs in March or April and are done by early August; moose grow from April or May to August and drop them around January. */
export function antlers(kind: Kind, day: number): number {
  const [from, full, drop] = kind === "deer" ? [120, 240, 60] : kind === "elk" ? [100, 215, 90] : [120, 225, 12];
  if (day < drop) return 1;
  return day < from ? 0 : Math.max(0.08, rise(from, full, day));
}
/** Size of this year's young next to a grown one. Estimate. */
export const youngSize = (day: number) => 0.45 + 0.4 * rise(160, 330, day < 90 ? 330 : day);
