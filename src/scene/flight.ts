// Flying from one view to another the way a drone would: round to the new direction the short way, up and over on a long trip
// so the land stays in sight, and never through a hill.
import * as THREE from "three";
import { floor, stand, type Ground } from "./grip.ts";

type Spot = { aim: THREE.Vector3; yaw: number; pitch: number; far: number };
const spot = (at: THREE.Vector3, aim: THREE.Vector3): Spot => {
  const d = aim.clone().sub(at), level = Math.hypot(d.x, d.z);
  return { aim: aim.clone(), yaw: Math.atan2(d.x, -d.z), pitch: Math.atan2(-d.y, level), far: Math.max(1, d.length()) };
};
const mix = THREE.MathUtils.lerp;

export class Flight {
  /** How far along, 0 to 1. */
  t = 0;
  private readonly from: Spot;
  private readonly to: Spot;
  private readonly turn: number;
  private readonly rise: number;
  private readonly took: number;

  constructor(at: THREE.Vector3, aim: THREE.Vector3, toAt: THREE.Vector3, toAim: THREE.Vector3) {
    const a = (this.from = spot(at, aim)), b = (this.to = spot(toAt, toAim)), trip = Math.hypot(b.aim.x - a.aim.x, b.aim.z - a.aim.z);
    this.turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    this.rise = Math.max(0, 0.6 * trip - Math.max(a.far, b.far));
    this.took = Math.min(3, 1.2 + 0.3 * Math.log2(1 + trip / Math.min(a.far, b.far)) + 0.2 * Math.abs(Math.log(b.far / a.far)) + 0.25 * Math.abs(this.turn));
  }

  /** On by dt seconds. True once it's there. */
  step(dt: number, land: Ground, up: number, at: THREE.Vector3, aim: THREE.Vector3): boolean {
    const { from: a, to: b } = this, t = (this.t = Math.min(1, this.t + dt / this.took)), e = t * t * t * (t * (6 * t - 15) + 10), over = 4 * e * (1 - e);
    aim.lerpVectors(a.aim, b.aim, e);
    const far = Math.exp(mix(Math.log(a.far), Math.log(b.far), e)) + this.rise * over;
    const p = stand(aim, a.yaw + this.turn * e, mix(a.pitch, b.pitch, e) + (0.35 * over * this.rise) / far, far);
    at.set(p.x, t < 1 ? Math.max(p.y, floor(land, p.x, p.z) + up) : p.y, p.z);
    return t >= 1;
  }
}
