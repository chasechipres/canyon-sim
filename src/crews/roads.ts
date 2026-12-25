// The way in: which road leads to a place, from the freeway or the edge of the map. For showing engines and crews drive in.
import type { Road } from "../map/decode.ts";

export type Spot = [number, number];
/** Same as in sim/access.ts. */
const EXIT = new Set(["motorway", "motorway_link", "trunk", "trunk_link"]), NOT_A_WAY_IN = new Set(["track", "path", "footway"]);

export class Roads {
  /** Corners of the roads in the world, x and z. */
  readonly at: Spot[] = [];
  /** For each corner, the next one toward the way out; -1 at the way out, -2 if none leads there. */
  private readonly next: Int32Array;

  /** @param wide size of the fire window, east to west, that the roads' metres count across  @param tall and south to north  @param world its metres to the world's */
  constructor(roads: Road[], wide: number, tall: number, world: (e: number, n: number) => Spot) {
    const index = new Map<string, number>(), links: [number, number][][] = [], out: number[] = [];
    const node = ([x, y]: Spot) => {
      const key = `${Math.round(x)} ${Math.round(y)}`;
      let k = index.get(key);
      if (k === undefined) {
        index.set(key, (k = this.at.length));
        this.at.push(world(x, y));
        links.push([]);
      }
      return k;
    };
    const inside = ([x, y]: Spot) => x >= 0 && y >= 0 && x < wide && y < tall;
    for (const road of roads) {
      if (NOT_A_WAY_IN.has(road.kind)) continue;
      const exit = EXIT.has(road.kind);
      for (let k = 1; k < road.line.length; k++) {
        const a = road.line[k - 1], b = road.line[k];
        if (!inside(a) && !inside(b)) continue;
        const p = node(a), q = node(b), far = Math.hypot(a[0] - b[0], a[1] - b[1]);
        links[p].push([q, far]);
        links[q].push([p, far]);
        if (exit || !inside(a)) out.push(p);
        if (exit || !inside(b)) out.push(q);
      }
    }
    // Outward from every way out at once, nearest first.
    this.next = new Int32Array(this.at.length).fill(-2);
    const far = new Float64Array(this.at.length).fill(Infinity), heap: [number, number][] = [];
    const push = (d: number, k: number) => {
      let i = heap.push([d, k]) - 1;
      for (; i && heap[(i - 1) >> 1][0] > d; i = (i - 1) >> 1) heap[i] = heap[(i - 1) >> 1];
      heap[i] = [d, k];
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= last[0]) break;
          heap[i] = heap[c];
          i = c;
        }
        heap[i] = last;
      }
      return top;
    };
    for (const k of out) if (far[k]) {
      far[k] = 0;
      this.next[k] = -1;
      push(0, k);
    }
    while (heap.length) {
      const [d, k] = pop();
      if (d > far[k]) continue;
      for (const [j, w] of links[k]) if (d + w < far[j]) {
        far[j] = d + w;
        this.next[j] = k;
        push(d + w, j);
      }
    }
  }

  /** The nearest corner to a spot that has a way out and suits, or -1. */
  near([x, z]: Spot, suits: (at: Spot) => boolean, most = 4000): number {
    const close = this.at.map((p, k): [number, number] => [Math.hypot(p[0] - x, p[1] - z), k]).filter(([d, k]) => d < most && this.next[k] !== -2).sort((a, b) => a[0] - b[0]);
    return close.find(([, k]) => suits(this.at[k]))?.[1] ?? -1;
  }

  /** The last `metres` of the way in to a corner, ending there. */
  wayIn(k: number, metres: number): Spot[] {
    const way: Spot[] = [this.at[k]];
    for (let left = metres; left > 0 && this.next[k] >= 0; ) {
      const a = this.at[k], b = this.at[(k = this.next[k])], d = Math.hypot(a[0] - b[0], a[1] - b[1]), share = Math.min(1, left / Math.max(d, 1e-6));
      way.push([a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]);
      left -= d;
    }
    return way.reverse();
  }
}
