// Sagebrush, leafy shrubs and grass around the camera. The lidar can't tell single plants this low apart, so where each one
// stands is a guess, led by the photo: shrubs where it's darker or greener than its surroundings (leafy ones where it's
// greenest, sage elsewhere), grass between them, nothing on roads and bare dirt. Their colours are the photo's.
// Simple crossed cards stand in until the Blender plants have loaded.
import * as THREE from "three";
import { NOISE_GLSL, SEASON_GLSL, type Season } from "./groundGlsl.ts";
import type { Plants } from "./models.ts";
import { BUMP } from "./treeModels.ts";
import { reaches, type Patch } from "../map/tiles.ts";
import { spell } from "./share.ts";
import { finerThan, sendFirst } from "./spare.ts";
import type { Terrain } from "./terrain.ts";

/** Repeatable per-spot dice, 0..1. */
const dice = (x: number, y: number, k: number) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(k, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Sprigs on the left half, grass blades on the right. */
function sprigs(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d", { willReadFrequently: true })!, r = (k: number) => dice(k, 5, 1), grey = (v: number) => `rgb(${v | 0},${v | 0},${v | 0})`;
  g.lineCap = "round";
  for (let k = 0; k < 60; k++) {
    // Stems fan up from the foot, with small leaves along the outer half.
    const a = -Math.PI / 2 + (r(k) - 0.5) * 2.5, l = 120 + 110 * r(k + 100), x0 = 128 + 14 * (r(k + 200) - 0.5);
    g.strokeStyle = grey(70);
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x0, 254);
    g.lineTo(x0 + Math.cos(a) * l * 0.95, 254 + Math.sin(a) * l * 0.95);
    g.stroke();
    for (let q = 0; q < 16; q++) {
      const t = 0.35 + 0.63 * (q / 16), n = k * 16 + q;
      g.fillStyle = grey(110 + 60 * t + 70 * r(n + 300));
      g.beginPath();
      g.ellipse(Math.min(250, Math.max(6, x0 + Math.cos(a) * l * t + 13 * (r(n + 1500) - 0.5))), 254 + Math.sin(a) * l * t + 13 * (r(n + 2700) - 0.5), 6, 3, a + (r(n + 3900) - 0.5) * 2, 0, 6.283);
      g.fill();
    }
  }
  for (let k = 0; k < 75; k++) {
    const x = 268 + 232 * r(k + 6000), lean = 60 * (r(k + 6100) - 0.5), top = 250 - (90 + 150 * r(k + 6200));
    g.strokeStyle = grey(120 + 120 * r(k + 6300));
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(x, 256);
    g.quadraticCurveTo(x, (256 + top) / 2, Math.min(508, Math.max(260, x + lean)), top);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.anisotropy = 4;
  return t;
}

/** Upright cards crossing at the foot, 1 m wide and tall. */
function clump(cards: number, u0: number, lean: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], normal: number[] = [];
  for (let k = 0; k < cards; k++) {
    const a = (k * Math.PI) / cards, x = Math.cos(a) * 0.5, z = Math.sin(a) * 0.5, tip = lean * (k % 2 ? 1 : -1);
    for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) {
      const px = s * x - t * z * tip, pz = s * z + t * x * tip, n = new THREE.Vector3(px * 0.7, 0.75, pz * 0.7).normalize();
      pos.push(px, t, pz);
      uv.push(u0 + 0.25 + s * 0.245, 1 - t);
      normal.push(n.x, n.y, n.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  return g;
}

const VERTEX = (s: THREE.WebGLProgramParametersWithUniforms) => {
  s.vertexShader = s.vertexShader
    .replace("#include <common>", `#include <common>\nattribute vec3 aTint;\nuniform vec3 uEye;\nuniform float uReach, uSnow;
uniform vec4 uGale;\nvarying vec3 vTint;\nvarying vec2 vPic;\nvarying float vUp;${SEASON_GLSL}`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>
vec3 foot = instanceMatrix[3].xyz;
transformed *= (1.0 - smoothstep(uReach * 0.65, uReach * 0.95, distance(foot.xz, uEye.xz)));
float blow = length(uGale.xy);
if (blow > 0.3) { // turned into the plant's own axes, for a stem 1 m tall 12 cm at 10 m/s (by eye)
  vec3 sway = vec3(uGale.x, 0.0, uGale.y) / blow * min(blow, 16.0) * 0.012 * instanceMatrix[1].y * position.y * position.y * (1.0 + 0.7 * sin(dot(foot.xz, uGale.xy / blow) * 0.45 - uGale.z * 2.1) + 0.25 * sin(uGale.z * 5.7 + foot.x * 3.0));
  transformed.xz += (sway * mat3(instanceMatrix)).xz / dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz);
}
transformed.y -= 0.26 * uSnow / max(0.1, instanceMatrix[1].y); // they stand in the snow: only tips of the grass show (by eye)
vTint = season(pow(aTint, vec3(2.2)));
vPic = uv;
vUp = position.y;`);
};
const VARYINGS = `uniform float uSnow, uLaden;\nvarying vec3 vTint;\nvarying vec2 vPic;\nvarying float vUp;\n${NOISE_GLSL}`;
const COVER = /* glsl */ `
// Snow sits on them in lumps, most while it falls.
if (uSnow > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), 0.9 * smoothstep(0.0, 0.2, (0.2 + 0.38 * uLaden) * uSnow * smoothstep(0.15, 0.75, vUp) - 0.62 * noise(vPic * 38.0) + 0.02));`;

/** Plants of one shape, up to `most` of them. */
class Bed {
  readonly mesh: THREE.InstancedMesh;
  private readonly tint: THREE.InstancedBufferAttribute;
  private n = 0;
  readonly most: number;
  constructor(shape: THREE.BufferGeometry, mat: THREE.Material, most: number) {
    this.most = most;
    this.mesh = new THREE.InstancedMesh(shape, mat, most);
    this.tint = new THREE.InstancedBufferAttribute(new Uint8Array(3 * most), 3, true);
    shape.setAttribute("aTint", this.tint);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }
  clear() {
    this.n = 0;
  }
  add(m: THREE.Matrix4, r: number, g: number, b: number) {
    if (this.n >= this.most) return;
    this.mesh.setMatrixAt(this.n, m);
    this.tint.setXYZ(this.n++, Math.min(1, r / 255), Math.min(1, g / 255), Math.min(1, b / 255));
  }
  done() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) sendFirst(this.n, this.mesh.instanceMatrix, this.tint);
  }
}
/** Shrubs, then grass: what to stand at a spot, given its dice and how far off it is. */
interface Set {
  beds: Bed[];
  /** Metres between plants, and how far out they go. */
  step: [number, number];
  reach: [number, number];
  shrub: (leafy: boolean, own: number, off: number) => Bed;
  grass: (own: number, off: number) => Bed;
  /** Width over height, as the shapes are built. */
  wide: [number, number];
}

/** Side of a plot, m: a whole number of them fits the finest ground. And milliseconds an update may work out new ones for, an estimate. */
const PLOT = 12.5, SPELL = 2;
/** A square of ground and what stands on it, worked out once and kept while it's near. */
interface Plot extends Patch {
  /** Shrubs, then grass, SIZE numbers for each: foot x, y, z, size, the way it's turned (cosine, sine), red, green, blue, leafy or not, and which shape. */
  plants: [number[], number[]];
  /** To be worked out, again or for the first time. */
  old: boolean;
}
const SIZE = 11;

export class Brush {
  readonly group = new THREE.Group();
  private readonly plots = new Map<number, Plot>();
  /** How much road there is at a spot, 0..1: nothing grows on it. */
  road: (x: number, z: number) => number = () => 0;
  /** Different plants are standing: shadows need another look. */
  onGrown: () => void = () => {};
  private readonly reach: number;
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private stale = true;
  private readonly plain: Set;
  private fine: Set | null = null;
  private set: Set;
  private readonly uniforms: Record<string, { value: unknown }>;

  // Not in the constructor's arguments: the tests run this file as it is, and Node can't take that shorthand.
  private readonly terrain: Terrain;
  private readonly light: boolean;
  constructor(terrain: Terrain, season: Season, light: boolean) {
    this.terrain = terrain;
    this.light = light;
    this.reach = light ? 55 : 110;
    this.uniforms = { ...season, uEye: { value: this.last }, uReach: { value: this.reach }, uSnow: terrain.uniforms.uSnow, uLaden: terrain.uniforms.uLaden };
    this.set = this.plain = this.simple();
    this.group.add(...this.set.beds.map((b) => b.mesh));
  }

  private simple(): Set {
    const map = sprigs(), mat = new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }), { light } = this;
    mat.customProgramCacheKey = () => "brush";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, { uSprig: { value: map } });
      VERTEX(s);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform sampler2D uSprig;\n${VARYINGS}`)
        .replace("#include <map_fragment>", `
vec4 pic = texture2D(uSprig, vPic);
vec2 dx = dFdx(vPic * vec2(512.0, 256.0)), dy = dFdy(vPic * vec2(512.0, 256.0));
if (pic.a * (1.0 + 0.45 * max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))))) < 0.4) discard;
diffuseColor.rgb = vTint * (0.45 + 1.15 * pic.r) * (0.6 + 0.55 * vUp);${COVER}`)
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;");
    };
    const shrubs = new Bed(clump(light ? 3 : 5, 0, 0.12), mat, light ? 1500 : 6000), grass = new Bed(clump(light ? 2 : 3, 0.5, 0.2), mat, light ? 2500 : 14000);
    return { beds: [shrubs, grass], step: [1.6, 1.25], reach: [this.reach, this.reach], shrub: () => shrubs, grass: () => grass, wide: [1.35, 1.5] };
  }

  /** The Blender plants: whole ones close by, pictures of the same ones on crossed cards further off. */
  private detailed({ shapes, leaf, bumps }: Plants): Set {
    const { light } = this, mat = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide, alphaToCoverage: true });
    mat.customProgramCacheKey = () => "fine brush";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, { uLeaf: { value: leaf }, uBumps: { value: bumps } });
      VERTEX(s);
      s.vertexShader = s.vertexShader.replace("attribute vec3 aTint;", "attribute vec3 aTint;\nattribute vec2 aTone;\nvarying vec2 vTone;").replace("vPic = uv;", "vPic = uv;\nvTone = aTone;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform sampler2D uLeaf, uBumps;\nvarying vec2 vTone;\n${VARYINGS}${BUMP}`)
        .replace("#include <map_fragment>", `
vec2 across = vec2(textureSize(uLeaf, 0)), dx = dFdx(vPic * across), dy = dFdy(vPic * across);
float small = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
vec4 pic = texture2D(uLeaf, vPic);
float edge = pic.a * (1.0 + 0.5 * small);
edge = mix(clamp((edge - 0.4) / max(fwidth(edge), 0.0001) + 0.5, 0.0, 1.0), smoothstep(0.1, 0.55, edge), clamp(small, 0.0, 1.0));
if (edge < 0.05) discard;
diffuseColor.a = edge;
float tone = pic.r * pic.r * 1.9 * clamp(vTone.x, 0.0, 1.2);
vec3 own = vTint * mix(vec3(0.86, 0.96, 0.84), vec3(1.12, 1.05, 0.9), pic.b);
diffuseColor.rgb = mix(vec3(0.17, 0.145, 0.12) * (0.35 + tone), own * (0.12 + 1.35 * tone), smoothstep(0.2, 0.6, pic.g * vTone.y));
diffuseColor.rgb *= 0.55 + 0.45 * smoothstep(0.0, 0.6, vUp); // darker near the ground${COVER}`)
        .replace("#include <normal_fragment_begin>", `vec3 normal = normalize(vNormal), nonPerturbedNormal = normal;
normal = bumped(uBumps, vPic, vViewPosition, normal, 0.9);`)
        .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>
reflectedLight.indirectDiffuse *= 1.25;
reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(0.4, 0.46, 0.26) * pow(saturate(0.35 - 0.65 * dot(normal, directLight.direction)), 1.3) * RECIPROCAL_PI;`);
    };
    const shade = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, map: leaf, alphaTest: 0.35 });
    const bed = (name: string, most: number, casts: boolean) => {
      const shape = shapes.get(name);
      if (!shape) throw new Error(`${name} isn't in the model file`);
      const b = new Bed(shape, mat, most);
      b.mesh.castShadow = casts;
      finerThan(0.3, b.mesh);
      b.mesh.customDepthMaterial = shade;
      return b;
    };
    const near = light ? 14 : 30, two = (n: string, most: number, casts = false) => [0, 1].map((k) => bed(`${n}${k}-${casts ? "near" : "mid"}`, most, casts));
    const sage = { near: two("sage", light ? 60 : 350, true), mid: two("sage", light ? 700 : 3000) }, leafy = { near: two("leafy", light ? 60 : 350, true), mid: two("leafy", light ? 700 : 3000) };
    const grass = { near: [0, 1].map((k) => bed(`grass${k}-near`, light ? 350 : 2200, false)), mid: two("grass", light ? 1600 : 8500) };
    return {
      beds: [sage, leafy, grass].flatMap((s) => [...s.near, ...s.mid]), step: [1.6, light ? 1.2 : 0.9], reach: [this.reach, light ? 40 : 75], wide: [1.3, 1.5],
      shrub: (green, own, off) => (green ? leafy : sage)[off < near ? "near" : "mid"][(own * 64) & 1],
      grass: (own, off) => grass[off < near ? "near" : "mid"][(own * 64) & 1],
    };
  }

  /** Swap the simple plants for the detailed ones, or back. */
  /** The simple plants, to have their code made ahead. */
  get simplest(): THREE.Mesh[] {
    return this.plain.beds.map((b) => b.mesh);
  }
  detail(plants: Plants | null) {
    if (plants) this.fine ??= this.detailed(plants);
    this.group.remove(...this.set.beds.map((b) => b.mesh));
    this.set = plants ? this.fine! : this.plain;
    this.group.add(...this.set.beds.map((b) => b.mesh));
    this.plots.clear(); // they're planted closer together
    this.stale = true;
  }

  /** Something plants go by arrived in a square: finer ground, roads, or, with `finer` false, only a photo that some were waiting for. */
  again(where: Patch, finer = true) {
    for (const o of this.plots.values()) if (o.left < where.left + where.side && o.left + PLOT > where.left && o.top < where.top + where.side && o.top + PLOT > where.top) {
      o.old ||= finer;
      this.stale ||= o.old;
    }
  }
  /** Some of the plants in reach are still to be worked out: it goes on with every update. */
  get behind(): boolean {
    return this.stale;
  }

  update(p: THREE.Vector3) {
    if (!this.stale && Math.hypot(p.x - this.last.x, p.z - this.last.z) < this.reach * (this.set === this.plain ? 0.12 : 0.06)) return;
    this.stale = false;
    this.last.copy(p);
    const { set, plots, reach } = this, up = p.y - this.terrain.heightAt(p.x, p.z), m = new THREE.Matrix4(), fine = set !== this.plain;
    for (const b of set.beds) b.clear();
    for (const [key, o] of plots) if (!reaches(o, p.x, p.z, reach + 2 * PLOT)) plots.delete(key);
    if (up < reach) {
      const near: { o: Plot; d: number }[] = [], { west, north } = this.terrain.edge;
      for (let r = Math.floor((p.z - reach - north) / PLOT); north + r * PLOT < p.z + reach; r++) for (let c = Math.floor((p.x - reach - west) / PLOT); west + c * PLOT < p.x + reach; c++) {
        const key = r * 65536 + c, left = west + c * PLOT, top = north + r * PLOT, square = { left, top, side: PLOT };
        if (!reaches(square, p.x, p.z, reach)) continue;
        let o = plots.get(key);
        if (!o) plots.set(key, (o = { ...square, plants: [[], []], old: true }));
        near.push({ o, d: Math.hypot(left + PLOT / 2 - p.x, top + PLOT / 2 - p.z) });
      }
      let spent = 0;
      for (const { o } of near.sort((a, b) => a.d - b.d)) {
        if (o.old && spent > spell(SPELL)) this.stale = true;
        else if (o.old) {
          const from = performance.now();
          this.grow(o);
          spent += performance.now() - from;
        }
        for (const k of [0, 1]) for (let q = o.plants[k], R = set.reach[k], i = 0; i < q.length; i += SIZE) {
          const x = q[i], z = q[i + 2], off = Math.hypot(x - p.x, z - p.z);
          if (off > R) continue;
          const bed = k === 0 ? set.shrub(q[i + 9] > 0, q[i + 10], Math.hypot(off, up)) : set.grass(q[i + 10], Math.hypot(off, up));
          const size = fine && k ? q[i + 3] * 1.25 * Math.min(1, (3 * (R - off)) / R) : q[i + 3]; // the tallest blades reach the top, most don't; smaller toward the edge
          // The Blender plants are 1 wide each way from the stem, the simple ones half that.
          const wide = (size * set.wide[k]) / (fine ? 2 : 1), c = q[i + 4] * wide, s = q[i + 5] * wide;
          bed.add(m.set(c, 0, s, x, 0, size, 0, q[i + 1], -s, 0, c, z, 0, 0, 0, 1), q[i + 6], q[i + 7], q[i + 8]);
        }
      }
    }
    for (const b of set.beds) b.done();
    if (fine) this.onGrown();
  }

  /** Work out what stands on a plot, whoever looks at it. It stays old where the photo isn't here yet. */
  private grow(o: Plot) {
    const { set, terrain } = this, fine = set !== this.plain, rgb = [0, 0, 0], soft = [0, 0, 0];
    o.old = !terrain.photoAt(o.left + PLOT / 2, o.top + PLOT / 2, rgb, soft);
    if (!o.old) for (const k of [0, 1]) {
      const step = set.step[k], out: number[] = (o.plants[k] = []);
      for (let j = Math.ceil(o.top / step); j * step < o.top + PLOT; j++) for (let i = Math.ceil(o.left / step); i * step < o.left + PLOT; i++) {
        const x = (i + 0.9 * (dice(i, j, 10 + k) - 0.5)) * step, z = (j + 0.9 * (dice(i, j, 20 + k) - 0.5)) * step;
        if (!terrain.covers(x, z, 2)) continue;
        if (!terrain.photoAt(x, z, rgb, soft)) {
          o.old = true;
          continue;
        }
        const own = dice(i, j, 30 + k), light = rgb[0] + rgb[1] + rgb[2], around = soft[0] + soft[1] + soft[2], green = rgb[1] - rgb[2] - 0.08 * light;
        if (rgb[0] - rgb[2] < 14 && rgb[1] - rgb[2] < 14 && light > 210 || light > 560) continue; // road, roof, gravel or rock
        if (this.road(x, z) > 0.3) continue;
        let size, leafy = false;
        if (k === 0) {
          const chance = (around - light) / 110 + green / 90 - 0.06;
          if (own > chance) continue;
          size = 0.55 + 0.75 * dice(i, j, 40);
          leafy = rgb[1] - rgb[0] > 4 + 14 * dice(i, j, 60);
        } else {
          if (light > 520 || own > 0.75) continue; // bare dirt
          size = 0.22 + 0.33 * dice(i, j, 41);
        }
        const lift = (0.9 + 0.25 * dice(i, j, 50)) * (fine ? Math.min(1, 330 / Math.max(1, around)) : 1);
        let [r, g, b] = [0, 1, 2].map((q) => (0.5 * rgb[q] + 0.5 * soft[q]) * lift);
        if (fine && k === 0 && !leafy) {
          // Sage is greyer than the ground it stands on, and the same silvery green all over.
          const l = (r + g + b) / 3;
          [r, g, b] = [0.5 * r + 0.5 * l * 0.98, 0.5 * g + 0.5 * l * 1.06, 0.5 * b + 0.5 * l * 0.92];
        }
        out.push(x, terrain.heightAt(x, z) - 0.05, z, size, Math.cos(own * 40), Math.sin(own * 40), r, g, b, leafy ? 1 : 0, dice(i, j, 70));
      }
    }
  }
}
