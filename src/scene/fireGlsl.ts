// How burning ground looks at the moment being shown. The graphics card gets when each cell caught and how it burned,
// and works out the rest from the clock, so playing, pausing and going back only change one number.
import * as THREE from "three";
import { NEVER, type Box, type Frame } from "../sim/messages.ts";

export class FireMap {
  readonly lit: THREE.DataTexture;
  readonly look: THREE.DataTexture;
  readonly n: number;
  readonly uniforms: {
    uLit: { value: THREE.DataTexture };
    uLook: { value: THREE.DataTexture };
    uNow: { value: number };
    uTime: { value: number };
    uCells: { value: number };
    uSize: { value: number };
    /** How far the window has moved from the middle of the world, east and south, m. */
    uWindow: { value: THREE.Vector2 };
  };

  constructor(n: number, size: number) {
    this.n = n;
    this.lit = new THREE.DataTexture(new Float32Array(n * n).fill(NEVER), n, n, THREE.RedFormat, THREE.FloatType);
    this.look = new THREE.DataTexture(new Uint8Array(4 * n * n), n, n, THREE.RGBAFormat);
    for (const t of [this.lit, this.look]) {
      t.magFilter = t.minFilter = THREE.NearestFilter;
      t.onUpdate = () => (t.userData.sent = true); // the first time, everything has to go
      t.needsUpdate = true;
    }
    this.uniforms = { uLit: { value: this.lit }, uLook: { value: this.look }, uNow: { value: 0 }, uTime: { value: 0 }, uCells: { value: n }, uSize: { value: size }, uWindow: { value: new THREE.Vector2() } };
  }

  /** Put the window somewhere else, with nothing burning. */
  move(east: number, south: number) {
    this.set({ box: { c: 0, r: 0, w: 0, h: 0 }, lit: new Float32Array(0), look: new Uint8Array(0) });
    this.uniforms.uWindow.value.set(east, south);
  }

  private was: Box = { c: 0, r: 0, w: 0, h: 0 };
  /** Draw a frame. Only the rows that hold fire, now or before, go to the graphics card again. */
  set(f: Pick<Frame, "box" | "lit" | "look">) {
    const lit = this.lit.image.data as Float32Array, look = this.look.image.data as Uint8Array, { n, was } = this, { box } = f;
    for (let r = was.r; r < was.r + was.h; r++) lit.fill(NEVER, r * n + was.c, r * n + was.c + was.w);
    for (let r = 0; r < box.h; r++) {
      const at = (box.r + r) * n + box.c;
      lit.set(f.lit.subarray(r * box.w, (r + 1) * box.w), at);
      look.set(f.look.subarray(4 * r * box.w, 4 * (r + 1) * box.w), 4 * at);
    }
    const top = Math.min(was.h ? was.r : n, box.h ? box.r : n), end = Math.max(was.r + was.h, box.r + box.h);
    this.was = box;
    if (end <= top) return;
    for (const t of [this.lit, this.look]) {
      // three.js counts four numbers to a pixel here, whatever the format, and wants each row by itself.
      if (t.userData.sent && end - top < n / 2) for (let r = top; r < end; r++) t.addUpdateRange(4 * r * n, 4 * n);
      else t.clearUpdateRanges();
      t.needsUpdate = true;
    }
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
uniform float uNow, uTime, uCells, uSize;
uniform vec2 uWindow;
/** World x and z to 0..1 across the fire window. */
vec2 fireUv(vec2 p) { return (p - uWindow) / uSize + 0.5; }
vec4 fireCell(ivec2 c) {
  if (min(c.x, c.y) < 0 || max(c.x, c.y) >= int(uCells)) return vec4(0.0);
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
