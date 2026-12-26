// The map's roads as something to drive on: which one is under the car, how far off it the car is, and where the road goes from
// there. Driveways and other private ways in aren't among them. No browser or three.js here, so the tests drive the real roads.
import type { Road } from "../map/decode.ts";

export type Spot = [number, number];
/** `service` is a driveway, a car park or a gate to someone's land. */
const PRIVATE = new Set(["service", "path", "footway"]);
const PAVED = /^(motorway|trunk|primary|secondary|tertiary)/, ONE_WAY = /^(motorway|trunk)/;

/** How a road drives: pavement, an ordinary lane that may be either, or a dirt track. */
export type Feel = "paved" | "lane" | "dirt";
export interface Way {
  name: string;
  kind: string;
  width: number;
  feel: Feel;
  /** Metres right of the middle that a car keeps to. */
  lane: number;
}
/** A straight bit of a road, between two corners. */
interface Bit {
  a: number;
  b: number;
  way: Way;
  long: number;
}
/** A way to somewhere: which bit comes after each, when leaving it at its start and at its end. */
export type Trip = Map<Bit, [Bit | null, Bit | null]>;
/** A place on a road. */
export interface On {
  bit: Bit;
  way: Way;
  /** The nearest point of its middle, in the world. */
  x: number;
  z: number;
  /** Metres from there to where was asked, and to the road's edge: less than nothing is on the road. */
  off: number;
  over: number;
  /** Metres along the bit from its start. */
  along: number;
}

const CELL = 60;

export class Ways {
  readonly at: Spot[] = [];
  private readonly meets: Bit[][] = [];
  private readonly corners = new Map<string, number>();
  private readonly cells = new Map<string, Set<Bit>>();
  private readonly squares = new Set<string>();

  has(square: string): boolean {
    return this.squares.has(square);
  }

  /** Take in a square's roads. `world` turns their metres into the world's. */
  add(square: string, roads: Road[], world: (e: number, n: number) => Spot) {
    if (this.squares.has(square)) return;
    this.squares.add(square);
    for (const r of roads) {
      if (PRIVATE.has(r.kind)) continue;
      const feel: Feel = PAVED.test(r.kind) ? "paved" : r.kind === "track" ? "dirt" : "lane";
      const way: Way = { name: r.name, kind: r.kind, width: r.width, feel, lane: ONE_WAY.test(r.kind) ? r.width / 8 : r.width >= 7 ? r.width / 4 : 0 };
      for (let k = 1; k < r.line.length; k++) this.link(this.corner(world(...r.line[k - 1])), this.corner(world(...r.line[k])), way);
    }
  }
  private corner(p: Spot): number {
    const key = `${Math.round(p[0])} ${Math.round(p[1])}`; // squares cut a road at the same spot, to the decimetre
    let k = this.corners.get(key);
    if (k === undefined) {
      this.corners.set(key, (k = this.at.length));
      this.at.push(p);
      this.meets.push([]);
    }
    return k;
  }
  private link(a: number, b: number, way: Way) {
    if (a === b) return;
    const [ax, az] = this.at[a], [bx, bz] = this.at[b], bit: Bit = { a, b, way, long: Math.hypot(bx - ax, bz - az) };
    this.meets[a].push(bit);
    this.meets[b].push(bit);
    const steps = Math.ceil(bit.long / (CELL / 2));
    for (let s = 0; s <= steps; s++) {
      const key = `${Math.floor((ax + ((bx - ax) * s) / steps) / CELL)} ${Math.floor((az + ((bz - az) * s) / steps) / CELL)}`;
      let list = this.cells.get(key);
      if (!list) this.cells.set(key, (list = new Set()));
      list.add(bit);
    }
  }

  private on(bit: Bit, x: number, z: number): On {
    const [ax, az] = this.at[bit.a], [bx, bz] = this.at[bit.b], along = Math.min(bit.long, Math.max(0, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / bit.long)), t = along / bit.long;
    const px = ax + (bx - ax) * t, pz = az + (bz - az) * t, off = Math.hypot(x - px, z - pz);
    return { bit, way: bit.way, x: px, z: pz, off, over: off - bit.way.width / 2, along };
  }
  /** The road nearest to a spot, by its edge, within `reach` metres. With a heading, a road that goes that way wins over one it crosses.
   * `only` picks which roads count. */
  near(x: number, z: number, reach: number, heading?: Spot, only: (way: Way) => boolean = () => true): On | null {
    let best: On | null = null, least = Infinity;
    const R = Math.ceil((reach + CELL / 4) / CELL), c = Math.floor(x / CELL), r = Math.floor(z / CELL), seen = new Set<Bit>();
    for (let q = 0; q <= R; q++) {
      for (let j = -q; j <= q; j++) for (let i = -q; i <= q; i++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== q) continue;
        for (const bit of this.cells.get(`${c + i} ${r + j}`) ?? []) {
          if (seen.has(bit) || !only(bit.way)) continue;
          seen.add(bit);
          const p = this.on(bit, x, z);
          if (p.off > reach) continue;
          const [ax, az] = this.at[bit.a], [bx, bz] = this.at[bit.b];
          const cost = p.over + (heading ? 7 * (1 - Math.abs(((bx - ax) * heading[0] + (bz - az) * heading[1]) / bit.long)) : 0);
          if (cost < least) [least, best] = [cost, p];
        }
      }
      if (best && least < (q - 1) * CELL) break; // nothing further out can be nearer
    }
    return best;
  }

  /** Which way a road runs at a place, as seen by someone heading that way. */
  along(on: On, heading: Spot): Spot {
    const [ax, az] = this.at[on.bit.a], [bx, bz] = this.at[on.bit.b], x = (bx - ax) / on.bit.long, z = (bz - az) / on.bit.long, s = x * heading[0] + z * heading[1] < 0 ? -1 : 1;
    return [x * s, z * s];
  }

  /** The point `metres` further on, in the lane. Where roads meet it goes on as straight as it can, or leans left (1) or right (-1).
   * On a `trip` it goes the way of that. Also how sharply the road turns on the way there: radians. */
  ahead(on: On, heading: Spot, metres: number, lean = 0, trip: Trip | null = null): { x: number; z: number; turn: number; ends: boolean } {
    let { bit } = on, dir = this.along(on, heading), [ax, az] = this.at[bit.a], forward = (this.at[bit.b][0] - ax) * dir[0] + (this.at[bit.b][1] - az) * dir[1] > 0;
    let left = metres, x = on.x, z = on.z, turn = 0, ends = false, room = forward ? bit.long - on.along : on.along;
    for (let k = 0; k < 200; k++) {
      if (left <= room) {
        x += dir[0] * left;
        z += dir[1] * left;
        break;
      }
      left -= room;
      const node = forward ? bit.b : bit.a;
      [x, z] = this.at[node];
      const planned = lean ? null : trip?.get(bit)?.[forward ? 1 : 0];
      let next: Bit | null = null, best = -0.75, to: Spot = dir;
      for (const other of this.meets[node]) {
        if (other === bit || (planned && planned !== other)) continue;
        const from = other.a === node, [ex, ez] = this.at[from ? other.b : other.a], d: Spot = [(ex - x) / other.long, (ez - z) / other.long];
        const straight = d[0] * dir[0] + d[1] * dir[1], leftward = d[0] * dir[1] - d[1] * dir[0];
        const score = straight + 0.9 * lean * leftward + (other.way === bit.way ? 0.25 : other.way.name && other.way.name === bit.way.name ? 0.2 : 0);
        if (straight > -0.75 && score > best) [best, next, to] = [score, other, d];
      }
      if (!next) {
        ends = true;
        break;
      }
      turn += Math.abs(Math.acos(Math.min(1, Math.max(-1, to[0] * dir[0] + to[1] * dir[1]))));
      forward = next.a === node;
      bit = next;
      dir = to;
      room = bit.long;
    }
    // The right-hand side, which is where the driver's right is: x east, z south.
    return { x: x - dir[1] * bit.way.lane, z: z + dir[0] * bit.way.lane, turn, ends };
  }
  /** The shortest way on from here to any of some places, without turning back on the road, and which place that is.
   * Not by highway, nor round a corner too sharp to take. */
  trip(on: On, heading: Spot, goals: On[], most = 5000): { trip: Trip; to: number; long: number } | null {
    interface Leg { bit: Bit; end: 0 | 1; far: number; from: Leg | null }
    const node = ({ bit, end }: Leg) => (end ? bit.b : bit.a), [dx, dz] = this.along(on, heading), way = (bit: Bit, end: 0 | 1): Spot => {
      const [ax, az] = this.at[bit.a], [bx, bz] = this.at[bit.b], s = (end ? 1 : -1) / bit.long;
      return [(bx - ax) * s, (bz - az) * s];
    };
    const w = way(on.bit, 1), end = w[0] * dx + w[1] * dz > 0 ? 1 : 0, done = new Map<Bit, number>(), heap: Leg[] = [{ bit: on.bit, end, far: end ? on.bit.long - on.along : on.along, from: null }];
    const wanted = new Map(goals.map((g, i) => [g.bit, i]));
    while (heap.length) {
      // The nearest one first: a heap.
      const leg = heap[0], last = heap.pop()!;
      if (heap.length) {
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1].far < heap[c].far) c++;
          if (heap[c].far >= last.far) break;
          heap[i] = heap[c];
          i = c;
        }
        heap[i] = last;
      }
      const been = done.get(leg.bit) ?? 0;
      if (been & (1 << leg.end) || leg.far > most) continue;
      done.set(leg.bit, been | (1 << leg.end));
      const to = leg.from && wanted.get(leg.bit);
      if (to !== null && to !== undefined) {
        const trip: Trip = new Map();
        for (let l: Leg = leg; l.from; l = l.from) {
          const next = trip.get(l.from.bit) ?? [null, null];
          next[l.from.end] = l.bit;
          trip.set(l.from.bit, next);
        }
        return { trip, to, long: leg.far };
      }
      const at = node(leg), d = way(leg.bit, leg.end);
      for (const bit of this.meets[at]) {
        if (bit === leg.bit || ONE_WAY.test(bit.way.kind)) continue;
        const out: 0 | 1 = bit.a === at ? 1 : 0, o = way(bit, out);
        if (o[0] * d[0] + o[1] * d[1] < -0.3) continue;
        const far = leg.far + bit.long;
        let i = heap.length;
        while (i && heap[(i - 1) >> 1].far > far) {
          heap[i] = heap[(i - 1) >> 1];
          i = (i - 1) >> 1;
        }
        heap[i] = { bit, end: out, far, from: leg };
      }
    }
    return null;
  }
}
