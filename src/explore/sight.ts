// What the driver's camera and the driver get to see: how far back the camera can stand without leaves in between, and the animals
// beside the road. No browser or three.js here.
import type { Herd } from "./herd.ts";

/** A crown near the car: its middle, radius and top, m, over ground at `foot`, and whether it's a conifer, oak, aspen or maple. */
export interface Crown {
  x: number;
  z: number;
  r: number;
  tall: number;
  foot: number;
  kind: number;
}
/** Where each kind's leaves begin, as a share of its height. Conifers get narrower toward the top. Estimates. */
const BARE = [0.05, 0.05, 0.4, 0.2];
/** The camera keeps this clear of leaves, m, and never comes nearer than this. */
const ROOM = 0.2, NEAREST = 6.4;

/** How far from the car the camera can stand, up to `far`, along the way it looks from. `from` is the car and `way` points at the camera, 1 m long. */
export function clearTo(crowns: Iterable<Crown>, from: [number, number, number], way: [number, number, number], far: number): number {
  let best = far;
  for (const c of crowns) {
    const dx = c.x - from[0], dz = c.z - from[2];
    for (let d = 2; d < best; d += 0.5) {
      const y = from[1] + way[1] * d - c.foot;
      if (y > c.tall || y < BARE[c.kind] * c.tall) continue;
      const r = (c.kind ? c.r : c.r * (1 - y / c.tall)) + ROOM;
      if ((way[0] * d - dx) ** 2 + (way[2] * d - dz) ** 2 < r * r) best = d - 0.5;
    }
  }
  return Math.max(Math.min(far, NEAREST), best);
}

/** Whether no crown stands in the way from one point to another. Leaves count as solid, a little inside a crown's edge. */
export function inSight(crowns: Iterable<Crown>, eye: [number, number, number], at: [number, number, number]): boolean {
  const dx = at[0] - eye[0], dz = at[2] - eye[2], all = dx * dx + dz * dz;
  for (const c of crowns) {
    const t = ((c.x - eye[0]) * dx + (c.z - eye[2]) * dz) / all;
    if (t < 0.01 || t > 0.99) continue;
    const y = eye[1] + (at[1] - eye[1]) * t - c.foot;
    if (y > c.tall || y < BARE[c.kind] * c.tall) continue;
    const r = 0.85 * (c.kind ? c.r : c.r * (1 - y / c.tall));
    if ((eye[0] + dx * t - c.x) ** 2 + (eye[2] + dz * t - c.z) ** 2 < r * r) return false;
  }
  return true;
}

/** From how far a herd is worth pointing out, m, and how long before it's pointed out again, s. */
const SEEN = 150, AGAIN = 240;
export class Lookout {
  private readonly last = new WeakMap<Herd, number>();
  private time = 0;
  private again = 0;
  /** The herd that was pointed out last, for as long as it's near. */
  herd: Herd | null = null;

  /** The nearest herd in sight, once: null if there's none, or none that's news.
   * @param hidden whether trees or a hill are in the way of one. Asked a few times a second at most. */
  look(dt: number, herds: Iterable<Herd>, x: number, z: number, heading: [number, number], hidden: (h: Herd) => boolean): { herd: Herd; side: "left" | "right" | "ahead" } | null {
    this.time += dt;
    const off = (h: Herd) => Math.hypot(h.home[0] - x, h.home[1] - z);
    if (this.herd && off(this.herd) > SEEN * 1.2) this.herd = null;
    let best: Herd | null = null;
    for (const h of herds) if (off(h) < SEEN && (!best || off(h) < off(best)) && this.time - (this.last.get(h) ?? -1e9) > AGAIN) best = h;
    if (!best || this.time < this.again) return null;
    this.again = this.time + 0.3;
    const d = off(best), rx = (best.home[0] - x) / d, rz = (best.home[1] - z) / d, ahead = rx * heading[0] + rz * heading[1], left = rx * heading[1] - rz * heading[0];
    if (ahead < -0.2 || hidden(best)) return null; // gone by already
    this.last.set(best, this.time);
    this.herd = best;
    return { herd: best, side: ahead > 0.92 ? "ahead" : left > 0 ? "left" : "right" };
  }
}
