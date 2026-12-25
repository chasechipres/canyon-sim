// Which homes still have a road out. The map's roads become chains of cells; a stretch is closed while flames too hot
// to drive past stand on or next to it. A home is cut off when no open chain leads from it to the freeway or to a road
// leaving the map. It doesn't model traffic, smoke, gates or police closures, all of which can close a road sooner.
import type { Road } from "../map/decode.ts";
import type { Structure } from "./fire.ts";

const EXIT = new Set(["motorway", "motorway_link", "trunk", "trunk_link"]);
const NOT_A_WAY_OUT = new Set(["track"]); // dirt tracks: rough, often gated

/** Cells along one side of a block of the window. */
export const BLOCK = 8;

export class Access {
  readonly n: number;
  /** Road cells, and the neighbours of each in this list: those of cell k are next[first[k]] up to next[first[k + 1]]. */
  readonly cells: Int32Array;
  private readonly next: Int32Array;
  private readonly first: Int32Array;
  private readonly todo: Int32Array;
  private readonly exits: number[] = [];
  /** For each structure, the road cell its way out starts from, as an index into `cells`; -1 if no road is near. */
  readonly door: number[];
  private readonly open: Uint8Array;
  /** Which road cells were closed when it was last worked out, and where the answer went. */
  private readonly shut: Uint8Array;
  private closed: number[] = [];
  private told: Uint8Array | null = null;
  /** The road cells of each block of the window: those of block b are inBlock[from[b]] up to inBlock[from[b + 1]]. */
  private readonly inBlock: Int32Array;
  private readonly from: Int32Array;

  constructor(roads: Road[], structures: Structure[], n: number, cell: number, rows = n) {
    this.n = n;
    const wide = n * cell, tall = rows * cell;
    /** Each cell's place in the list of road cells, plus one. */
    const index = new Int32Array(n * rows), cells: number[] = [];
    const exits = new Set<number>();
    for (const road of roads) {
      if (NOT_A_WAY_OUT.has(road.kind)) continue;
      for (let k = 1; k < road.line.length; k++) {
        const [x0, y0] = road.line[k - 1], [x1, y1] = road.line[k];
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (cell * 0.4)));
        for (let s = 0; s <= steps; s++) {
          const x = x0 + ((x1 - x0) * s) / steps, y = y0 + ((y1 - y0) * s) / steps;
          if (x < 0 || y < 0 || x >= wide || y >= tall) continue;
          const c = Math.floor(x / cell), r = rows - 1 - Math.floor(y / cell), i = r * n + c;
          if (!index[i]) index[i] = cells.push(i);
          if (EXIT.has(road.kind) || c === 0 || r === 0 || c === n - 1 || r === rows - 1) exits.add(index[i] - 1);
        }
      }
    }
    this.cells = Int32Array.from(cells);
    this.exits = [...exits];
    const out: number[] = [];
    this.first = new Int32Array(cells.length + 1);
    this.todo = new Int32Array(cells.length);
    cells.forEach((i, k) => {
      const c = i % n, r = Math.floor(i / n);
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if ((!dr && !dc) || c + dc < 0 || c + dc >= n || r + dr < 0 || r + dr >= rows) continue;
        const j = index[(r + dr) * n + c + dc];
        if (j) out.push(j - 1);
      }
      this.first[k + 1] = out.length;
    });
    this.next = Int32Array.from(out);
    const across = Math.ceil(n / BLOCK), block = this.cells.map((i) => ((i / n / BLOCK) | 0) * across + (((i % n) / BLOCK) | 0));
    this.inBlock = Int32Array.from(block.keys()).sort((a, b) => block[a] - block[b]);
    this.from = new Int32Array(across * Math.ceil(rows / BLOCK) + 1);
    for (const b of block) this.from[b + 1]++;
    for (let b = 1; b < this.from.length; b++) this.from[b] += this.from[b - 1];
    this.open = new Uint8Array(this.cells.length);
    this.shut = new Uint8Array(this.cells.length);
    // A home's way out starts at the nearest road within 250 m that leads somewhere: long driveways aren't mapped.
    const whole = this.reachable(() => false).slice();
    const far = 250 / cell, R = Math.floor(far);
    this.door = structures.map((s) => {
      let best = -1, bd = far;
      for (let r = Math.max(0, Math.floor(s.row) - R); r <= Math.min(rows - 1, Math.ceil(s.row) + R); r++) for (let c = Math.max(0, Math.floor(s.col) - R); c <= Math.min(n - 1, Math.ceil(s.col) + R); c++) {
        const k = index[r * n + c] - 1;
        if (k < 0 || !whole[k]) continue;
        const d = Math.hypot(c - s.col, r - s.row);
        if (d > bd || (d === bd && best >= 0 && k > best) || d >= far) continue;
        bd = d;
        best = k;
      }
      return best;
    });
  }

  /** 1 for each road cell with an open way out. */
  private reachable(closed: (cell: number, k: number) => boolean): Uint8Array {
    const { cells, next, first, todo, open } = this;
    let left = 0;
    open.fill(0);
    for (const k of this.exits) if (!closed(cells[k], k)) {
      open[k] = 1;
      todo[left++] = k;
    }
    while (left) {
      const k = todo[--left];
      for (let q = first[k]; q < first[k + 1]; q++) {
        const j = next[q];
        if (open[j] || closed(cells[j], j)) continue;
        open[j] = 1;
        todo[left++] = j;
      }
    }
    return open;
  }

  /** Fills `out` with 1 for each structure that has lost its way out.
   * @param busy for each block of the window, whether anything in it or beside it could close a road; all of them if left out */
  cutOff(closed: (cell: number) => boolean, out: Uint8Array, busy?: Uint8Array) {
    const { cells, shut, inBlock, from } = this, now: number[] = [];
    for (let b = 0; b < from.length - 1; b++) if (!busy || busy[b]) for (let q = from[b]; q < from[b + 1]; q++) if (closed(cells[inBlock[q]])) now.push(inBlock[q]);
    // The search is long, and the answer only changes when a road closes or opens.
    if (this.told === out && now.length === this.closed.length && now.every((k) => shut[k])) return;
    for (const k of this.closed) shut[k] = 0;
    for (const k of now) shut[k] = 1;
    this.closed = now;
    this.told = out;
    const open = this.reachable((_, k) => shut[k] > 0);
    this.door.forEach((k, s) => (out[s] = k >= 0 && !open[k] ? 1 : 0));
  }
}
