// Moving around with fingers, the way Google Earth does it: the ground stays under them. One finger moves; two pinch to zoom,
// twist to turn, or slide up and down together to tilt; a double tap zooms in, and holding its second tap and sliding zooms
// either way. Mouse and trackpad stay with OrbitControls. A tap is passed on once it can't become a double tap.
import * as THREE from "three";

/** The part of the terrain this needs. */
export interface Ground {
  readonly edge: { west: number; north: number; east: number; south: number };
  heightAt(x: number, z: number): number;
  hit(ray: THREE.Ray): THREE.Vector3 | null;
}

/** Where the camera stands and faces: yaw clockwise from north, pitch down from level, in radians. */
interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }

/** A piece of ground held by the fingers. The pose follows from where they are now, not from the steps they took there, so
 * going back to where they began brings back the same view. */
export interface Grip {
  /** Where it is. For ground seen at a flat angle, near enough. */
  x: number; z: number; y: number;
  /** Camera height over it, and the camera's distance from the plane the fingers slide on. */
  over: number; off: number;
  /** How far that plane leans toward the camera. Level ground seen from low down would race away under a finger. */
  lean: number;
  far: number; yaw: number; pitch: number;
}

/** Fingers move ground seen at a flatter angle than this as if it were seen at it. */
const FLAT = 0.3, FLATTEST = 0.17;
/** Lowest and highest the view tilts: nearly level, and straight down. OrbitControls stops at 0.047. */
export const TILT: [number, number] = [0.06, 1.55];
const NEAR = 30, FAR = 16000;
/** Pixels a finger may wander and still be tapping. */
const SLOP = 8;
/** Milliseconds: the wait for a second tap, and the longest touch that's still a tap. */
export const AGAIN = 280;
const LONGEST = 600;
/** Seconds a flick takes to die down, roughly. */
const FADE = 0.3;
const clamp = THREE.MathUtils.clamp;

type Screen = { tall: number; wide: number; far?: number }; // half the view's height and width at one metre, and the furthest it goes back

/** Where a finger is on the plane it slides on: metres to the right and ahead of the camera. x and y are -1 to 1, y up. */
function reach(g: Pick<Grip, "off" | "lean" | "pitch">, s: Screen, x: number, y: number): [number, number] {
  const ty = y * s.tall, down = g.pitch - Math.atan(ty) + g.lean, k = Math.max(down, FLATTEST);
  // Past the flattest angle, on at the same rate instead of off to the horizon.
  return [((x * s.wide) / Math.hypot(1, ty)) * (g.off / Math.sin(k)), g.off / Math.tan(k) + (g.off / Math.sin(k) ** 2) * (k - down)];
}
const turned = (yaw: number, right: number, ahead: number): [number, number] => [Math.cos(yaw) * right + Math.sin(yaw) * ahead, Math.sin(yaw) * right - Math.cos(yaw) * ahead];

const ray = new THREE.Ray();
function look(p: Pose, s: Screen, x: number, y: number): THREE.Ray {
  const ty = y * s.tall, [dx, dz] = turned(p.yaw, x * s.wide, Math.cos(p.pitch) + ty * Math.sin(p.pitch));
  ray.origin.set(p.x, p.y, p.z);
  ray.direction.set(dx, ty * Math.cos(p.pitch) - Math.sin(p.pitch), dz).normalize();
  return ray;
}

/** The highest ground right around a spot. */
function floor(land: Ground, x: number, z: number): number {
  return Math.max(land.heightAt(x, z), land.heightAt(x + 6, z), land.heightAt(x - 6, z), land.heightAt(x, z + 6), land.heightAt(x, z - 6));
}

/** Where a ray meets the ground, but not the cut side of the map, seen from outside it. */
function meet(land: Ground, r: THREE.Ray): THREE.Vector3 | null {
  const hit = land.hit(r);
  return hit && hit.y > land.heightAt(hit.x, hit.z) - 5 ? hit : null;
}

/** Take hold of the ground under a point on the screen. */
export function grab(land: Ground, p: Pose, s: Screen, x: number, y: number): Grip {
  const r = look(p, s, x, y), hit = meet(land, r), ty = y * s.tall, down = p.pitch - Math.atan(ty), lean = Math.max(0, FLAT - down);
  const up = Math.max(5, p.y - land.heightAt(p.x, p.z));
  let off = up, over = up, far = up / Math.sin(FLAT); // sky: as if the ground came up to meet the finger
  if (hit) {
    far = hit.distanceTo(r.origin);
    // From low down, a far mountain moves at the pace of something closer, or the ground nearby would fly past.
    const most = Math.max(1500, 40 * up), share = Math.min(1, most / far);
    far *= share;
    over = (p.y - hit.y) * share;
    off = far * (Math.hypot(1, ty) / Math.hypot(1, ty, x * s.wide)) * Math.sin(down + lean);
  }
  const [dx, dz] = turned(p.yaw, ...reach({ off, lean, pitch: p.pitch }, s, x, y));
  return { x: p.x + dx, z: p.z + dz, y: p.y - over, over, off, lean, far, yaw: p.yaw, pitch: p.pitch };
}

/** Where the camera has to be for that ground to be under x, y, at `scale` times the distance and turned by `twist`. */
export function follow(land: Ground, g: Grip, s: Screen, x: number, y: number, scale: number, twist: number, up: number): Pose {
  const near = clamp(scale, Math.min(1, NEAR / g.far), Math.max(1, (s.far ?? FAR) / Math.max(g.far, g.over))), yaw = g.yaw - twist;
  let over = g.over * near, off = g.off * near, p: Pose;
  for (let k = 0; ; k++) {
    const [dx, dz] = turned(yaw, ...reach({ off, lean: g.lean, pitch: g.pitch }, s, x, y));
    p = { x: g.x - dx, y: g.y + over, z: g.z - dz, yaw, pitch: g.pitch };
    const short = floor(land, p.x, p.z) + up - p.y;
    if (short <= 0) break;
    p.y += short;
    if (k === 4) break;
    // A hill in the way: go over it, still holding on.
    over += short;
    if (!g.lean) off += short;
  }
  return p;
}

/** Tilt about a point `far` metres ahead, staying above the ground. */
export function tilt(land: Ground, from: Pose, far: number, by: number, up: number): Pose {
  const pitch = clamp(from.pitch + by, ...TILT), [ax, az] = turned(from.yaw, 0, Math.cos(from.pitch) * far), [bx, bz] = turned(from.yaw, 0, Math.cos(pitch) * far);
  const aim = from.y - Math.sin(from.pitch) * far, p = { x: from.x + ax - bx, y: aim + Math.sin(pitch) * far, z: from.z + az - bz, yaw: from.yaw, pitch };
  const least = floor(land, p.x, p.z) + up;
  if (p.y < least) {
    p.y = least;
    p.pitch = clamp(Math.atan2(least - aim, Math.cos(pitch) * far), ...TILT);
  }
  return p;
}

/** How far ahead the middle of the picture is. */
function ahead(land: Ground, p: Pose, s: Screen): number {
  const hit = meet(land, look(p, s, 0, 0));
  return hit ? hit.distanceTo(ray.origin) : Math.max(5, p.y - land.heightAt(p.x, p.z)) / Math.sin(Math.max(p.pitch, 0.1));
}

type Finger = { x: number; y: number; x0: number; y0: number; at: number };
/** Where the fingers are: their middle in pixels, how far they've zoomed (a logarithm) and turned. */
type Held = { x: number; y: number; zoom: number; twist: number };
type Mode = "none" | "tap" | "again" | "move" | "two" | "pinch" | "tilt" | "slide" | "rest" | "paint";

export class Touch {
  /** How far back it may go, m. */
  furthest = FAR;
  /** A tap, in pixels on the page. */
  onTap: (x: number, y: number) => void = () => {};
  /** Someone used two fingers, so they know how. */
  onTwo: () => void = () => {};
  /** One finger paints instead of moving; two still move. */
  painting: () => boolean = () => false;
  private readonly canvas!: HTMLElement;
  private readonly camera!: THREE.PerspectiveCamera;
  /** What the camera looks at, shared with OrbitControls. */
  private readonly target!: THREE.Vector3;
  private readonly land!: Ground;
  /** How close to the ground the camera may come, m. */
  private readonly up!: () => number;
  /** Whether to leave out flicks and zooms that move by themselves. */
  private readonly calm!: () => boolean;
  private readonly fingers = new Map<number, Finger>();
  private mode: Mode = "none";
  private grip: Grip | null = null;
  private held: Held = { x: 0, y: 0, zoom: 0, twist: 0 };
  /** The last tenth of a second, for flicks. */
  private trail: (Held & { at: number })[] = [];
  private from: { pose: Pose; far: number; apart: number; angle: number; y: number; turning: boolean } = { pose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 1 }, far: 1, apart: 1, angle: 0, y: 0, turning: false };
  private tapped: { x: number; y: number; at: number } | null = null;
  /** Carrying on after the fingers let go: metres a second, zoom and turn a second. */
  private glide: { x: number; z: number; zoom: number; twist: number; t: number } | null = null;
  /** A double tap's zoom, 0 to 1. */
  private leap: number | null = null;

  constructor(canvas: HTMLElement, camera: THREE.PerspectiveCamera, target: THREE.Vector3, land: Ground, up: () => number, calm: () => boolean = () => false) {
    Object.assign(this, { canvas, camera, target, land, up, calm });
    const own = (f: (e: PointerEvent) => void) => (e: PointerEvent) => e.pointerType === "touch" && f(e);
    canvas.addEventListener("pointerdown", own((e) => this.down(e)));
    canvas.addEventListener("pointermove", own((e) => {
      const f = this.fingers.get(e.pointerId);
      if (f) Object.assign(f, { x: e.clientX, y: e.clientY });
    }));
    canvas.addEventListener("pointerup", own((e) => this.lift(e, false)));
    canvas.addEventListener("pointercancel", own((e) => this.lift(e, true)));
    // Keep the page, and the sheet it may be shown in, from scrolling or zooming along.
    for (const t of ["touchstart", "touchmove"]) canvas.addEventListener(t, (e) => e.cancelable && e.preventDefault(), { passive: false });
  }

  /** Let go of everything: something else moves the camera now. */
  stop() {
    this.glide = this.leap = this.grip = null;
    if (this.mode !== "paint") this.mode = "none";
  }

  private down(e: PointerEvent) {
    if (e.isPrimary) this.fingers.clear(); // no other finger is down, whatever we last heard
    if (this.fingers.size >= 2) return; // a third is a palm or a mistake
    (document.activeElement as HTMLElement | null)?.blur?.(); // the browser would, but for preventDefault
    this.glide = this.leap = null;
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now() });
    const was = this.tapped;
    if (this.fingers.size === 2) {
      this.tapped = null;
      this.mode = "two";
      for (const f of this.fingers.values()) Object.assign(f, { x0: f.x, y0: f.y });
    } else if (this.painting()) this.mode = "paint";
    else if (was && Math.hypot(was.x - e.clientX, was.y - e.clientY) < 40) {
      this.tapped = null;
      this.mode = "again";
    } else {
      this.passOn();
      this.mode = "tap";
    }
  }

  private passOn() {
    const t = this.tapped;
    this.tapped = null;
    if (t) this.onTap(t.x, t.y);
  }

  private lift(e: PointerEvent, cancelled: boolean) {
    const f = this.fingers.get(e.pointerId);
    if (!f) return;
    if (cancelled) {
      // The phone took the touch for something of its own.
      this.fingers.clear();
      return this.stop();
    }
    Object.assign(f, { x: e.clientX, y: e.clientY });
    this.step();
    this.fingers.delete(e.pointerId);
    const now = performance.now(), quick = now - f.at < LONGEST;
    if (this.mode === "tap" && quick) this.tapped = { x: f.x, y: f.y, at: now };
    else if (this.mode === "again" && quick) {
      this.hold(f.x, f.y);
      this.leap = 0;
    } else if (this.mode === "move" || this.mode === "pinch" || this.mode === "slide") this.fling();
    this.mode = "none";
    for (const left of this.fingers.values()) {
      this.mode = "rest";
      Object.assign(left, { x0: left.x, y0: left.y });
    }
  }

  private get screen(): Screen {
    const tall = Math.tan((this.camera.fov * Math.PI) / 360);
    return { tall, wide: tall * this.camera.aspect, far: this.furthest };
  }
  /** A point on the page, as -1 to 1 across and up the picture. */
  private at(x: number, y: number): [number, number] {
    const b = this.canvas.getBoundingClientRect();
    return [((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2];
  }
  private get pose(): Pose {
    const { position: p } = this.camera, d = this.target.clone().sub(p), level = Math.hypot(d.x, d.z);
    return { x: p.x, y: p.y, z: p.z, yaw: Math.atan2(d.x, -d.z), pitch: clamp(Math.atan2(-d.y, level), ...TILT) };
  }
  private place(p: Pose) {
    // Whoever flicks past the edge of the map stops there.
    const { land } = this, e = land.edge, far = ahead(land, p, this.screen), [dx, dz] = turned(p.yaw, 0, Math.cos(p.pitch) * far);
    const out = 1.5 * clamp(p.y - land.heightAt(p.x, p.z), 0, this.furthest); // how far outside it may stand, looking in
    const x = clamp(p.x + clamp(p.x + dx, e.west, e.east) - (p.x + dx), e.west - out, e.east + out), z = clamp(p.z + clamp(p.z + dz, e.north, e.south) - (p.z + dz), e.north - out, e.south + out);
    const under = land.heightAt(x, z);
    this.camera.position.set(x, clamp(p.y, under + this.up(), under + this.furthest), z);
    // OrbitControls turns about a point on the ground ahead, so a mouse can carry on from here.
    const d = clamp(far, NEAR, 0.94 * this.furthest), [ax, az] = turned(p.yaw, 0, Math.cos(p.pitch) * d);
    this.target.set(ax, -Math.sin(p.pitch) * d, az).add(this.camera.position);
  }

  private hold(x: number, y: number) {
    this.held = { x, y, zoom: 0, twist: 0 };
    this.trail = [];
    this.grip = grab(this.land, this.pose, this.screen, ...this.at(x, y));
  }
  private drag(h: Held) {
    this.held = h;
    const at = performance.now();
    this.trail = [...this.trail.filter((q) => at - q.at < 100), { ...h, at }];
    this.place(this.wanted(h));
  }
  private wanted(h: Held): Pose {
    return follow(this.land, this.grip!, this.screen, ...this.at(h.x, h.y), Math.exp(h.zoom), h.twist, this.up());
  }

  /** Follow the fingers to where they are now. */
  private step() {
    const [a, b] = this.fingers.values();
    if (!a) return;
    const moved = Math.hypot(a.x - a.x0, a.y - a.y0) > SLOP;
    if (this.mode === "tap" || this.mode === "rest") {
      if (!moved) return;
      this.glide = null;
      this.mode = "move";
      this.hold(a.x, a.y); // from here, so nothing jumps
    } else if (this.mode === "again" && moved) {
      this.mode = "slide";
      this.hold(a.x0, a.y0);
      this.from.y = a.y;
    } else if (this.mode === "two" && b) this.which(a, b);
    if (this.mode === "move") this.drag({ ...this.held, x: a.x, y: a.y });
    else if (this.mode === "slide") this.drag({ ...this.held, zoom: (this.from.y - a.y) / (this.canvas.clientHeight / 6) });
    else if (this.mode === "tilt" && b) this.place(tilt(this.land, this.from.pose, this.from.far, (((a.y + b.y) / 2 - this.from.y) * Math.PI) / (1.2 * this.canvas.clientHeight), this.up()));
    else if (this.mode === "pinch" && b) {
      const { from } = this;
      let twist = Math.atan2(b.y - a.y, b.x - a.x) - from.angle;
      twist -= 2 * Math.PI * Math.round((twist - this.held.twist) / (2 * Math.PI)); // the short way round
      if (!from.turning) {
        // Fingers turn a little in any pinch. Past this they mean it.
        if (Math.abs(twist) < 0.14) twist = 0;
        else {
          from.turning = true;
          from.angle += twist;
          twist = 0;
        }
      }
      this.drag({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, zoom: Math.log(from.apart / Math.max(30, Math.hypot(b.x - a.x, b.y - a.y))), twist });
    }
  }

  /** Two fingers have moved: together up or down is a tilt, anything else moves, zooms and turns. */
  private which(a: Finger, b: Finger) {
    const ax = a.x - a.x0, ay = a.y - a.y0, bx = b.x - b.x0, by = b.y - b.y0;
    const together = Math.hypot(ax + bx, ay + by) / 2, against = Math.hypot(bx - ax, by - ay) / 2;
    if (together < 12 && against < SLOP) return;
    const pose = this.pose, x = b.x - a.x, y = b.y - a.y, across = Math.abs((bx - ax) * y - (by - ay) * x), along = Math.abs((bx - ax) * x + (by - ay) * y);
    const up = Math.max(5, pose.y - this.land.heightAt(pose.x, pose.z));
    // Looking far off from low down, tilt about something nearer, or the camera would swing high into the sky.
    this.from = { pose, far: Math.min(ahead(this.land, pose, this.screen), Math.max(400, 10 * up)), apart: Math.max(30, Math.hypot(x, y)), angle: Math.atan2(y, x), y: (a.y + b.y) / 2, turning: against >= SLOP && across > 2 * along };
    this.mode = against < SLOP && ay * by > 0 && Math.abs(ay + by) > 1.2 * Math.abs(ax + bx) ? "tilt" : "pinch";
    this.hold((a.x + b.x) / 2, (a.y + b.y) / 2);
    this.onTwo();
  }

  private fling() {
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

  /** Once a frame. */
  update(dt: number) {
    if (this.tapped && performance.now() - this.tapped.at > AGAIN) this.passOn();
    this.step();
    if (!this.grip) return;
    if (this.leap !== null) {
      this.leap = this.calm() ? 1 : Math.min(1, this.leap + dt / 0.3);
      this.place(this.wanted({ ...this.held, zoom: -Math.LN2 * this.leap * (2 - this.leap) }));
      if (this.leap === 1) this.leap = null;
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
