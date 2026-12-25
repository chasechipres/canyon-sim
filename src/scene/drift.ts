// What the camera does while nobody touches it: it sways slowly to and fro around what's in the middle. Around something that's
// happening, like a fire or a storm, it also keeps the whole of it in sight, going back as it grows. It stops the moment
// someone moves the view, and never pulls it back: after a minute's rest it only sways again around whatever they chose to
// look at. It moves the camera and nothing else, so it costs what any picture costs.
import * as THREE from "three";
import { clear, natural, stand, turned } from "./grip.ts";
import type { View } from "./view.ts";

/** Something to keep in sight, in the world: its middle and how far it reaches, m. */
export interface Subject { x: number; z: number; radius: number }

/** Seconds from one side to the other and back, and how far to each side, radians. */
const ROUND = 90, SWAY = 0.42;
/** Seconds without a touch before it starts again, unless the camera is this low, among the trees and homes, m. */
const REST = 60, LOW = 60;
/** The closest it stands to something, m. On a tall screen that's further, since less fits across. */
const CLOSE = 1700;

/** How far back to stand for all of something to fit, with room around it. */
export function fits(radius: number, fov: number, aspect: number): number {
  const tall = Math.tan((fov * Math.PI) / 360), half = Math.atan(tall * Math.min(1, aspect));
  return Math.max(CLOSE * (aspect < 1 ? 1.35 : 1), (1.15 * radius) / Math.sin(half));
}

export class Drift {
  private on = false;
  private swing = 0;
  private quiet = 0;
  private look: (() => Subject | null) | null = null;
  private checked = 0;
  /** Something else moved the camera since. */
  private fresh = false;
  /** Where it's going, and where it is on the way there. */
  private want = { x: 0, z: 0, pitch: 0, far: 0 };
  private is = { x: 0, z: 0, pitch: 0, far: 0, yaw: 0, pace: 0 };

  private readonly view!: View;

  constructor(view: View, page: EventTarget = window) {
    Object.assign(this, { view });
    for (const e of ["pointerdown", "keydown", "wheel"]) page.addEventListener(e, () => (this.quiet = 0), { passive: true, capture: true });
  }

  /** Start around what's in the middle now, or around something that's happening. */
  begin(look: (() => Subject | null) | null = null) {
    if (this.view.controls.calm()) return;
    this.look = look;
    this.on = true;
    this.checked = 0;
    this.want.far = 0;
    this.take();
  }
  still() {
    this.on = false;
    this.quiet = 0;
    this.look = null;
  }
  /** From the view as it is. */
  private take() {
    const { view: { controls: { pose, reach, target } }, is } = this, [dx, dz] = turned(pose.yaw, 0, Math.cos(pose.pitch) * reach);
    target.set(pose.x + dx, pose.y - Math.sin(pose.pitch) * reach, pose.z + dz);
    Object.assign(is, { x: target.x, z: target.z, pitch: pose.pitch, far: reach, yaw: pose.yaw, pace: 0 });
    this.swing = 0;
  }

  /** Every frame. */
  tick(dt: number) {
    const { view, is, want } = this, { controls, terrain } = view;
    if (controls.busy || view.flying) return void (this.fresh = true);
    if (this.fresh) {
      this.fresh = false;
      this.take(); // it was put somewhere else meanwhile
    }
    if (!this.on) {
      this.quiet += dt;
      if (this.quiet > REST && controls.height > LOW) this.begin();
      return;
    }
    if (this.look && (this.checked -= dt) <= 0) {
      this.checked = 1;
      this.plan(this.look());
    }
    // It gets going gently, and slows down before it turns round.
    is.pace = Math.min(1, is.pace + dt / 4);
    this.swing += dt * is.pace;
    is.yaw += ((SWAY * 2 * Math.PI) / ROUND) * Math.cos((this.swing * 2 * Math.PI) / ROUND) * dt * is.pace;
    if (want.far) {
      const k = (1 - Math.exp(-dt * 0.45)) * is.pace;
      for (const q of ["x", "z", "pitch"] as const) is[q] += (want[q] - is[q]) * k;
      is.far *= (want.far / is.far) ** k;
    }
    const { target, target: { y } } = controls, ground = this.look ? terrain.heightAt(is.x, is.z) : y;
    // The ground's height as the middle moves over hills, without the bumps.
    target.set(is.x, y + (ground - y) * (1 - Math.exp(-dt)), is.z);
    const p = stand(target, is.yaw, is.pitch, is.far);
    view.camera.position.set(p.x, p.y, p.z);
  }
  private plan(s: Subject | null) {
    if (!s) return;
    const { is, want, view: { terrain, camera, controls } } = this, need = Math.min(1.2 * controls.furthest, fits(s.radius, camera.fov, camera.aspect)); // for a day's fire, a little past where a hand can go
    // Come closer once, if it's a dot from here. After that only further.
    if (!want.far) want.far = is.far > 1.5 * need ? need : is.far;
    want.far = Math.max(want.far, need);
    // A little high in the picture: the clock, and on a phone the panel, cover the bottom.
    const [dx, dz] = turned(is.yaw, 0, (camera.aspect < 1 ? -0.07 : -0.045) * want.far);
    Object.assign(want, { x: s.x + dx, z: s.z + dz });
    want.pitch = clear(terrain, { x: s.x, y: terrain.heightAt(s.x, s.z), z: s.z }, is.yaw, Math.max(0.5, natural(want.far)), want.far);
  }
}

/** The middle and reach of what has happened by now on a grid: cells of a box with the moment each was reached. Looks at a few
 * thousand of them at most. */
export function reached(at: Float32Array, wide: number, now: number): { c: number; r: number; radius: number } | null {
  const tall = at.length / Math.max(1, wide), step = Math.max(1, Math.ceil(Math.sqrt(at.length / 6000)));
  let c0 = Infinity, c1 = -1, r0 = Infinity, r1 = -1;
  for (let r = 0; r < tall; r += step) for (let c = 0; c < wide; c += step) if (at[r * wide + c] <= now) {
    c0 = Math.min(c0, c);
    c1 = Math.max(c1, c);
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r);
  }
  return c1 < 0 ? null : { c: (c0 + c1 + 1) / 2, r: (r0 + r1 + 1) / 2, radius: Math.hypot(c1 - c0 + step, r1 - r0 + step) / 2 };
}
