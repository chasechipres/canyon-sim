// What the camera does while nobody touches it: it sways slowly to and fro around what's in the middle. It stops the moment
// someone moves the view, and never pulls it back: after a minute's rest it only sways again around whatever they chose to
// look at. It moves the camera and nothing else, so it costs what any picture costs.
import * as THREE from "three";
import { stand, turned } from "./grip.ts";
import type { View } from "./view.ts";

/** Seconds from one side to the other and back, and how far to each side, radians. */
const ROUND = 90, SWAY = 0.42;
/** Seconds without a touch before it starts again, unless the camera is this low, among the trees and homes, m. */
const REST = 60, LOW = 60;
export class Drift {
  private on = false;
  private swing = 0;
  private quiet = 0;
  /** Something else moved the camera since. */
  private fresh = false;
  private is = { x: 0, z: 0, pitch: 0, far: 0, yaw: 0, pace: 0 };

  private readonly view!: View;

  constructor(view: View, page: EventTarget = window) {
    Object.assign(this, { view });
    for (const e of ["pointerdown", "keydown", "wheel"]) page.addEventListener(e, () => (this.quiet = 0), { passive: true, capture: true });
  }

  /** Start around what's in the middle now. */
  begin() {
    if (this.view.controls.calm()) return;
    this.on = true;
    this.take();
  }
  still() {
    this.on = false;
    this.quiet = 0;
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
    const { view, is } = this, { controls } = view;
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
    // It gets going gently, and slows down before it turns round.
    is.pace = Math.min(1, is.pace + dt / 4);
    this.swing += dt * is.pace;
    is.yaw += ((SWAY * 2 * Math.PI) / ROUND) * Math.cos((this.swing * 2 * Math.PI) / ROUND) * dt * is.pace;
    const { target } = controls;
    target.set(is.x, target.y, is.z);
    const p = stand(target, is.yaw, is.pitch, is.far);
    view.camera.position.set(p.x, p.y, p.z);
  }
}
