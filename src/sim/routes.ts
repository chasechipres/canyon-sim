// The way the fire's front came: from the place farthest from where it started, back cell by cell to whatever lit each one.
// The fire notes that as it burns, embers included, so this is the simulated fire's own path and not a guess from its shape.

/** Cells across and down to the cell the fire came from, in one number. 0 when it came from nowhere: where it was lit. */
export const packStep = (across: number, down: number) => (across << 16) | (down & 0xffff);

/** Column, row, time in seconds, and 1 where an ember carried the fire to this cell; from the start to the head. */
export type Route = Float32Array;

/** Routes shorter than this aren't worth a line on the map, m. */
const SHORTEST = 80;
const MOST = 4;

export interface Burnt {
  readonly n: number;
  readonly cell: number;
  readonly litAt: ArrayLike<number>;
  readonly cameFrom: ArrayLike<number>;
  /** The part of the map that has burned. c1 is below zero when nothing has. */
  readonly touched: { c0: number; r0: number; c1: number; r1: number };
  readonly events: readonly { kind: string; col?: number; row?: number }[];
}

/** One route for each place the fire was started, the longest first.
 * @param heads where the last ones ended: a head stays near there while it's still about as far out as any */
export function routes(f: Burnt, heads: [number, number][] = []): Route[] {
  const { n, cell, litAt, cameFrom, touched: { c0, r0, c1, r1 } } = f;
  if (c1 < 0) return [];
  const w = c1 - c0 + 1, h = r1 - r0 + 1, starts = f.events.filter((e) => e.kind === "start" && e.col !== undefined).map((e) => [e.col!, e.row!] as const);
  if (!starts.length) return [];
  const before = (i: number) => {
    const v = cameFrom[i];
    return v ? i + ((v << 16) >> 16) * n + (v >> 16) : -1;
  };
  // Which start each cell's fire goes back to. Roofs and tanks light the ground without saying what lit them: those go with the
  // nearest start.
  const root = new Int8Array(w * h).fill(-1), way: number[] = [];
  const nearest = (c: number, r: number) => starts.reduce((a, s, k) => (Math.hypot(s[0] - c, s[1] - r) < Math.hypot(starts[a][0] - c, starts[a][1] - r) ? k : a), 0);
  const own = new Map(starts.map(([c, r], k) => [r * n + c, k]));
  const at = (i: number) => (((i / n) | 0) - r0) * w + (i % n) - c0;
  const far = starts.map(() => 0);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    let i = r * n + c;
    if (!(litAt[i] < Infinity)) continue;
    way.length = 0;
    let found = -1;
    while (found < 0) {
      if (root[at(i)] >= 0) found = root[at(i)];
      else {
        way.push(i);
        const b = before(i);
        if (b < 0) found = own.get(i) ?? nearest(i % n, (i / n) | 0);
        else i = b;
      }
    }
    for (const q of way) root[at(q)] = found;
    far[found] = Math.max(far[found], Math.hypot(c - starts[found][0], r - starts[found][1]));
  }
  const out: { far: number; route: Route }[] = [];
  starts.forEach(([sc, sr], k) => {
    if (far[k] * cell < SHORTEST) return;
    // The farthest cell, or one nearly as far that's nearer to where the last route ended.
    let head = -1, best = Infinity;
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      if (root[(r - r0) * w + c - c0] !== k) continue;
      const d = Math.hypot(c - sc, r - sr);
      if (d < 0.93 * far[k]) continue;
      const score = heads.length ? Math.min(...heads.map(([a, b]) => Math.hypot(a - c, b - r))) + (far[k] - d) : far[k] - d;
      if (score < best) [best, head] = [score, r * n + c];
    }
    const back: number[] = [];
    for (let i = head, left = w * h; i >= 0 && left; left--) {
      let from = before(i), jump = from >= 0 && Math.max(Math.abs((from % n) - (i % n)), Math.abs(((from / n) | 0) - ((i / n) | 0))) > 2;
      if (from < 0 && !own.has(i)) {
        from = lastBurning(f, i);
        jump = from >= 0;
      }
      back.push(jump ? 1 : 0, litAt[i], (i / n) | 0, i % n);
      i = from;
    }
    out.push({ far: far[k], route: Float32Array.from(back.reverse()) });
  });
  return out.sort((a, b) => b.far - a.far).slice(0, MOST).map((o) => o.route);
}

/** The nearest cell that had caught before this one. */
function lastBurning({ n, litAt, touched: { c0, r0, c1, r1 } }: Burnt, i: number): number {
  let best = -1, d = Infinity;
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const j = r * n + c, e = Math.hypot(c - (i % n), r - ((i / n) | 0));
    if (litAt[j] < litAt[i] && e < d) [d, best] = [e, j];
  }
  return best;
}
