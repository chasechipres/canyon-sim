// What a car meets off the road: homes, ponds, streams, radio towers and tree trunks. It slides along what's solid and never through it, so there's always
// a way back out. No browser or three.js here.
import type { Building } from "../map/decode.ts";
import type { SquareFile } from "../map/window.ts";
import type { Crown } from "./sight.ts";
import type { Spot, Ways } from "./ways.ts";

/** Metres a car keeps from a building's walls: these are people's homes. Less where a road goes by closer. */
const YARD = 8;
/** Half as wide as a stream is to drive through, m. Estimates: the map has only their middles. */
const STREAM = 1.5, RIVER = 5;
const CELL = 60;

interface Ring {
  at: Spot[];
  /** How far to stay off its edge, once someone comes near. */
  room: number | null;
}
interface Bit {
  a: Spot;
  b: Spot;
  half: number;
}
/** Which way out, 1 m long, and how far, m. */
export interface Push {
  x: number;
  z: number;
  far: number;
}
const near = ([ax, az]: Spot, [bx, bz]: Spot, x: number, z: number): Spot => {
  const dx = bx - ax, dz = bz - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return [ax + dx * t, az + dz * t];
};

/** Where the outline of a ring is nearest to a spot, how far off, m, and whether the spot is inside. */
function toRing(at: Spot[], x: number, z: number): { x: number; z: number; far: number; inside: boolean } {
  let far = Infinity, inside = false, px = 0, pz = 0;
  for (let k = 0, j = at.length - 1; k < at.length; j = k++) {
    const a = at[j], b = at[k], q = near(a, b, x, z), d = Math.hypot(q[0] - x, q[1] - z);
    if (d < far) [far, px, pz] = [d, ...q];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return { x: px, z: pz, far, inside };
}

export class Rough {
  private readonly rings = new Map<string, Set<Ring>>();
  private readonly wets = new Map<string, Set<Bit>>();
  private readonly ways: Ways;
  /** The trees around the car, kept up to date by whoever drives. */
  trees: readonly Crown[] = [];

  constructor(ways: Ways) {
    this.ways = ways;
  }

  add({ buildings, water, streams }: Pick<SquareFile, "water" | "streams"> & { buildings: Pick<Building, "ring" | "kind">[] }, world: (e: number, n: number) => Spot) {
    const put = <T>(cells: Map<string, Set<T>>, what: T, line: Spot[], room: number) => {
      const xs = line.map((p) => p[0]), zs = line.map((p) => p[1]), c = (v: number) => Math.floor(v / CELL);
      for (let i = c(Math.min(...xs) - room); i <= c(Math.max(...xs) + room); i++) for (let j = c(Math.min(...zs) - room); j <= c(Math.max(...zs) + room); j++) {
        const key = `${i} ${j}`;
        cells.get(key)?.add(what) ?? cells.set(key, new Set([what]));
      }
    };
    for (const { ring, kind } of buildings) {
      const at = ring.map((p) => world(...p));
      put(this.rings, { at, room: kind === "shed" || kind === "mast" ? 0 : null }, at, YARD + 3); // no one lives in those
    }
    for (const { ring } of water ?? []) {
      const at = ring.map((p) => world(...p));
      put(this.rings, { at, room: 0 }, at, 3);
    }
    for (const s of streams) for (let k = 1; k < s.line.length; k++) {
      const bit = { a: world(...s.line[k - 1]), b: world(...s.line[k]), half: s.kind === "river" ? RIVER : STREAM };
      put(this.wets, bit, [bit.a, bit.b], RIVER);
    }
  }

  /** Whether a spot is in a stream. */
  wet(x: number, z: number): boolean {
    for (const { a, b, half } of this.wets.get(`${Math.floor(x / CELL)} ${Math.floor(z / CELL)}`) ?? []) {
      const [px, pz] = near(a, b, x, z);
      if (Math.hypot(px - x, pz - z) < half) return true;
    }
    return false;
  }

  /** The way out for something round, `wide` metres from middle to edge, that has run into something. Null when it's clear. */
  hit(x: number, z: number, wide: number): Push | null {
    for (const r of this.rings.get(`${Math.floor(x / CELL)} ${Math.floor(z / CELL)}`) ?? []) {
      const { x: px, z: pz, far: least, inside } = toRing(r.at, x, z);
      if (!inside && least > YARD + wide) continue;
      r.room ??= this.yard(r.at);
      const far = r.room + wide + (inside ? least : -least);
      if (far <= 0) continue;
      const out = (inside ? 1 : -1) / Math.max(least, 1e-6);
      return { x: (px - x) * out, z: (pz - z) * out, far };
    }
    for (const t of this.trees) {
      // A trunk is about a 40th as thick as the tree is tall: an estimate. A stray one on a road doesn't count.
      const dx = x - t.x, dz = z - t.z, r = Math.min(0.4, Math.max(0.1, t.tall / 80)) + wide, d = Math.hypot(dx, dz);
      if (d < r && (this.ways.near(t.x, t.z, 20)?.over ?? 1) > 0.5) return d > 1e-6 ? { x: dx / d, z: dz / d, far: r - d } : { x: 1, z: 0, far: r };
    }
    return null;
  }
  /** A road can go by closer than a car would keep: it still fits. */
  private yard(at: Spot[]): number {
    let room = YARD;
    for (const [x, z] of at) room = Math.min(room, (this.ways.near(x, z, YARD + 6)?.over ?? Infinity) - 2);
    return Math.max(0.3, room);
  }
}
