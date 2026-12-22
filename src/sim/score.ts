// How close a simulated fire came to a real one. No browser needed.

/** Two burned areas compared, cell by cell. */
export interface Match {
  /** Share of the two areas that is common to both: 1 is a perfect match, 0 no overlap (Sorensen 1948; Filippi and others 2014). */
  overlap: number;
  /** Simulated area divided by the real one. */
  size: number;
  /** Share of the real burn the simulation also burned. */
  hit: number;
  /** Share of the simulated burn that really burned. */
  right: number;
}

export function match(sim: ArrayLike<number>, real: ArrayLike<number>): Match {
  let a = 0, b = 0, both = 0;
  for (let i = 0; i < real.length; i++) {
    if (sim[i]) a++;
    if (real[i]) b++;
    if (sim[i] && real[i]) both++;
  }
  return { overlap: a + b ? (2 * both) / (a + b) : 1, size: b ? a / b : NaN, hit: b ? both / b : NaN, right: a ? both / a : NaN };
}

/** How far the burn got from where it started, in cells (95th percentile of distance), and which way its middle lies, degrees clockwise from north. */
export function run(burned: ArrayLike<number>, n: number, starts: { col: number; row: number }[]): { reach: number; bearing: number } {
  const far: number[] = [];
  let x = 0, y = 0;
  for (let i = 0; i < burned.length; i++) {
    if (!burned[i]) continue;
    const c = i % n, r = (i / n) | 0;
    x += c;
    y += r;
    far.push(Math.min(...starts.map((s) => Math.hypot(c - s.col, r - s.row))));
  }
  if (!far.length) return { reach: 0, bearing: NaN };
  far.sort((p, q) => p - q);
  const mx = starts.reduce((s, p) => s + p.col, 0) / starts.length, my = starts.reduce((s, p) => s + p.row, 0) / starts.length;
  const bearing = (Math.atan2(x / far.length - mx, -(y / far.length - my)) * 180) / Math.PI;
  return { reach: far[Math.floor(0.95 * (far.length - 1))], bearing: (bearing + 360) % 360 };
}

/** The `count` burnable cells nearest the starts: what a guess with no wind, slope or fuel in it would draw. The score to beat. */
export function plainGuess(burnable: ArrayLike<number>, n: number, starts: { col: number; row: number }[], count: number): Uint8Array {
  const near: [number, number][] = [];
  for (let i = 0; i < burnable.length; i++) {
    if (burnable[i]) near.push([Math.min(...starts.map((s) => Math.hypot((i % n) - s.col, ((i / n) | 0) - s.row))), i]);
  }
  near.sort((p, q) => p[0] - q[0]);
  const out = new Uint8Array(burnable.length);
  for (const [, i] of near.slice(0, count)) out[i] = 1;
  return out;
}
