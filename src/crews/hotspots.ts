// The hottest places at one moment of the fire, from the simulation's own flames.
import { flameLength } from "../sim/crown.ts";
import { NEVER, type Frame } from "../sim/messages.ts";

export interface HotSpot {
  /** Column and row, in cells. */
  col: number;
  row: number;
  /** Fire strength, kW/m. */
  kw: number;
  /** Flame length, m. */
  tall: number;
}
/** Cells to a side of the patches that are compared, and how many cells apart two spots must be. */
const PATCH = 12, APART = 18;

/** The strongest flames at `now`, at most `most` places, strongest first, and the box everything in flames fits in. */
export function hottest(f: Frame, now: number, most: number): { spots: HotSpot[]; around: { c0: number; r0: number; c1: number; r1: number } | null } {
  const { box, lit, look } = f, best = new Map<number, number>();
  let c0 = Infinity, r0 = Infinity, c1 = -1, r1 = -1;
  for (let k = 0; k < lit.length; k++) {
    const age = now - lit[k];
    if (age < 0 || age > look[4 * k + 1] * 8) continue;
    const c = k % box.w, r = (k / box.w) | 0, patch = ((r / PATCH) | 0) * 4096 + ((c / PATCH) | 0), was = best.get(patch);
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
    if (was === undefined || look[4 * k] > look[4 * was]) best.set(patch, k);
  }
  const spots: HotSpot[] = [];
  for (const k of [...best.values()].sort((a, b) => look[4 * b] - look[4 * a] || a - b)) {
    const col = box.c + (k % box.w), row = box.r + ((k / box.w) | 0), kw = 100 * (2 ** (look[4 * k] / 25.5) - 1);
    if (spots.length >= most) break;
    if (spots.every((s) => Math.hypot(s.col - col, s.row - row) >= APART)) spots.push({ col, row, kw, tall: Math.min(45, flameLength(kw, look[4 * k + 3] / 85)) });
  }
  return { spots, around: c1 < 0 ? null : { c0: box.c + c0, r0: box.r + r0, c1: box.c + c1, r1: box.r + r1 } };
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
