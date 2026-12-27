// A camera that keeps something in the middle of the picture while it moves. Dragging swings round it, pinching or scrolling
// goes closer or further. It takes over the canyon's own mouse and touch handling while it's on, and gives the old view back.
import * as THREE from "three";
import type { View } from "../scene/view.ts";

const clamp = THREE.MathUtils.clamp;
/** Pixels a finger may wander and still be tapping. */
const SLOP = 8;

export class Chase {
  /** Where the camera stands from what it follows: which way round, how high up as an angle, and how far. */
  yaw = 0;
  pitch = 0.5;
  far = 100;
  near = 26;
  most = 6000;
  /** On an upright phone, how far over the middle of the screen what's followed is, as a share of `far`: something covers the bottom. */
  lift = 0.13;
  /** No further back than this for now: something is in the way. */
  room = Infinity;
  /** Someone tapped the canyon. */
  onTap: (x: number, y: number) => void = () => {};
  /** Someone moved it by hand. */
  onHand: () => void = () => {};
  private on = false;
  private ease = 1;
  /** Seconds it takes to get there, and how far up it goes on the way, m. */
  private lasts = 1.3;
  private over = 0;
  private readonly was = { at: new THREE.Vector3(), aim: new THREE.Vector3() };
  private readonly from = { at: new THREE.Vector3(), aim: new THREE.Vector3() };
  private readonly fingers = new Map<number, { x: number; y: number; x0: number; y0: number }>();
  private apart = 0;
  private moved = false;
  private readonly down = new THREE.Vector3();

  constructor(private readonly view: View) {
    const host = view.canvas.parentElement!, mine = <E extends Event>(f: (e: E) => void) => (e: Event) => {
      if (!this.on || e.target !== view.canvas) return;
      e.stopPropagation();
      f(e as E);
    };
    host.addEventListener("pointerdown", mine((e: PointerEvent) => {
      if (!this.fingers.size) this.moved = false;
      if (this.fingers.size < 2) this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
      this.apart = this.gap();
    }), true);
    host.addEventListener("wheel", mine((e: WheelEvent) => {
      e.preventDefault();
      this.zoom(Math.exp(clamp(e.deltaY, -200, 200) * 0.0018));
    }), { capture: true, passive: false });
    window.addEventListener("pointermove", (e) => this.move(e), true);
    const lift = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      this.fingers.delete(e.pointerId);
      this.apart = this.gap();
      if (this.on && e.type === "pointerup" && !this.moved && !this.fingers.size) this.onTap(e.clientX, e.clientY);
    };
    window.addEventListener("pointerup", lift, true);
    window.addEventListener("pointercancel", lift, true);
  }

  private gap(): number {
    const [a, b] = this.fingers.values();
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
  private zoom(by: number) {
    this.far = clamp(this.far * by, this.near, this.most);
    this.onHand();
  }
  private move(e: PointerEvent) {
    const f = this.fingers.get(e.pointerId);
    if (!f || !this.on) return;
    e.stopPropagation();
    const dx = e.clientX - f.x, dy = e.clientY - f.y, one = this.fingers.size === 1 ? 1 : 0.5;
    Object.assign(f, { x: e.clientX, y: e.clientY });
    if (!this.moved && Math.hypot(f.x - f.x0, f.y - f.y0) < SLOP && !this.apart) return;
    this.moved = true;
    const across = Math.min(innerWidth, innerHeight);
    // A finger takes hold of the picture. A mouse points where to look, here as on the map.
    this.yaw += ((e.pointerType === "touch" ? one : -one) * dx * 3.2) / across;
    this.pitch = clamp(this.pitch + (one * dy * 2.4) / across, 0.06, 1.45);
    const gap = this.gap();
    if (gap && this.apart) this.zoom(this.apart / Math.max(20, gap));
    this.apart = gap;
    this.onHand();
  }

  /** A finger or a button is down on it. */
  get held(): boolean {
    return this.fingers.size > 0;
  }
  get following(): boolean {
    return this.on;
  }
  /** Go after something new.
   * @param soar take longer to something far off, and go over what's in between */
  begin(yaw: number, pitch: number, far: number, soar = false) {
    const { camera, controls } = this.view;
    if (!this.on) {
      this.was.at.copy(camera.position);
      this.was.aim.copy(controls.target);
      this.fingers.clear();
    }
    this.view.stopFlight();
    controls.stop();
    controls.busy = true;
    this.on = true;
    this.from.at.copy(camera.position);
    this.from.aim.copy(controls.target);
    this.ease = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 0;
    [this.lasts, this.over] = [soar ? NaN : 1.3, 0];
    Object.assign(this, { yaw, pitch, far });
  }
  /** Once a frame: keep `aim` in the middle. `ahead` turns with what's followed, so the camera stays behind it. */
  hold(aim: THREE.Vector3, ahead: number, dt: number) {
    if (!this.on) return;
    const { camera, controls } = this.view, a = ahead + this.yaw, far = Math.min(this.far, this.room), level = Math.cos(this.pitch) * far;
    camera.position.set(aim.x - Math.cos(a) * level, aim.y + Math.sin(this.pitch) * far, aim.z + Math.sin(a) * level);
    controls.target.copy(aim);
    if (innerHeight > innerWidth) {
      const down = this.lift * far, tilt = Math.sin(this.pitch) * down, off = this.down.set(-Math.cos(a) * tilt, -Math.cos(this.pitch) * down, Math.sin(a) * tilt);
      camera.position.add(off);
      controls.target.add(off);
    }
    if (this.ease >= 1) return;
    if (Number.isNaN(this.lasts)) {
      const off = this.from.at.distanceTo(camera.position);
      [this.lasts, this.over] = off < 400 ? [1.3, 0] : [Math.min(4, 1.3 + off / 900), Math.min(500, 0.16 * off)];
    }
    this.ease = Math.min(1, this.ease + dt / this.lasts);
    const e = this.ease ** 2 * (3 - 2 * this.ease);
    camera.position.lerpVectors(this.from.at, camera.position, e);
    controls.target.lerpVectors(this.from.aim, controls.target, e);
    camera.position.y += this.over * Math.sin(Math.PI * e);
  }
  /** Back to the view from before, or stay here when there's somewhere else to go. */
  end(back = true) {
    if (!this.on) return;
    this.on = this.view.controls.busy = false;
    this.fingers.clear();
    if (back) this.view.flyTo(this.was.at, this.was.aim, matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
}
