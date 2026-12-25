// How burning ground looks at the moment being shown. The graphics card gets when each cell caught and how it burned,
// and works out the rest from the clock, so playing, pausing and going back only change one number.
import * as THREE from "three";
import type { MapInfo } from "../map/scenario.ts";
import { noFire } from "../sim/frame.ts";
import type { Frame } from "../sim/messages.ts";

export class FireMap {
  private lit!: THREE.DataTexture;
  private look!: THREE.DataTexture;
  /** Cells east to west, and north to south. */
  n = 0;
  rows = 0;
  readonly uniforms: {
    uLit: { value: THREE.DataTexture };
    uLook: { value: THREE.DataTexture };
    uNow: { value: number };
    uTime: { value: number };
    /** Cells across and down, and metres. */
    uCells: { value: THREE.Vector2 };
    uSize: { value: THREE.Vector2 };
    /** How far the window has moved from the middle of the world, east and south, m. */
    uWindow: { value: THREE.Vector2 };
    /** The cells that have burned are inside this: west, north, east, south. */
    uBurnt: { value: THREE.Vector4 };
  };

  constructor(info: MapInfo) {
    const none = { value: null as unknown as THREE.DataTexture }, at = () => ({ value: new THREE.Vector2() });
    this.uniforms = { uLit: { ...none }, uLook: { ...none }, uNow: { value: 0 }, uTime: { value: 0 }, uCells: at(), uSize: at(), uWindow: at(), uBurnt: { value: new THREE.Vector4() } };
    this.move(info, 0, 0);
  }
  /** Room for a window of this size, empty. */
  private fit({ n, rows, wide, tall }: MapInfo) {
    this.uniforms.uCells.value.set(n, rows);
    this.uniforms.uSize.value.set(wide, tall);
    if (n === this.n && rows === this.rows) return;
    Object.assign(this, { n, rows });
    this.lit?.dispose();
    this.look?.dispose();
    this.lit = this.uniforms.uLit.value = new THREE.DataTexture(null, n, rows, THREE.RedFormat, THREE.FloatType);
    this.look = this.uniforms.uLook.value = new THREE.DataTexture(null, n, rows, THREE.RGBAFormat);
    for (const t of [this.lit, this.look]) {
      t.magFilter = t.minFilter = THREE.NearestFilter;
    }
  }

  /** Put the window somewhere else, with nothing burning. East and south are its middle's. */
  move(info: MapInfo, east: number, south: number) {
    this.fit(info);
    this.uniforms.uWindow.value.set(east, south);
    this.set(noFire(-1, this.n, this.rows));
  }

  /** How many of the fire's cells the graphics card has. */
  private sent = 0;
  /** Draw a fire. Its numbers are what the textures are made of, so only the cells that caught since the last time go to
   * the graphics card. */
  set(f: Pick<Frame, "n" | "rows" | "box" | "lit" | "look" | "order" | "count">) {
    if (f.n !== this.n || f.rows !== this.rows) return; // the window has moved on: the fire in it comes next
    const { box } = f, another = this.lit.image.data !== f.lit;
    this.uniforms.uBurnt.value.set(box.c - 3, box.r - 3, box.c + box.w + 3, box.r + box.h + 3).multiplyScalar(box.h ? 1 : 0);
    const fresh = another ? null : f.order.slice(this.sent, f.count).sort();
    this.sent = f.count;
    if (fresh && !fresh.length) return;
    this.lit.image.data = f.lit;
    this.look.image.data = f.look;
    for (const t of [this.lit, this.look]) {
      if (another) t.userData.all = true; // until it has gone, whatever comes on top goes with it
      t.onUpdate = () => (t.userData.all = false);
      if (t.userData.all) t.clearUpdateRanges();
      else for (const [from, cells] of runs(fresh!, this.n)) t.addUpdateRange(4 * from, 4 * cells); // three.js counts four numbers to a pixel here, whatever the format
      t.needsUpdate = true;
    }
  }
}
/** Cells in order, as stretches along a row: where each starts and how long it is. Small gaps go along. */
function* runs(cells: Int32Array, n: number): Generator<[number, number]> {
  const GAP = 48;
  for (let a = 0, b = 0; a < cells.length; a = b) {
    const row = (cells[a] / n) | 0;
    for (b = a + 1; b < cells.length && cells[b] - cells[b - 1] <= GAP && ((cells[b] / n) | 0) === row; ) b++;
    yield [cells[a], cells[b - 1] - cells[a] + 1];
  }
}

export const NOISE_GLSL = /* glsl */ `
float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

/** fireAt(uv) gives flame, strength, char and coals, each 0..1. Needs highp samplers. */
export const FIRE_GLSL = /* glsl */ `
uniform highp sampler2D uLit;
uniform sampler2D uLook;
uniform float uNow, uTime;
uniform vec2 uCells, uSize, uWindow;
uniform vec4 uBurnt;
/** World x and z to 0..1 across the fire window. */
vec2 fireUv(vec2 p) { return (p - uWindow) / uSize + 0.5; }
vec4 fireCell(ivec2 c) {
  if (min(c.x, c.y) < 0 || any(greaterThanEqual(c, ivec2(uCells)))) return vec4(0.0);
  float age = uNow - texelFetch(uLit, c, 0).r;
  if (age < 0.0) return vec4(0.0);
  vec4 look = texelFetch(uLook, c, 0);
  float flames = look.g * 255.0 * 8.0, glow = look.b * 255.0 * 16.0;
  float flame = smoothstep(0.0, 25.0, age) * (1.0 - smoothstep(flames * 0.7, flames * 1.15, age));
  float coals = smoothstep(0.0, 60.0, age) * exp(-max(0.0, age - flames) / max(60.0, glow * 0.5));
  return vec4(flame, look.r, smoothstep(0.0, 90.0, age), coals);
}
vec4 fireAt(vec2 uv) {
  vec2 p = uv * uCells - 0.5;
  ivec2 c = ivec2(floor(p));
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fireCell(c), fireCell(c + ivec2(1, 0)), f.x), mix(fireCell(c + ivec2(0, 1)), fireCell(c + ivec2(1, 1)), f.x), f.y);
}
`;

/** The photo was taken on 9 July. Everything else is a tint on top of it: an estimate, for looks only. */
export interface Season {
  /** Green grass of May and June, turned leaves of late September, bare branches: each 0..1. */
  uSpring: { value: number };
  uFall: { value: number };
  uBare: { value: number };
}
export const makeSeason = (): Season => ({ uSpring: { value: 0 }, uFall: { value: 0 }, uBare: { value: 0 } });

/** season(colour) tints the ground; leaves(colour, 0..1) tints one tree, each a little different. */
export const SEASON_GLSL = /* glsl */ `
uniform float uSpring, uFall, uBare;
vec3 leaves(vec3 c, float own) {
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  vec3 turned = mix(vec3(1.75, 0.62, 0.2), vec3(1.7, 1.15, 0.25), own) * l * 1.25; // maple and oak red to aspen gold
  c = mix(c, turned, uFall * smoothstep(0.0, 0.35, uFall + own * 0.5 - 0.25));
  return mix(c, l * vec3(1.25, 1.02, 0.86), uBare * 0.85);
}
vec3 season(vec3 c) {
  float l = dot(c, vec3(0.3, 0.6, 0.1)), green = smoothstep(-0.01, 0.05, (c.g - c.r) + 0.3 * (c.g - c.b)), leafy = green * smoothstep(0.012, 0.05, l);
  c = mix(c, leaves(c, 0.45), leafy);
  float dry = smoothstep(0.02, 0.16, c.r - c.b) * (1.0 - green);
  return mix(c, l * vec3(0.72, 1.12, 0.45), dry * uSpring * 0.7);
}
`;
