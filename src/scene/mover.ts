// Moves the camera for whoever is moving it: fingers (touch.ts), the mouse and the keys (mouse.ts). They say what's held and
// where it went; this keeps it on the map and above the ground, carries on after a flick, and tells a tap from a double one.
import * as THREE from "three";
import { FAR, NEAR, TILT, about, ahead, back, floor, follow, glance, grab, pivot, range, swing, turned, type Grip, type Ground, type Pose, type Screen } from "./grip.ts";

/** Milliseconds: the wait for a second tap. */
export const AGAIN = 280;
/** Seconds a flick takes to die down, roughly. */
const FADE = 0.3;
/** How far past where anyone may go the view gives, the less the further, m, and seconds it takes to come back from there, roughly. By eye. */
const GIVE = 350, HOME = 0.25;
/** Seconds a wheel's step takes to arrive, roughly. */
const SOFT = 0.07;
const clamp = THREE.MathUtils.clamp;

/** Where the ground is held now, in pixels, and how far it has been zoomed (a logarithm) and turned. */
export type Held = { x: number; y: number; zoom: number; twist: number };

export class Mover {
  /** What the camera looks at. */
  readonly target = new THREE.Vector3();
  /** How far back it may go, m. */
  furthest = FAR;
  /** Something else moves the camera, like the one that follows the car. */
  busy = false;
  /** A tap or a click, in pixels on the page. */
  onTap: (x: number, y: number) => void = () => {};
  /** Someone moved the view. */
  onHand: () => void = () => {};
  /** Someone used two fingers, so they know how. */
  onTwo: () => void = () => {};
  /** Fly somewhere: north up, looking straight down, or the whole canyon. */
  onFly: (to: "north" | "down" | "home") => void = () => {};
  private grip: Grip | null = null;
  private held: Held = { x: 0, y: 0, zoom: 0, twist: 0 };
  /** The last tenth of a second, for flicks. */
  private trail: (Held & { at: number })[] = [];
  private from: { pose: Pose; far: number } | null = null;
  private tapped: { x: number; y: number; at: number } | null = null;
  /** Carrying on after letting go: metres a second, zoom and turn a second. */
  private glide: { x: number; z: number; zoom: number; twist: number; t: number } | null = null;
  /** A double tap's zoom, 0 to 1, and which way. */
  private leap: { t: number; by: number } | null = null;
  /** Where the wheel is taking the zoom. */
  private roll: number | null = null;

  // Not in the constructor's arguments: the tests run this file as it is, and Node can't take that shorthand.
  readonly canvas!: HTMLElement;
  private readonly camera!: THREE.PerspectiveCamera;
  private readonly land!: Ground;
  /** How close to the ground the camera may come, m. */
  private readonly up!: () => number;
  /** Whether to leave out what moves by itself. */
  readonly calm!: () => boolean;
  constructor(canvas: HTMLElement, camera: THREE.PerspectiveCamera, land: Ground, up: () => number, calm: () => boolean = () => false) {
    Object.assign(this, { canvas, camera, land, up, calm });
  }

  /** Let go of everything: something else moves the camera now. */
  stop() {
    this.glide = this.leap = this.grip = this.from = this.roll = null;
  }
  /** Stop what's still moving by itself. */
  rest() {
    this.glide = this.leap = this.roll = null;
  }

  // ---------------------------------------------------------------- taps
  /** A finger or a button came down: whether that's the second of a double tap. Another place passes the first one on. */
  second(x: number, y: number): boolean {
    const t = this.tapped;
    if (t && Math.hypot(t.x - x, t.y - y) < 40) {
      this.tapped = null;
      return true;
    }
    this.passOn();
    return false;
  }
  tap(x: number, y: number) {
    this.tapped = { x, y, at: performance.now() };
  }
  /** It wasn't a tap after all. */
  forget() {
    this.tapped = null;
  }
  private passOn() {
    const t = this.tapped;
    this.tapped = null;
    if (t) this.onTap(t.x, t.y);
  }

  // ---------------------------------------------------------------- the camera
  private get screen(): Screen {
    const tall = Math.tan((this.camera.fov * Math.PI) / 360);
    return { tall, wide: tall * this.camera.aspect, far: this.furthest };
  }
  /** A point on the page, as -1 to 1 across and up the picture. */
  private at(x: number, y: number): [number, number] {
    const b = this.canvas.getBoundingClientRect();
    return [((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2];
  }
  get pose(): Pose {
    const { position: p } = this.camera, d = this.target.clone().sub(p), level = Math.hypot(d.x, d.z);
    return { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(d.x, -d.z), pitch: clamp(Math.atan2(-d.y, level), ...TILT) };
  }
  /** How far ahead the spot is that the view turns about. */
  get reach(): number {
    const { pose } = this;
    return pivot(this.land, pose, ahead(this.land, pose, this.screen));
  }
  /** Camera height over the ground, m. */
  get height(): number {
    const { x, y, z } = this.camera.position;
    return y - this.land.heightAt(x, z);
  }
  place(p: Pose) {
    const { land } = this, far = ahead(land, p, this.screen), out = land.past(...about(land, p));
    // Past where anyone may go it gives less and less, like pulling on a rubber band.
    const by = Math.max(0, out.by), over = by - GIVE * (1 - Math.exp(-by / GIVE)), x = p.x - over * out.x, z = p.z - over * out.z;
    const under = land.heightAt(x, z);
    this.camera.position.set(x, clamp(p.y, under + this.up(), under + this.furthest), z);
    const d = clamp(far, NEAR, 0.94 * this.furthest), [ax, az] = turned(p.yaw, 0, Math.cos(p.pitch) * d);
    this.target.set(ax, -Math.sin(p.pitch) * d, az).add(this.camera.position);
  }

  // ---------------------------------------------------------------- holding, turning, letting go
  /** Take hold of the ground under a point. */
  hold(x: number, y: number) {
    this.onHand();
    this.rest();
    this.held = { x, y, zoom: 0, twist: 0 };
    this.trail = [];
    this.grip = grab(this.land, this.pose, this.screen, ...this.at(x, y));
  }
  /** It's held here now. What isn't said stays as it was. */
  drag(to: Partial<Held>) {
    const at = performance.now();
    this.held = { ...this.held, ...to };
    this.trail = [...this.trail.filter((q) => at - q.at < 100), { ...this.held, at }];
    this.place(this.wanted(this.held));
  }
  get twist(): number {
    return this.held.twist;
  }
  private wanted(h: Held): Pose {
    return follow(this.land, this.grip!, this.screen, ...this.at(h.x, h.y), Math.exp(h.zoom), h.twist, this.up());
  }
  /** Start turning and tilting from here. */
  take() {
    this.onHand();
    this.stop();
    const pose = this.pose;
    this.from = { pose, far: pivot(this.land, pose, ahead(this.land, pose, this.screen)) };
  }
  /** Turned and tilted this much since then, about the middle of the picture, or on the spot. Down is more. */
  swing(turn: number, by: number, onSpot = false) {
    const { pose, far } = this.from!;
    this.place(onSpot ? glance(pose, turn, by) : swing(this.land, pose, far, turn, by, this.up()));
  }

  /** A wheel's step or a trackpad's scroll, toward the ground under the pointer. */
  scroll(x: number, y: number, by: number) {
    if (this.roll === null || Math.hypot(x - this.held.x, y - this.held.y) > 3) {
      const left = this.roll === null ? 0 : this.roll - this.held.zoom;
      this.hold(x, y);
      this.roll = left;
    }
    const [least, most] = range(this.grip!, this.screen);
    this.roll = clamp(this.roll + by, Math.log(least), Math.log(most));
  }

  /** Let go, and carry on for a moment if it was a flick. */
  fling() {
    const first = this.trail[0], last = this.trail.at(-1), took = first && last ? (last.at - first.at) / 1000 : 0;
    if (took < 0.015 || !this.grip || this.calm()) return;
    const rate = (k: keyof Held, most: number) => clamp((last![k] - first![k]) / took, -most, most);
    // Pixels a second into metres a second here, so a flick toward the horizon doesn't speed up on its way.
    const vx = rate("x", 4000), vy = rate("y", 4000), a = this.wanted(this.held), b = this.wanted({ ...this.held, x: this.held.x + vx / 1000, y: this.held.y + vy / 1000 });
    let x = (b.x - a.x) * 1000, z = (b.z - a.z) * 1000;
    const most = 8 * Math.max(40, a.y - this.land.heightAt(a.x, a.z)), slower = Math.min(1, most / Math.max(1, Math.hypot(x, z)));
    x *= slower;
    z *= slower;
    if (Math.hypot(vx, vy) < 60) x = z = 0;
    const zoom = rate("zoom", 4), twist = rate("twist", 3);
    this.glide = { x, z, zoom: Math.abs(zoom) > 0.4 ? zoom : 0, twist: Math.abs(twist) > 0.3 ? twist : 0, t: 0 };
  }
  /** Come twice as close to a spot on the screen, or go twice as far away. */
  jump(x: number, y: number, by: 1 | -1) {
    this.hold(x, y);
    this.leap = { t: 0, by };
  }

  /** Keys held down, each way -1 to 1: right, ahead, turn, tilt down, zoom out. */
  drive(right: number, on: number, turn: number, tilt: number, out: number, dt: number) {
    this.onHand();
    this.stop();
    const { land } = this, up = this.up(), pose = this.pose, far = ahead(land, pose, this.screen), pace = 0.7 * back(land, pose, far) * dt;
    if (turn || tilt) return this.place(swing(land, pose, pivot(land, pose, far), turn * dt, 0.7 * tilt * dt, up));
    if (out) {
      const b = this.canvas.getBoundingClientRect();
      this.hold(b.left + b.width / 2, b.top + b.height / 2);
      this.place(this.wanted({ ...this.held, zoom: 1.5 * out * dt }));
      return this.stop();
    }
    const [dx, dz] = turned(pose.yaw, right * pace, on * pace), x = pose.x + dx, z = pose.z + dz;
    this.place({ ...pose, x, z, y: Math.max(pose.y, floor(land, x, z) + up) });
  }

  /** Once a frame. */
  update(dt: number) {
    if (this.tapped && performance.now() - this.tapped.at > AGAIN) this.passOn();
    this.carry(dt);
    if (this.busy) return;
    const out = this.land.past(...about(this.land, this.pose)), back = out.by * (1 - Math.exp(-dt / HOME));
    if (out.by <= 0) return;
    if (this.glide) this.glide.t += 3 * dt; // a flick dies down sooner out there
    const eye = this.camera.position;
    for (const p of [eye, this.target]) p.set(p.x - back * out.x, p.y, p.z - back * out.z);
    eye.y = Math.max(eye.y, this.land.heightAt(eye.x, eye.z) + this.up());
  }
  /** Whatever still moves by itself. */
  private carry(dt: number) {
    if (!this.grip) return;
    if (this.leap) {
      const { leap } = this;
      leap.t = this.calm() ? 1 : Math.min(1, leap.t + dt / 0.3);
      this.place(this.wanted({ ...this.held, zoom: -leap.by * Math.LN2 * leap.t * (2 - leap.t) }));
      if (leap.t === 1) this.leap = null;
    } else if (this.roll !== null) {
      const { held } = this, left = this.roll - held.zoom;
      held.zoom = Math.abs(left) < 0.002 ? this.roll : held.zoom + left * (1 - Math.exp(-dt / SOFT));
      this.place(this.wanted(held));
      if (held.zoom === this.roll) this.roll = null;
    } else if (this.glide) {
      const { glide: g, held: h, grip } = this, before = 1 - Math.exp(-g.t / FADE);
      g.t += dt;
      const gone = 1 - Math.exp(-g.t / FADE);
      grip.x += g.x * FADE * (gone - before);
      grip.z += g.z * FADE * (gone - before);
      this.place(this.wanted({ ...h, zoom: h.zoom + g.zoom * FADE * gone, twist: h.twist + g.twist * FADE * gone }));
      if (g.t > 6 * FADE) this.glide = null;
    }
  }
}
