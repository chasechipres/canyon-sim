// The hottest places at one moment of the fire, from the simulation's own flames.
import { flameLength } from "../sim/crown.ts";
import { FLAMES, after } from "../sim/frame.ts";
import { NEVER, type Frame } from "../sim/messages.ts";

export interface HotSpot {
  /** Column and row, in cells. */
  col: number;
  row: number;
  /** Flame length, m. */
  tall: number;
}
/** Cells to a side of the patches that are compared, and how many cells apart two spots must be. */
const PATCH = 12, APART = 18;

/** The tallest flames at `now`, at most `most` places, tallest first, and the box everything in flames fits in. */
export function hottest(f: Frame, now: number, most: number): { spots: HotSpot[]; around: { c0: number; r0: number; c1: number; r1: number } | null } {
  const { n, lit, look, order } = f, best = new Map<number, number>();
  const strong = (k: number) => 100 * (2 ** (look[4 * k] / 25.5) - 1), tall = (k: number) => Math.min(45, flameLength(strong(k), look[4 * k + 3] / 85));
  let c0 = Infinity, r0 = Infinity, c1 = -1, r1 = -1;
  for (let q = after(f, now - FLAMES), all = after(f, now); q < all; q++) {
    const k = order[q], age = now - lit[k];
    if (age > look[4 * k + 1] * 8) continue;
    const c = k % n, r = (k / n) | 0, patch = ((r / PATCH) | 0) * 4096 + ((c / PATCH) | 0), was = best.get(patch);
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
    if (was === undefined || tall(k) > tall(was)) best.set(patch, k);
  }
  const spots: HotSpot[] = [];
  for (const k of [...best.values()].sort((a, b) => tall(b) - tall(a) || a - b)) {
    const col = k % n, row = (k / n) | 0;
    if (spots.length >= most) break;
    if (spots.every((s) => Math.hypot(s.col - col, s.row - row) >= APART)) spots.push({ col, row, tall: tall(k) });
  }
  return { spots, around: c1 < 0 ? null : { c0, r0, c1, r1 } };
}
/** Burning buildings at `now`, by their place in the list, with how hot each still is, 0 to 1. */
export function burningHomes(f: Frame, now: number, lasts: number): { k: number; hot: number }[] {
  const out: { k: number; hot: number }[] = [];
  f.structLit.forEach((at, k) => {
    const age = now - at;
    if (at < NEVER && age >= 0 && age < 3 * lasts) out.push({ k, hot: Math.min(1, 0.4 + age / 400) * (age < lasts ? 1 : Math.exp(-(age - lasts) / lasts)) });
  });
  return out;
}
