// Where water runs on the 10 m ground: every cell sends its water to one neighbour, the steepest way down. Hollows that
// have no way out, which are mostly roads and dams across a creek whose culvert the lidar can't see, are filled to their
// lowest rim first, so water goes on through them as if every culvert were open (Barnes, Lehman and Mulla 2014,
// "priority-flood"; O'Callaghan and Mark 1984 for the steepest neighbour).

/** The map's cells sorted so that water always comes from earlier in the list: `cell`, and beside it what it needs. */
export interface Drains {
  /** Cells from west to east, and from north to south. */
  cols: number;
  rows: number;
  /** Side of a cell, m. */
  size: number;
  /** Grid cell of each place in the list, creek by creek. */
  cell: Int32Array;
  /** Place in the list the water goes to, or -1 where it leaves the map. */
  down: Int32Array;
  /** Place in the list of each grid cell. */
  at: Int32Array;
  /** Distance to the next cell, m. */
  run: Float32Array;
  /** Fall along the way down, averaged over the next few cells. */
  slope: Float32Array;
  /** Cells that drain through this one, itself included. */
  area: Float32Array;
}

/** Heights are stored in steps of 5 cm, which makes one bucket per height the quickest queue there is. */
const STEP = 0.05;
/** Water still moves where the 10 m ground looks flat (estimate). */
const FLATTEST = 0.002;
/** Cells the slope is averaged over: one cell's fall is mostly noise. */
const REACH = 4;

const DC = [1, 1, 0, -1, -1, -1, 0, 1], DR = [0, 1, 1, 1, 0, -1, -1, -1];

/** `n` is how many cells there are from west to east. */
export function drains(elev: Float32Array, n: number, size: number): Drains {
  const N = elev.length, rows = N / n;
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < N; i++) {
    if (elev[i] < low) low = elev[i];
    if (elev[i] > high) high = elev[i];
  }
  // Flood the map from its edge inward, lowest first. `from` is where each cell was reached from: its way out if it has none.
  const level = new Int32Array(N).fill(-1), from = new Int32Array(N).fill(-1);
  const heads = new Int32Array(Math.round((high - low) / STEP) + 2).fill(-1), next = new Int32Array(N);
  const tall = (i: number) => Math.round((elev[i] - low) / STEP);
  const push = (i: number, h: number) => {
    level[i] = h;
    next[i] = heads[h];
    heads[h] = i;
  };
  for (let i = 0; i < N; i++) if (i < n || i >= N - n || i % n === 0 || i % n === n - 1) push(i, tall(i));
  const popped = new Int32Array(N);
  let count = 0;
  for (let h = 0; h < heads.length; h++) while (heads[h] >= 0) {
    const i = heads[h], c = i % n, r = (i / n) | 0;
    heads[h] = next[i];
    popped[count++] = i;
    for (let d = 0; d < 8; d++) {
      const cc = c + DC[d], rr = r + DR[d], j = rr * n + cc;
      if (cc < 0 || rr < 0 || cc >= n || rr >= rows || level[j] >= 0) continue;
      from[j] = i;
      push(j, Math.max(h, tall(j)));
    }
  }
  // The steepest way down on the filled ground, or back the way the flood came where there's none.
  const down = from; // reused: cells are only read after they've been set
  const run = new Float32Array(N), first = new Int32Array(N).fill(-1), sibling = new Int32Array(N).fill(-1), outlets: number[] = [];
  for (let i = 0; i < N; i++) {
    const c = i % n, r = (i / n) | 0;
    if (c > 0 && r > 0 && c < n - 1 && r < rows - 1) {
      let steep = 0;
      for (let d = 0; d < 8; d++) {
        const j = i + DR[d] * n + DC[d], s = (level[i] - level[j]) / (d & 1 ? Math.SQRT2 : 1);
        if (s > steep) {
          steep = s;
          down[i] = j;
        }
      }
    }
    const j = down[i];
    if (j < 0) {
      outlets.push(i);
      run[i] = size;
      continue;
    }
    run[i] = size * (Math.abs(j - i) === 1 || Math.abs(j - i) === n ? 1 : Math.SQRT2);
    sibling[i] = first[j];
    first[j] = i;
  }
  // Creek by creek, upstream before downstream: walk up from each outlet, then turn the list round.
  const cell = new Int32Array(N), at = new Int32Array(N), stack: number[] = [];
  let k = N;
  for (const o of outlets) {
    stack.push(o);
    while (stack.length) {
      const i = stack.pop()!;
      cell[--k] = i;
      at[i] = k;
      for (let j = first[i]; j >= 0; j = sibling[j]) stack.push(j);
    }
  }
  const to = new Int32Array(N), area = new Float32Array(N).fill(1), away = new Float32Array(N), slope = new Float32Array(N);
  for (let q = 0; q < N; q++) {
    const i = cell[q];
    to[q] = down[i] < 0 ? -1 : at[down[i]];
    away[q] = run[i];
  }
  for (let q = 0; q < N; q++) if (to[q] >= 0) area[to[q]] += area[q];
  for (let q = 0; q < N; q++) {
    let p = q, far = 0;
    for (let s = 0; s < REACH && to[p] >= 0; s++) {
      far += away[p];
      p = to[p];
    }
    slope[q] = Math.max(FLATTEST, far ? ((level[cell[q]] - level[cell[p]]) * STEP) / far : FLATTEST);
  }
  return { cols: n, rows, size, cell, down: to, at, run: away, slope, area };
}

/** Every place in the list that drains to `q`, itself last. They stand together, just before it. */
export function upstream(d: Pick<Drains, "area">, q: number): { from: number; to: number } {
  return { from: q - d.area[q] + 1, to: q };
}
