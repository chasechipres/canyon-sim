// The sums behind moving around, whatever it's done with: ground that stays under a finger or a mouse, how steeply the view
// looks down from how far away, and turning and tilting about a spot. No browser here, and nothing that remembers anything.
import * as THREE from "three";

/** The part of the terrain this needs. */
export interface Ground {
  /** How far past where anyone may go a place is, m, and which way is straight out. */
  past(x: number, z: number): { by: number; x: number; z: number };
  heightAt(x: number, z: number): number;
  hit(ray: THREE.Ray): THREE.Vector3 | null;
}

/** Where the camera stands and faces: yaw clockwise from north, pitch down from level, in radians. */
export interface Pose { x: number; y: number; z: number; yaw: number; pitch: number }

/** A piece of ground being held. The pose follows from where it's held now, not from the steps it took there, so going back to
 * where it began brings back the same view. */
export interface Grip {
  /** Where it is. For ground seen at a flat angle, near enough. */
  x: number; z: number; y: number;
  /** How far away it was, and how much longer that is than the middle line of the picture's column it was in. */
  far: number; slant: number;
  /** Where up the picture it was, as an angle, and the camera's height over it if it's the sky. */
  rise: number; sky: number | null;
  yaw: number; pitch: number;
  /** How far back the view was, for how steeply it looks down (`back`). */
  back: number;
}

/** Ground seen at a flatter angle than this moves as if it were seen at it. */
const FLAT = 0.3, FLATTEST = 0.17;
/** Lowest and highest the view tilts: a little up, for the hills over a canyon's floor, and straight down. */
export const TILT: [number, number] = [-0.3, 1.55];
export const NEAR = 12, FAR = 16000;
const clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp, rise = THREE.MathUtils.smoothstep, STRAIGHT = Math.PI / 2;

export type Screen = { tall: number; wide: number; far?: number }; // half the view's height and width at one metre, and the furthest it goes back

/** From near to as far back as it goes, 0 to 1, by eye like the angles below. */
const away = (back: number) => clamp(Math.log2(back / 1500) / Math.log2(6), 0, 1);
/** How steeply it's natural to look down from this far back. Close to the ground a picture has room for the sky; from far
 * away a flat view is mostly haze and hills that aren't on the map. */
export const natural = (back: number) => 0.45 + 0.5 * away(back);
/** The flattest it tilts by hand from there. Close to the ground it can look up a little. */
export const flattest = (back: number) => mix(TILT[0], 0.06, rise(back, 250, 900)) + 0.44 * away(back);
/** The angle to look down at after coming closer or going back: steeper further out, and flatter again on the way in, but
 * straight down stays straight down. */
export function eased(pitch: number, from: number, to: number): number {
  const a = natural(from), b = natural(to), want = STRAIGHT - ((STRAIGHT - pitch) * (STRAIGHT - b)) / (STRAIGHT - a);
  return b > a ? Math.max(pitch, want) : Math.max(want, Math.min(pitch, b));
}

/** Where a point of the screen is on the plane held ground slides on: metres to the right and ahead of the camera. The plane
 * is `off` from the camera and leans toward it: level ground seen from low down would race away. x and y are -1 to 1, y up. */
function reach(off: number, lean: number, pitch: number, s: Screen, x: number, y: number): [number, number] {
  const ty = y * s.tall, down = pitch - Math.atan(ty) + lean, k = Math.max(down, FLATTEST), past = 0.5 * (1 - Math.exp((down - k) / 0.5));
  // Past the flattest angle, on at the same rate and then slower, instead of off to the horizon.
  return [((x * s.wide) / Math.hypot(1, ty)) * (off / Math.sin(k)), off / Math.tan(k) + (off / Math.sin(k) ** 2) * past];
}
export const turned = (yaw: number, right: number, ahead: number): [number, number] => [Math.cos(yaw) * right + Math.sin(yaw) * ahead, Math.sin(yaw) * right - Math.cos(yaw) * ahead];

const ray = new THREE.Ray();
function look(p: Pose, s: Screen, x: number, y: number): THREE.Ray {
  const ty = y * s.tall, [dx, dz] = turned(p.yaw, x * s.wide, Math.cos(p.pitch) + ty * Math.sin(p.pitch));
  ray.origin.set(p.x, p.y, p.z);
  ray.direction.set(dx, ty * Math.cos(p.pitch) - Math.sin(p.pitch), dz).normalize();
  return ray;
}

/** The highest ground right around a spot. */
export function floor(land: Ground, x: number, z: number): number {
  return Math.max(land.heightAt(x, z), land.heightAt(x + 6, z), land.heightAt(x - 6, z), land.heightAt(x, z + 6), land.heightAt(x, z - 6));
}

/** Where a ray meets the ground, but not the cut side of the map, seen from outside it. */
function meet(land: Ground, r: THREE.Ray): THREE.Vector3 | null {
  const hit = land.hit(r);
  return hit && hit.y > land.heightAt(hit.x, hit.z) - 5 ? hit : null;
}
const above = (land: Ground, p: Pose) => Math.max(5, p.y - land.heightAt(p.x, p.z));

/** The spot the view is about, for how far it may go. Low over the ground that's just ahead, however far off what it looks at is. */
export function about(land: Ground, p: Pose): [number, number] {
  const up = above(land, p), [dx, dz] = turned(p.yaw, 0, Math.cos(p.pitch) * Math.min(up / Math.sin(Math.max(p.pitch, 0.1)), 3 * up));
  return [p.x + dx, p.z + dz];
}

/** How far ahead the middle of the picture is. */
export function ahead(land: Ground, p: Pose, s: Screen): number {
  const hit = meet(land, look(p, s, 0, 0));
  return hit ? hit.distanceTo(ray.origin) : above(land, p) / Math.sin(Math.max(p.pitch, 0.1));
}
/** How far back the view is. Low over the ground that's not far, even with a mountain in the middle. */
export const back = (land: Ground, p: Pose, far: number): number => Math.min(far, 3 * above(land, p));
/** What to turn and tilt about: the middle of the picture, but something nearer when looking far off from low down, or the
 * camera would swing high into the sky. */
export const pivot = (land: Ground, p: Pose, far: number): number => Math.min(far, Math.max(400, 10 * above(land, p)));

/** Height over held ground, and the plane it slides on, from `near` times as far and at another tilt. */
function plane(g: Grip, near: number, pitch: number): { over: number; off: number; lean: number } {
  const down = pitch - g.rise, lean = Math.max(0, FLAT - down), far = g.far * g.slant * near;
  return { over: g.sky === null ? far * Math.sin(down) : g.sky * near, off: far * Math.sin(down + lean), lean };
}

/** Take hold of the ground under a point on the screen. */
export function grab(land: Ground, p: Pose, s: Screen, x: number, y: number): Grip {
  const r = look(p, s, x, y), hit = meet(land, r), ty = y * s.tall, up = above(land, p);
  const slant = Math.hypot(1, ty) / Math.hypot(1, ty, x * s.wide);
  let far = up / (Math.sin(FLAT) * slant), share = 1; // sky: as if the ground came up to meet it
  if (hit) {
    far = hit.distanceTo(r.origin);
    // From low down, a far mountain moves at the pace of something closer, or the ground nearby would fly past.
    share = Math.min(1, Math.max(1500, 40 * up) / far);
    far *= share;
  }
  const g: Grip = { x: 0, z: 0, y: 0, far, slant, rise: Math.atan(ty), sky: hit ? null : up, yaw: p.yaw, pitch: p.pitch, back: back(land, p, ahead(land, p, s)) };
  const { over, off, lean } = plane(g, 1, p.pitch), [dx, dz] = turned(p.yaw, ...reach(off, lean, p.pitch, s, x, y));
  return Object.assign(g, { x: p.x + dx, z: p.z + dz, y: p.y - over });
}

/** The closest and furthest it can be brought, as shares of how far it was. */
export function range(g: Grip, s: Screen): [number, number] {
  return [Math.min(1, NEAR / g.far), Math.max(1, (s.far ?? FAR) / Math.max(g.far, plane(g, 1, g.pitch).over))];
}

/** Where the camera has to be for that ground to be under x, y, at `scale` times the distance and turned by `twist`. */
export function follow(land: Ground, g: Grip, s: Screen, x: number, y: number, scale: number, twist: number, up: number): Pose {
  const near = clamp(scale, ...range(g, s)), yaw = g.yaw - twist, pitch = eased(g.pitch, g.back, g.back * near);
  let { over, off, lean } = plane(g, near, pitch), p: Pose;
  for (let k = 0; ; k++) {
    const [dx, dz] = turned(yaw, ...reach(off, lean, pitch, s, x, y));
    p = { x: g.x - dx, y: g.y + over, z: g.z - dz, yaw, pitch };
    const short = floor(land, p.x, p.z) + up - p.y;
    if (short <= 0) break;
    p.y += short;
    if (k === 4) break;
    // A hill in the way: go over it, still holding on.
    over += short;
    if (!lean) off += short;
  }
  return p;
}

/** Turn and tilt about a point `far` metres ahead, staying above the ground. Down on it, the view goes on tilting in place. */
export function swing(land: Ground, from: Pose, far: number, turn: number, by: number, up: number): Pose {
  const least = Math.min(from.pitch, flattest(back(land, from, far))), pitch = clamp(from.pitch + by, least, TILT[1]), yaw = from.yaw + turn;
  const [ax, az] = turned(from.yaw, 0, Math.cos(from.pitch) * far), [bx, bz] = turned(yaw, 0, Math.cos(pitch) * far);
  const aim = from.y - Math.sin(from.pitch) * far, p = { x: from.x + ax - bx, y: aim + Math.sin(pitch) * far, z: from.z + az - bz, yaw, pitch };
  const low = floor(land, p.x, p.z) + up;
  if (p.y < low) {
    p.y = low;
    // Down on the ground: still looking at the same spot, and asked for flatter than level, up from there.
    p.pitch = clamp(mix(Math.atan2(low - aim, Math.cos(pitch) * far), pitch, clamp((0.06 - pitch) / (0.06 - TILT[0]), 0, 1)), ...TILT);
  }
  return p;
}

/** Look around without moving. */
export const glance = (from: Pose, turn: number, by: number): Pose => ({ ...from, yaw: from.yaw + turn, pitch: clamp(from.pitch + by, ...TILT) });

/** Stand back from a spot, looking at it. */
export function stand(aim: { x: number; y: number; z: number }, yaw: number, pitch: number, far: number): Pose {
  const [dx, dz] = turned(yaw, 0, Math.cos(pitch) * far);
  return { x: aim.x - dx, y: aim.y + Math.sin(pitch) * far, z: aim.z - dz, yaw, pitch };
}
/** The flattest angle from `pitch` up at which no hill stands between there and the spot. */
export function clear(land: Ground, aim: { x: number; y: number; z: number }, yaw: number, pitch: number, far: number): number {
  for (; pitch < 1.2; pitch += 0.06) {
    const p = stand(aim, yaw, pitch, far);
    if (p.y < floor(land, p.x, p.z) + 15) continue;
    ray.origin.set(p.x, p.y, p.z);
    ray.direction.set(aim.x - p.x, aim.y - p.y, aim.z - p.z).normalize();
    if ((land.hit(ray)?.distanceTo(ray.origin) ?? far) > 0.96 * far - 10) break;
  }
  return pitch;
}
