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
  readonly shade = { uSun: { value: new THREE.Color(1, 1, 1) }, uAir: { value: new THREE.Color(0.7, 0.75, 0.8) } };
  private owedSmoke = 0;
  private owedFire = 0;

  constructor(light: boolean) {
    this.smoke = new Puffs(light ? 2000 : 4500, new THREE.ShaderMaterial({
      uniforms: { uPx: this.px, ...this.shade }, vertexShader: VERT, transparent: true, depthWrite: false,
      fragmentShader: `
        varying vec4 vLook; varying float vFar; uniform vec3 uSun, uAir;
        ${NOISE_GLSL}
        void main() {
          vec2 p = gl_PointCoord - 0.5;
          float r = length(p) * 2.0, a = vLook.y;
          float body = smoothstep(1.0, 0.15, r + 0.75 * (fbm(p * 5.0 + vLook.z * 61.0 + a * 0.8) - 0.5));
          float thick = body * smoothstep(0.0, 0.08, a) * pow(1.0 - a, 1.4) * mix(0.36, 0.62, vLook.w);
          // Don't fill the view when the camera flies through.
          thick *= smoothstep(10.0, 120.0, vFar);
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

  clear() {
    this.smoke.clear();
    this.fire.clear();
  }
}
