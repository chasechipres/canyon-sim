// A storm: rain on the whole area at once, as amounts for each few minutes.

export interface Storm {
  /** Minutes in a step. */
  step: number;
  /** Rain in each step, mm. */
  mm: number[];
  /** How the amounts change with the height of the ground: [m, times the amounts above], low to high. Left out, it's the same all over. */
  lift?: [number, number][];
}

/** Times the storm's amounts that fall on ground this high. */
export function liftAt(s: Storm, height: number): number {
  const l = s.lift;
  if (!l) return 1;
  const k = Math.max(1, l.findIndex(([h]) => h >= height)), top = height >= l[l.length - 1][0] ? l.length - 1 : k;
  const f = Math.min(1, Math.max(0, (height - l[top - 1][0]) / (l[top][0] - l[top - 1][0])));
  return l[top - 1][1] + (l[top][1] - l[top - 1][1]) * f;
}

export const total = (s: Storm) => s.mm.reduce((a, v) => a + v, 0);
export const minutes = (s: Storm) => s.step * s.mm.length;
/** Rain fallen by t seconds into the storm, mm. */
export function fallen(s: Storm, t: number): number {
  const at = Math.max(0, t / 60 / s.step), whole = Math.min(s.mm.length, Math.floor(at));
  let sum = 0;
  for (let k = 0; k < whole; k++) sum += s.mm[k];
  return whole < s.mm.length ? sum + s.mm[whole] * (at - whole) : sum;
}
/** Rain falling at t seconds, mm an hour. */
export const rateAt = (s: Storm, t: number) => ((s.mm[Math.floor(t / 60 / s.step)] ?? 0) * 60) / s.step;

/** Rises to a peak and dies away: a triangle, the usual simple shape for a storm on a small creek (Yen and Chow 1980). The peak
 * comes three eighths of the way in (estimate). */
export function plainStorm(mm: number, mins: number): Storm {
  const step = Math.max(1, Math.round(mins / 24)), n = Math.max(1, Math.round(mins / step)), peak = 0.375;
  const under = (x: number) => (x <= peak ? (x * x) / peak : 1 - ((1 - x) * (1 - x)) / (1 - peak));
  return { step, mm: Array.from({ length: n }, (_, k) => mm * (under((k + 1) / n) - under(k / n))) };
}

/** How rain was spread over the storms NOAA measured: for each length in minutes, points of [percent of the time, percent of the rain fallen by then]. */
export interface Spread {
  minutes: number[];
  time: number[][];
  fallen: number[][];
}
/** A storm spread like that. Rain falls evenly between NOAA's points, and lengths between its tables are mixed from both. */
export function spreadStorm(s: Spread, mm: number, mins: number): Storm {
  const step = 5, n = Math.max(1, Math.round(mins / step)), last = s.minutes.length - 1;
  const by = (table: number, share: number) => {
    const x = s.time[table], y = s.fallen[table], k = Math.max(1, x.findIndex((v) => v >= 100 * share));
    return (y[k - 1] + ((y[k] - y[k - 1]) * (100 * share - x[k - 1])) / (x[k] - x[k - 1])) / 100;
  };
  const above = s.minutes.findIndex((m) => m >= mins), b = above < 0 ? last : above, a = Math.max(0, b - 1);
  const f = a === b ? 0 : Math.min(1, Math.max(0, Math.log(mins / s.minutes[a]) / Math.log(s.minutes[b] / s.minutes[a])));
  const so = (k: number) => by(a, Math.min(1, k / n)) * (1 - f) + by(b, Math.min(1, k / n)) * f;
  return { step, mm: Array.from({ length: n }, (_, k) => mm * (so(k + 1) - so(k))) };
}

/** A storm whose heaviest 5 minutes, 15 minutes, hour and so on are all as rare as each other: the amounts for each length are
 * laid out around the peak in turn, the "alternating block" way (Chow, Maidment and Mays 1988, section 14.4). The peak comes halfway
 * (estimate).
 * `depths` are [minutes, mm], shortest first. */
export function nestedStorm(depths: [number, number][], mins: number): Storm {
  const step = 5, n = Math.max(1, Math.round(mins / step));
  const by = (m: number) => {
    // Between the lengths in the table, amounts follow a straight line on log paper.
    if (m <= depths[0][0]) return (depths[0][1] * m) / depths[0][0];
    const k = Math.min(depths.length - 1, depths.findIndex(([d]) => d >= m) === -1 ? depths.length - 1 : depths.findIndex(([d]) => d >= m));
    const [d0, p0] = depths[k - 1], [d1, p1] = depths[k];
    return p0 * (m / d0) ** (Math.log(p1 / p0) / Math.log(d1 / d0));
  };
  const parts = Array.from({ length: n }, (_, k) => by((k + 1) * step) - by(k * step)).sort((a, b) => b - a);
  const mm = new Array<number>(n).fill(0), mid = Math.floor((n - 1) / 2);
  let left = mid - 1, right = mid + 1;
  parts.forEach((p, k) => {
    if (!k) mm[mid] = p;
    else if ((k & 1 && right < n) || left < 0) mm[right++] = p;
    else mm[left--] = p;
  });
  return { step, mm };
}
