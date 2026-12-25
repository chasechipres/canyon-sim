// Flames, smoke and drifting wind lines. For show: they follow the fire and the solved wind but never feed back.
import * as THREE from "three";
import { NOISE_GLSL } from "./fireGlsl.ts";
import type { WindField } from "../sim/messages.ts";
import type { Terrain } from "./terrain.ts";

/** Where a fire window is: its middle in the world and its size, m. */
export interface Where {
  x: number;
  z: number;
  wide: number;
  tall: number;
}

/** The solved wind near the ground, looked up anywhere. */
export class Breeze {
  private m = 1;
  private rows = 1;
  private field = new Float32Array(2);
  speed = 0;
  toward = 0;
  /** Middle of the fire window in the world, and its size, m. */
  x = 0;
  z = 0;
  wide = 1;
  tall = 1;
  /** The fire window moved: no wind is known there yet. */
  move(at: Where) {
    this.set(at, { m: 1, rows: 1, field: new Float32Array(2), speed: this.speed, toward: this.toward });
  }
  set({ x, z, wide, tall }: Where, { m, rows, field, speed, toward }: Pick<WindField, "m" | "rows" | "field" | "speed" | "toward">) {
    Object.assign(this, { x, z, wide, tall, m, rows, field, speed, toward });
  }
  /** East and south, m/s, at world x, z and a height above ground. Higher up the hills matter less. */
  at(x: number, z: number, above: number, out: THREE.Vector2): THREE.Vector2 {
    const c = Math.min(this.m - 1, Math.max(0, (((x - this.x) / this.wide + 0.5) * this.m) | 0)), r = Math.min(this.rows - 1, Math.max(0, (((z - this.z) / this.tall + 0.5) * this.rows) | 0));
    const k = 2 * (r * this.m + c), free = Math.min(1, above / 300), gain = 1 + 0.5 * free;
    const u = this.field[k] * (1 - free) + Math.cos(this.toward) * this.speed * free, v = this.field[k + 1] * (1 - free) + Math.sin(this.toward) * this.speed * free;
    return out.set(u * gain, -v * gain);
  }
}

class Puffs {
  readonly points: THREE.Points;
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  readonly age: Float32Array;
  readonly life: Float32Array;
  private readonly look: Float32Array;
  readonly count: number;
  private next = 0;
  alive = 0;

  constructor(count: number, mat: THREE.ShaderMaterial, order: number) {
    this.count = count;
    this.pos = new Float32Array(3 * count);
    this.vel = new Float32Array(3 * count);
    this.age = new Float32Array(count).fill(1);
    this.life = new Float32Array(count).fill(1);
    this.look = new Float32Array(4 * count);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("look", new THREE.BufferAttribute(this.look, 4).setUsage(THREE.DynamicDrawUsage)); // size, age 0..1, seed, heat
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = order;
  }
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, heat: number) {
    const i = this.next;
    this.next = (i + 1) % this.count;
    this.pos.set([x, y, z], 3 * i);
    this.vel.set([vx, vy, vz], 3 * i);
    this.age[i] = 0;
    this.life[i] = life;
    this.look.set([size, 0, Math.random(), heat], 4 * i);
  }
  step(dt: number, grow: number, move?: (i: number) => void) {
    this.alive = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.age[i] >= this.life[i]) {
        this.look[4 * i] = 0;
        continue;
      }
      this.alive++;
      this.age[i] += dt;
      move?.(i);
      for (let a = 0; a < 3; a++) this.pos[3 * i + a] += this.vel[3 * i + a] * dt;
      this.look[4 * i] += grow * dt;
      this.look[4 * i + 1] = Math.min(1, this.age[i] / this.life[i]);
    }
    this.points.visible = this.alive > 0;
    if (!this.alive) return;
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.look.needsUpdate = true;
  }
  clear() {
    this.age.set(this.life);
  }
}

const VERT = /* glsl */ `
attribute vec4 look;
varying vec4 vLook;
varying float vFar;
uniform float uPx;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = look.x > 0.0 ? clamp(look.x * uPx / -mv.z, 1.5, 512.0) : 0.0;
  vLook = look;
  vFar = -mv.z;
}`;

export interface Flame {
  x: number;
  y: number;
  z: number;
  /** Flame length, m. */
  tall: number;
}

export class Plume {
  readonly group = new THREE.Group();
  private readonly smoke: Puffs;
  private readonly fire: Puffs;
  private readonly px = { value: 800 };
  /** uThick: share of the smoke to show, 0..1. */
  readonly shade = { uThick: { value: 1 }, uSun: { value: new THREE.Color(1, 1, 1) }, uAir: { value: new THREE.Color(0.7, 0.75, 0.8) } };
  private owedSmoke = 0;
  private owedFire = 0;

  constructor(light: boolean) {
    this.smoke = new Puffs(light ? 2000 : 4500, new THREE.ShaderMaterial({
      uniforms: { uPx: this.px, ...this.shade }, vertexShader: VERT, transparent: true, depthWrite: false,
      fragmentShader: `
        varying vec4 vLook; varying float vFar; uniform vec3 uSun, uAir; uniform float uThick;
        ${NOISE_GLSL}
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float r = length(p) * 2.0, a = vLook.y;
          float body = smoothstep(1.0, 0.15, r + 0.75 * (fbm(p * 5.0 + vLook.z * 61.0 + a * 0.8) - 0.5));
          float thick = body * smoothstep(0.0, 0.08, a) * pow(1.0 - a, 1.4) * mix(0.36, 0.62, vLook.w);
          // Don't fill the view when the camera flies through.
          thick *= smoothstep(10.0, 120.0, vFar) * uThick;
          if (thick < 0.004) discard;
          vec3 c = mix(vec3(0.16, 0.14, 0.13), vec3(0.52, 0.5, 0.48), smoothstep(0.0, 0.5, a));
          c *= mix(uAir, uSun, 0.5 - p.y) * 1.15;
          c += vec3(1.0, 0.3, 0.05) * vLook.w * pow(max(0.0, 1.0 - a * 9.0), 2.0) * 0.9;
          gl_FragColor = vec4(c, thick);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }), 3);
    this.fire = new Puffs(light ? 1500 : 4000, new THREE.ShaderMaterial({
      uniforms: { uPx: this.px }, vertexShader: VERT, transparent: true, depthWrite: false,
      fragmentShader: `
        varying vec4 vLook; varying float vFar;
        ${NOISE_GLSL}
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float a = vLook.y;
          // A tongue: wide at the foot, ragged at the tip.
          float w = mix(0.46, 0.05, smoothstep(0.45, -0.5, p.y)) * (0.55 + 0.9 * noise(vec2(p.y * 7.0 + a * 5.0, vLook.z * 90.0)));
          float t = smoothstep(w, w * 0.25, abs(p.x)) * smoothstep(-0.5, -0.2, p.y) * smoothstep(0.5, 0.4, p.y);
          t *= sin(3.14159 * min(1.0, a + 0.08));
          if (t < 0.01) discard;
          gl_FragColor = vec4(mix(vec3(1.0, 0.13, 0.01), vec3(1.0, 0.46, 0.08), t * smoothstep(-0.35, 0.35, p.y)) * 2.0, t * 0.75);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }), 4);
    this.group.add(this.fire.points, this.smoke.points);
  }

  /** Whether any smoke is in the air. */
  get shown(): boolean {
    return this.smoke.alive > 0;
  }
  /** Leave how much shows through the smoke in the picture's fourth number, for whoever lays haze over it afterwards. */
  leaveClear(on: boolean) {
    for (const { points } of [this.smoke, this.fire]) {
      const m = points.material as THREE.ShaderMaterial;
      Object.assign(m, on ? { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor } : { blending: THREE.NormalBlending });
      m.needsUpdate = true;
    }
  }

  resize(heightPx: number, fovDeg: number) {
    this.px.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  /** @param pace how fast the fire is being shown, as a share of normal playing speed; 0 when paused */
  update(dt: number, flames: Flame[], breeze: Breeze, terrain: Terrain, pace: number) {
    const n = flames.length, w = new THREE.Vector2();
    if (n) {
      this.owedFire += dt * Math.min(this.fire.count, n * 5);
      this.owedSmoke += dt * Math.min(this.smoke.count / 16, 3 + n * 0.8) * (0.4 + 0.6 * pace);
      for (; this.owedFire >= 1; this.owedFire--) {
        const f = flames[(Math.random() * n) | 0], tall = Math.max(2.5, f.tall * (0.6 + 0.6 * Math.random()));
        breeze.at(f.x, f.z, 5, w);
        this.fire.add(f.x + 9 * (Math.random() - 0.5), f.y + tall * 0.42, f.z + 9 * (Math.random() - 0.5), w.x * 0.4, tall * 0.35, w.y * 0.4, 0.45 + 0.5 * Math.random(), tall * 1.25, 1);
      }
      for (; this.owedSmoke >= 1; this.owedSmoke--) {
        const f = flames[(Math.random() * n) | 0], hot = Math.min(1, f.tall / 14);
        this.smoke.add(f.x + 10 * (Math.random() - 0.5), f.y + f.tall * 0.8 + 3, f.z + 10 * (Math.random() - 0.5), 0, 9 + 26 * hot * (0.6 + 0.6 * Math.random()), 0, 12 + 10 * Math.random(), 18 + 34 * hot, hot);
      }
    }
    this.fire.step(dt, 0);
    // Smoke is shown several times faster than life, like the fire.
    this.smoke.step(dt, 15, (i) => {
      const { pos, vel } = this.smoke, k = 3 * i, above = pos[k + 1] - terrain.heightAt(pos[k], pos[k + 2]);
      breeze.at(pos[k], pos[k + 2], above, w);
      const ease = Math.min(1, dt * 1.5);
      vel[k] += (w.x * 5 - vel[k]) * ease;
      vel[k + 2] += (w.y * 5 - vel[k + 2]) * ease;
      vel[k + 1] *= 1 - 0.13 * dt;
      if (above < 6) pos[k + 1] += 6 - above;
    });
  }

  burst(x: number, y: number, z: number) {
    for (let k = 0; k < 160; k++) {
      const a = 6.283 * Math.random(), s = 6 + 26 * Math.random();
      this.fire.add(x, y + 3, z, Math.cos(a) * s, 8 + 30 * Math.random(), Math.sin(a) * s, 0.5 + Math.random(), 10 + 16 * Math.random(), 1);
    }
    for (let k = 0; k < 40; k++) this.smoke.add(x, y + 8, z, 12 * (Math.random() - 0.5), 22 + 20 * Math.random(), 12 * (Math.random() - 0.5), 12 + 6 * Math.random(), 26, 1);
  }

  clear() {
    this.smoke.clear();
    this.fire.clear();
  }
}

/** Streaks that ride the solved wind just above the ground: long and bright where it blows hard. */
export class WindLines {
  readonly lines: THREE.LineSegments;
  private readonly pos: Float32Array;
  private readonly tone: Float32Array;
  private readonly head: Float32Array;
  private readonly left: Float32Array;
  private readonly count: number;
  private since = 0;
  private static readonly TAIL = 14;

  constructor(count: number) {
    this.count = count;
    const T = WindLines.TAIL;
    this.pos = new Float32Array(count * T * 6);
    this.tone = new Float32Array(count * T * 2 * 4);
    this.head = new Float32Array(count * (T + 1) * 3);
    this.left = new Float32Array(count);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.tone, 4).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    this.lines.renderOrder = 2;
  }

  /** Show or hide. Trails are already drawn out when they appear. */
  show(on: boolean, breeze: Breeze, terrain: Terrain) {
    this.lines.visible = on;
    if (on) for (let k = 0; k < 20; k++) this.update(0.08, breeze, terrain);
  }

  update(dt: number, breeze: Breeze, terrain: Terrain) {
    if (!this.lines.visible) return;
    // The trail remembers a point every so often, not every frame, so it's as long on a fast computer as on a slow one.
    this.since += dt;
    const keep = this.since > 0.07;
    if (keep) this.since = 0;
    const T = WindLines.TAIL, { wide, tall } = breeze, w = new THREE.Vector2(), h = this.head, slow = new THREE.Color(0x9fd3ff), fast = new THREE.Color(0xfff2b0), c = new THREE.Color();
    for (let i = 0; i < this.count; i++) {
      const o = 3 * i * (T + 1);
      let x = h[o], z = h[o + 2];
      this.left[i] -= dt;
      if (this.left[i] <= 0 || Math.abs(x - breeze.x) > wide / 2 || Math.abs(z - breeze.z) > tall / 2) {
        x = breeze.x + (Math.random() - 0.5) * wide;
        z = breeze.z + (Math.random() - 0.5) * tall;
        const y = terrain.heightAt(x, z) + 14;
        for (let k = 0; k <= T; k++) h.set([x, y, z], o + 3 * k);
        this.left[i] = 2 + 4 * Math.random();
      }
      breeze.at(x, z, 10, w);
      const v = w.length();
      if (keep) h.copyWithin(o + 3, o, o + 3 * T);
      x += w.x * dt * 22;
      z += w.y * dt * 22;
      h.set([x, terrain.heightAt(x, z) + 14, z], o);
      c.copy(slow).lerp(fast, Math.min(1, v / 18));
      const show = Math.min(1, this.left[i]) * Math.min(1, 0.25 + v / 12);
      for (let k = 0; k < T; k++) {
        this.pos.set(h.subarray(o + 3 * k, o + 3 * k + 6), 6 * (i * T + k));
        this.tone.set([c.r, c.g, c.b, show * (1 - k / T), c.r, c.g, c.b, show * (1 - (k + 1) / T)], 8 * (i * T + k));
      }
    }
    this.lines.geometry.attributes.position.needsUpdate = true;
    this.lines.geometry.attributes.color.needsUpdate = true;
  }
}
