// The lie of the land for flights: a smoothed-out ground to measure heights from, and water deep enough in from the bank.
import type { Pond } from "../map/window.ts";
import type { Spot } from "./roads.ts";

/** Smallest pond a helicopter fills up from, m². An estimate. */
const POND = 1000;
/** Metres between the heights that flights are measured from. */
const GRID = 100;

/** The highest ground around each place, smoothed: what a pilot would see as the shape of the land. */
export function calmGround(height: (x: number, z: number) => number, west: number, north: number, wide: number, tall: number): (x: number, z: number) => number {
  const n = Math.round(wide / GRID) + 1, rows = Math.round(tall / GRID) + 1, raw = new Float32Array(n * rows), top = new Float32Array(n * rows);
  for (let k = 0; k < n * rows; k++) raw[k] = height(west + (k % n) * GRID, north + Math.floor(k / n) * GRID);
  for (let r = 0; r < rows; r++) for (let c = 0; c < n; c++) {
    let most = -Infinity;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (r + dr >= 0 && c + dc >= 0 && r + dr < rows && c + dc < n) most = Math.max(most, raw[(r + dr) * n + c + dc]);
    top[r * n + c] = most;
  }
  const at = (c: number, r: number) => top[Math.min(rows - 1, Math.max(0, r)) * n + Math.min(n - 1, Math.max(0, c))];
  const weights = (f: number) => [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6];
  return (x, z) => {
    const u = (x - west) / GRID, v = (z - north) / GRID, c = Math.floor(u), r = Math.floor(v), a = weights(u - c), b = weights(v - r);
    let sum = 0;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += a[i] * b[j] * at(c + i - 1, r + j - 1);
    return sum;
  };
}

/** The middle of a pond's widest stretch, or null if it's too small to use. */
export function openWater({ ring }: Pick<Pond, "ring">): Spot | null {
  const area = Math.abs(ring.reduce((a, p, i) => a + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0)) / 2;
  if (area < POND) return null;
  const ys = ring.map((p) => p[1]), low = Math.min(...ys), high = Math.max(...ys);
  let best: Spot | null = null, wide = 0;
  for (let k = 1; k < 12; k++) {
    const y = low + ((high - low) * k) / 12, cuts: number[] = [];
    ring.forEach(([x0, y0], i) => {
      const [x1, y1] = ring[(i + 1) % ring.length];
      if (y0 > y !== y1 > y) cuts.push(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0));
    });
    cuts.sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const across = Math.min(cuts[i + 1] - cuts[i], 2.5 * Math.min(high - y, y - low));
      if (across > wide) [wide, best] = [across, [(cuts[i] + cuts[i + 1]) / 2, y]];
    }
  }
  return best;
}
