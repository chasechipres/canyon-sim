// A ride along one of the map's roads, for the film look: the camera goes along it at about head height, looking ahead.
import * as THREE from "three";
import type { Terrain } from "./terrain.ts";

/** Join the pieces of a road, which the map's squares cut up, into one line that starts at the end nearest `from`. */
export function joinRoad(pieces: [number, number][][], from: [number, number]): [number, number][] {
  const left = pieces.filter((l) => l.length > 1), line: [number, number][] = [], off = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let at = from;
  while (left.length) {
    const reach = (l: [number, number][]) => Math.min(off(at, l[0]), off(at, l[l.length - 1]));
    left.sort((a, b) => reach(a) - reach(b));
    if (line.length && reach(left[0]) > 30) break;
    const l = left.shift()!, way = off(at, l[0]) <= off(at, l[l.length - 1]) ? l : [...l].reverse();
    line.push(...(line.length ? way.slice(1) : way));
    at = line[line.length - 1];
  }
  return line;
}

export class Ride {
  /** Metres along the road, and how fast that grows. */
  at = 0;
  speed = 9;
  readonly length: number;
  private readonly terrain: Terrain;
  private readonly path: THREE.CatmullRomCurve3;
  private lean = 0;
  private high: number | null = null;

  /** `line` is in the world: x east, z south. A negative speed rides it backward. */
  constructor(terrain: Terrain, line: [number, number][]) {
    this.terrain = terrain;
    // Every 12 m or so, so the curve through the points is a road's and not a map's.
    const pts: THREE.Vector3[] = [];
    for (const [x, z] of line) if (!pts.length || Math.hypot(pts[pts.length - 1].x - x, pts[pts.length - 1].z - z) > 12) pts.push(new THREE.Vector3(x, 0, z));
    this.path = new THREE.CatmullRomCurve3(pts, false, "centripetal");
    this.path.arcLengthDivisions = pts.length * 12;
    this.length = this.path.getLength();
  }
  private spot(d: number): THREE.Vector3 {
    return this.path.getPointAt(THREE.MathUtils.clamp(d / this.length, 0, 1));
  }
  /** Put the camera where the ride is now, 1.7 m up and a little right of the middle. */
  move(camera: THREE.PerspectiveCamera, aim: THREE.Vector3, dt: number) {
    this.at = THREE.MathUtils.clamp(this.at + this.speed * dt, 1, this.length - 1);
    const way = Math.sign(this.speed) || 1, here = this.spot(this.at), next = this.spot(this.at + 4 * way), far = this.spot(this.at + 34 * way);
    const dir = next.clone().sub(here).normalize(), ahead = far.clone().sub(here).normalize();
    // The ground over the next few metres, evened out, so bumps in the lidar don't shake the picture.
    let h = 0;
    for (let k = -2; k <= 2; k++) {
      const p = this.spot(this.at + 2.5 * k);
      h += this.terrain.heightAt(p.x, p.z) / 5;
    }
    this.high = this.high === null || dt === 0 ? h : this.high + (h - this.high) * (1 - Math.exp(-dt * 6));
    camera.position.set(here.x - dir.z * 1.4, this.high + 1.75, here.z + dir.x * 1.4);
    aim.set(far.x, this.terrain.heightAt(far.x, far.z) + 1.5, far.z);
    const turn = dir.x * ahead.z - dir.z * ahead.x;
    this.lean += (THREE.MathUtils.clamp(turn * 0.22, -0.06, 0.06) - this.lean) * (dt === 0 ? 1 : 1 - Math.exp(-dt * 2));
    camera.lookAt(aim);
    camera.rotateZ(-this.lean);
  }
}
