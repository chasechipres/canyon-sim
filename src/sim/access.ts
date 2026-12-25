// Which homes still have a road out. The map's roads become chains of cells; a stretch is closed while flames too hot
// to drive past stand on or next to it. A home is cut off when no open chain leads from it to the freeway or to a road
// leaving the map. It doesn't model traffic, smoke, gates or police closures, all of which can close a road sooner.
import type { Road } from "../map/decode.ts";
import type { Structure } from "./fire.ts";

const EXIT = new Set(["motorway", "motorway_link", "trunk", "trunk_link"]);
const NOT_A_WAY_OUT = new Set(["track"]); // dirt tracks: rough, often gated

export class Access {
  readonly n: number;
  /** Road cells, and for each its neighbours in this list. */
  readonly cells: Int32Array;
  private readonly next: Int32Array[];
  private readonly exits: number[] = [];
  /** For each structure, the road cell its way out starts from, as an index into `cells`; -1 if no road is near. */
  readonly door: number[];
  private readonly open: Uint8Array;

  constructor(roads: Road[], structures: Structure[], n: number, cell: number, rows = n) {
    this.n = n;
    const wide = n * cell, tall = rows * cell;
    const index = new Map<number, number>();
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
          if (!index.has(i)) index.set(i, index.size);
          if (EXIT.has(road.kind) || c === 0 || r === 0 || c === n - 1 || r === rows - 1) exits.add(index.get(i)!);
        }
      }
    }
    this.cells = Int32Array.from(index.keys());
    this.exits = [...exits];
    this.next = Array.from(this.cells, (i) => {
      const c = i % n, r = Math.floor(i / n), out: number[] = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        if ((!dr && !dc) || c + dc < 0 || c + dc >= n) continue;
        const j = index.get((r + dr) * n + c + dc);
        if (j !== undefined) out.push(j);
      }
      return Int32Array.from(out);
    });
    this.open = new Uint8Array(this.cells.length);
    // A home's way out starts at the nearest road within 250 m that leads somewhere: long driveways aren't mapped.
    const whole = this.reachable(() => false).slice();
    const far = 250 / cell, R = Math.floor(far);
    this.door = structures.map((s) => {
      let best = -1, bd = far;
      for (let r = Math.max(0, Math.floor(s.row) - R); r <= Math.min(rows - 1, Math.ceil(s.row) + R); r++) for (let c = Math.max(0, Math.floor(s.col) - R); c <= Math.min(n - 1, Math.ceil(s.col) + R); c++) {
        const k = index.get(r * n + c), d = Math.hypot(c - s.col, r - s.row);
        if (k === undefined || !whole[k] || d > bd || (d === bd && best >= 0 && k > best) || d >= far) continue;
        bd = d;
        best = k;
      }
      return best;
    });
  }

  /** 1 for each road cell with an open way out. */
  private reachable(closed: (cell: number) => boolean): Uint8Array {
    this.open.fill(0);
    const todo: number[] = [];
    for (const k of this.exits) if (!closed(this.cells[k])) {
      this.open[k] = 1;
      todo.push(k);
    }
    while (todo.length) {
      for (const j of this.next[todo.pop()!]) {
        if (this.open[j] || closed(this.cells[j])) continue;
        this.open[j] = 1;
        todo.push(j);
      }
    }
    return this.open;
  }

  /** Fills `out` with 1 for each structure that has lost its way out. */
  cutOff(closed: (cell: number) => boolean, out: Uint8Array) {
    const open = this.reachable(closed);
    this.door.forEach((k, s) => (out[s] = k >= 0 && !open[k] ? 1 : 0));
  }
}
