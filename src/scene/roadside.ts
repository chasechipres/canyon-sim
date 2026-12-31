// Close-up roads for the film look, kept near the camera: a graded surface with wheel tracks and loose gravel, and tall dry grass along
// both edges. It's only made around the camera and only when that's near the ground. The road's line, width and colour are
// the map's; its evenness, the tracks and every blade of grass are a guess.
import * as THREE from "three";
import type { RoadLine } from "./cover.ts";
import { NOISE_GLSL } from "./groundGlsl.ts";
import { SNOW_GLSL, TONED_GLSL } from "./snow.ts";
import { reaches, type Patch } from "../map/tiles.ts";
import { goOn } from "./share.ts";
import { emptyShape, finerThan, sendFirst } from "./spare.ts";
import type { Terrain } from "./terrain.ts";

const dice = (a: number, b: number, k: number) => {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(k, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
const STEP = 1.5, ACROSS = 8, FAR = 260, GRASS = 62, TUFTS = 18000;
/** Milliseconds a picture may wait for it, as for the picture of the roads (snow.ts). */
const SPELL = 4;

/** A tuft of bent blades about 1 m tall. The numbers in uv: how far up a blade, and which one. */
function tuft(blades: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], tri: number[] = [];
  for (let b = 0; b < blades; b++) {
    const r = (k: number) => dice(b, 77, k), a = r(1) * 6.283, tall = 0.45 + 0.6 * r(2), bend = 0.1 + 0.42 * r(3) ** 1.5, foot = 0.13 * Math.sqrt(r(4)), fx = Math.cos(a * 3) * foot, fz = Math.sin(a * 3) * foot, wide = 0.0065 + 0.005 * r(5);
    const from = pos.length / 3, side = a + 1.57 + (r(6) - 0.5);
    for (let k = 0; k <= 3; k++) {
      const t = k / 3, out = bend * t * t, w = wide * (1 - t ** 2.2 * 0.92), x = fx + Math.cos(a) * out, z = fz + Math.sin(a) * out, y = tall * t * (1 - 0.25 * bend * t);
      for (const s of [-1, 1]) {
        pos.push(x + Math.cos(side) * w * s, y, z + Math.sin(side) * w * s);
        uv.push(t, r(7));
      }
      if (k) tri.push(from + 2 * k - 2, from + 2 * k - 1, from + 2 * k, from + 2 * k - 1, from + 2 * k + 1, from + 2 * k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(tri);
  g.computeVertexNormals();
  return g;
}

interface Point { x: number; z: number; y: number; bank: number; sx: number; sz: number; along: number; rgb: [number, number, number] }

export class Roadside {
  readonly group = new THREE.Group();
  /** Other things stand here now: shadows need another look. */
  onGrown: () => void = () => {};
  private readonly grass: THREE.InstancedMesh;
  private readonly tint: THREE.InstancedBufferAttribute;
  private readonly road: THREE.Mesh;
  private readonly uniforms = { uWind: { value: 0 }, uGround: { value: null as THREE.DataArrayTexture | null }, uEye: { value: new THREE.Vector3(1e9, 0, 0) }, uSnow: { value: 0 }, uLaden: { value: 0 } };
  private readonly at = new THREE.Vector3(1e9, 0, 0);
  private stale = true;
  /** The road and its grass from here, while they're being worked out. The last ones stand until then. */
  private job: Generator<void> | null = null;
  private lines: { points: Point[]; half: number; paved: boolean; id: number }[] = [];
  private readonly laidAt = new THREE.Vector3(1e9, 0, 0);
  private readonly was = new THREE.Vector3(1e9, 0, 0);
  /** How fast the camera goes, m/s. */
  private pace = 0;
  private readonly most: number;
  /** The points of every stretch laid, by 4 m square, for finding the height of the road. */
  private readonly laid = new Map<number, { points: Point[]; k: number; half: number }[]>();

  constructor(private readonly terrain: Terrain, private readonly roads: () => Iterable<RoadLine>, light: boolean) {
    this.most = light ? 2500 : TUFTS;
    this.uniforms.uSnow = terrain.uniforms.uSnow;
    this.uniforms.uLaden = terrain.uniforms.uLaden;
    const g = tuft(11);
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(3 * TUFTS), 3);
    g.setAttribute("aTint", this.tint);
    this.grass = new THREE.InstancedMesh(g, this.grassMaterial(), TUFTS);
    this.grass.customDepthMaterial = this.sway(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), "verge shade");
    this.grass.frustumCulled = false;
    this.grass.castShadow = this.grass.receiveShadow = true;
    this.grass.count = 0;
    finerThan(0.3, this.grass);
    this.road = new THREE.Mesh(emptyShape(), this.roadMaterial());
    this.road.frustumCulled = false;
    this.road.receiveShadow = true;
    this.road.visible = false;
    this.group.add(this.road, this.grass);
  }
  set ground(t: THREE.DataArrayTexture) {
    this.uniforms.uGround.value = t;
  }
  /** Finer ground or photos arrived in a square, or, without one, more roads. */
  again(where?: Patch) {
    this.stale ||= !where || reaches(where, this.at.x, this.at.z, FAR + 5);
  }

  private sway<M extends THREE.Material>(mat: M, key: string, more: (s: THREE.WebGLProgramParametersWithUniforms) => void = () => {}): M {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 aTint;\nuniform float uWind, uSnow;\nuniform vec3 uEye;\nvarying vec3 vTint;\nvarying float vUp;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vec3 foot = instanceMatrix[3].xyz;
float sway = sin(uWind * 1.7 + foot.x * 0.35 + foot.z * 0.21) * 0.5 + sin(uWind * 4.3 + foot.x * 1.9 + foot.z * 1.3 + uv.y * 6.0) * 0.2;
transformed.xz += vec2(0.07, 0.045) * (0.5 + sway) * uv.x * uv.x;
transformed *= 1.0 - smoothstep(${(GRASS * 0.7).toFixed(1)}, ${GRASS.toFixed(1)}, distance(foot.xz, uEye.xz));
transformed.y -= 0.42 * uSnow / instanceMatrix[1].y; // most of it is under the snow
vUp = uv.x;
vTint = aTint * (0.8 + 0.45 * uv.y);`);
      more(s);
    };
    return mat;
  }
  private grassMaterial() {
    return this.sway(new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide }), "verge", (s) => {
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vTint;\nvarying float vUp;")
        .replace("#include <map_fragment>", "diffuseColor.rgb = vTint * (0.22 + 0.95 * vUp);")
        // Light a tuft as one soft thing, with some of each blade's own turn, and let low sun shine through it.
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(mix(normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0), (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, 0.55));\nvec3 nonPerturbedNormal = normal;")
        .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>
float through = pow(saturate(dot(-geometryViewDir, directLight.direction) * 0.5 + 0.5), 3.0);
reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(1.0, 0.86, 0.6) * (0.25 + 0.9 * through) * vUp * RECIPROCAL_PI;`);
    });
  }
  private roadMaterial() {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.92, transparent: true });
    mat.customProgramCacheKey = () => "graded road";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aRoad;\nattribute vec3 aTint;\nvarying vec4 vRoad;\nvarying vec3 vTint, vAt, vRight;\nattribute vec3 aRight;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRoad = aRoad;\nvRight = aRight;\nvTint = aTint;\nvAt = position;")
        // Sits on the ground, but the ground's own small bumps mustn't show through it.
        .replace("#include <project_vertex>", "#include <project_vertex>\n{ vec4 closer = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(0.5, 0.12 + 0.02 * length(mvPosition.xyz)) / max(length(mvPosition.xyz), 0.5)), 1.0); gl_Position.z = closer.z / closer.w * gl_Position.w; }");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
uniform highp sampler2DArray uGround;
varying vec4 vRoad; // metres from the middle, metres along, half the width, paved or not
varying vec3 vTint, vAt, vRight;
uniform float uSnow, uLaden;
${NOISE_GLSL}${SNOW_GLSL}
vec3 lean;`)
        .replace("void main() {", `${TONED_GLSL}\nvoid main() {`)
        .replace("#include <map_fragment>", `
float u = vRoad.x, half_ = vRoad.z, side = abs(u), wander = 0.35 * (noise(vec2(vRoad.y * 0.05, 3.0)) - 0.5);
// Two lanes, each with a pair of tracks pressed flat by wheels.
float lane = side - half_ * 0.5 + wander * sign(u), track = exp(-pow((abs(lane) - 0.78) / 0.30, 2.0));
float worn = clamp(track * (0.75 + 0.5 * noise(vec2(vRoad.y * 0.21, u))), 0.0, 1.0);
vec2 at = vAt.xz;
vec3 loose = texture(uGround, vec3(at * 0.62, 3.0)).rgb, packed_ = texture(uGround, vec3(at * 0.5 + 0.3, 2.0)).rgb, tar = texture(uGround, vec3(at * 0.7, 6.0)).rgb;
vec3 dirt = mix(loose, packed_, clamp(0.45 + worn + 0.5 * (fbm(at * 0.9) - 0.5), 0.0, 1.0)), s = mix(dirt, tar, vRoad.w);
float far = length(vViewPosition), wash = fbm(at * vec2(0.13, 0.13)), dusty = 1.0 + 0.5 * (wash - 0.5) + (1.0 - vRoad.w) * (0.24 * worn - 0.30 * exp(-lane * lane * 7.0) * (0.4 + noise(vec2(vRoad.y * 0.4, 9.0))) - 0.2 * smoothstep(0.7, 1.0, side / half_));
diffuseColor.rgb = vTint * dusty * mix(1.0, 0.1 + 1.8 * s.r, 1.0 - smoothstep(30.0, 140.0, far));
float edge = half_ + 0.55 * (fbm(at * 0.8) - 0.5) + 0.25 * (loose.r - 0.5);
diffuseColor.a = 1.0 - smoothstep(edge - 0.55, edge + 0.15, side);
if (diffuseColor.a < 0.02) discard;
lean = vec3(s.g * 2.0 - 1.0, 0.0, 1.0 - s.b * 2.0) * mix(0.4, 0.15, max(worn, vRoad.w)) * (1.0 - smoothstep(12.0, 70.0, far));
if (uSnow > 0.0) {
  float lies = smoothstep(0.25, 0.6, uSnow), cut;
  vec2 bumps, right = normalize(vRight.xz + 1e-5);
  vec3 snow = packedSnow(u, half_, smoothstep(0.3, 1.0, uLaden), far, at, cut, bumps);
  bumps = bumpy(vAt) * (bumps + right * cut);
  vec3 land = normalize((vec4(normalize(vNormal), 0.0) * viewMatrix).xyz), lit = normalize(land - vec3(bumps.x, 0.0, bumps.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, half_ * vRoad.w > 7.9 ? cleared(u, at, diffuseColor.rgb) : toned(snow, normalize(mix(land, lit, 0.4)), land), lies);
  lean = mix(lean, half_ * vRoad.w > 7.9 ? vec3(0.0) : lit - land, lies);
}`)
        .replace("#include <normal_fragment_maps>", "normal = normalize(normal + (viewMatrix * vec4(lean, 0.0)).xyz);");
    };
    return mat;
  }

  update(eye: THREE.Vector3, dt: number) {
    this.uniforms.uWind.value += dt;
    this.uniforms.uEye.value.copy(eye);
    const low = eye.y - this.terrain.heightAt(eye.x, eye.z) < 60 && !!this.uniforms.uGround.value;
    this.group.visible = low;
    if (!low) return;
    // Driving along, all of this again every few metres would show as stutter. The road reaches far enough ahead to be laid now and then.
    this.pace += ((dt > 0 ? Math.min(40, eye.distanceTo(this.was) / dt) : 0) - this.pace) * Math.min(1, 2 * dt);
    this.was.copy(eye);
    const fast = this.pace > 4, gone = eye.distanceTo(this.at);
    if (!this.job) {
      if (gone < (fast ? 14 : 7) && (fast || !this.stale)) return;
      this.at.copy(eye);
      this.job = this.work(this.at.clone(), !fast || eye.distanceTo(this.laidAt) > 56);
    }
    if (goOn(this.job, SPELL)) this.job = null;
  }
  /** It goes on with every update. */
  get behind(): boolean {
    return this.group.visible && !!this.job;
  }
  private *work(eye: THREE.Vector3, again: boolean): Generator<void> {
    if (again) {
      this.stale = false;
      this.laidAt.copy(eye);
      const lines: Roadside["lines"] = [];
      let id = 0;
      for (const r of this.roads()) {
        id++;
        if (r.width < 5 || !r.line.some(([x, z], k) => { const [a, b] = r.line[k + 1] ?? [x, z]; return near(eye, x, z, a, b) < FAR; })) continue;
        for (const points of this.grade(r, eye)) lines.push({ points, half: r.width / 2, paved: r.paved, id });
        yield;
      }
      this.lay(this.lines = lines);
      yield;
    }
    yield* this.plant(this.lines, eye);
    this.onGrown();
  }

  /** Points along the stretches of a road near the eye, evened out as a grader would leave them. */
  private grade(r: RoadLine, eye: THREE.Vector3): Point[][] {
    const out: Point[][] = [], soft = [0, 0, 0, 0], t = this.terrain;
    let run: Point[] = [], gone = 0;
    const colour = (x: number, z: number): [number, number, number] | null => (t.photoAt(x, z, soft, soft) ? [(soft[0] / 255) ** 2.2, (soft[1] / 255) ** 2.2, (soft[2] / 255) ** 2.2] : null);
    for (let k = 0; k + 1 < r.line.length; k++) {
      const [x0, z0] = r.line[k], [x1, z1] = r.line[k + 1], l = Math.hypot(x1 - x0, z1 - z0);
      if (l < 0.01) continue;
      for (let d = Math.ceil(gone / STEP) * STEP - gone; d < l; d += STEP) {
        const x = x0 + ((x1 - x0) * d) / l, z = z0 + ((z1 - z0) * d) / l;
        if (Math.hypot(x - eye.x, z - eye.z) > FAR) {
          if (run.length > 3) out.push(run);
          run = [];
          continue;
        }
        run.push({ x, z, y: 0, bank: 0, sx: 0, sz: 0, along: gone + d, rgb: [0.2, 0.17, 0.13] });
      }
      gone += l;
    }
    if (run.length > 3) out.push(run);
    for (const p of out) {
      // Round the corners of the mapped line, then find each point's side and slope.
      for (let q = 0; q < 6; q++) for (let k = 1; k + 1 < p.length; k++) {
        p[k].x = 0.5 * p[k].x + 0.25 * (p[k - 1].x + p[k + 1].x);
        p[k].z = 0.5 * p[k].z + 0.25 * (p[k - 1].z + p[k + 1].z);
      }
      const y: number[] = [], bank: number[] = [], rgb: [number, number, number][] = [];
      p.forEach((a, k) => {
        const b = p[Math.min(p.length - 1, k + 1)], c = p[Math.max(0, k - 1)], l = Math.hypot(b.x - c.x, b.z - c.z) || 1;
        a.sx = -(b.z - c.z) / l;
        a.sz = (b.x - c.x) / l;
        const w = r.width * 0.32, one = t.heightAt(a.x + a.sx * w, a.z + a.sz * w), two = t.heightAt(a.x - a.sx * w, a.z - a.sz * w), mid = t.heightAt(a.x, a.z);
        const flat = (one + two + mid) / 3, turn = THREE.MathUtils.clamp((one - two) / (2 * w), -0.07, 0.07);
        // As high as the bumps across it, so none comes through.
        let over = 0;
        for (let u = -0.42; u <= 0.43; u += 0.14) over = Math.max(over, t.heightAt(a.x + a.sx * u * r.width, a.z + a.sz * u * r.width) - flat - turn * u * r.width);
        y.push(flat + Math.min(over, 0.35) * 0.8);
        bank.push(turn);
        rgb.push(colour(a.x, a.z) ?? rgb[k - 1] ?? a.rgb);
      });
      p.forEach((a, k) => {
        let n = 0, h = 0, s = 0, c0 = 0, c1 = 0, c2 = 0;
        for (let j = Math.max(0, k - 5); j <= Math.min(p.length - 1, k + 5); j++) {
          const w = 6 - Math.abs(j - k);
          n += w;
          h += w * (y[j] - 0);
          s += w * bank[j];
          c0 += w * rgb[j][0];
          c1 += w * rgb[j][1];
          c2 += w * rgb[j][2];
        }
        a.y = h / n;
        a.bank = THREE.MathUtils.clamp(s / n, -0.07, 0.07);
        // The photo was taken in full sun: bring pale ground down to what the light here should start from.
        const l = (0.3 * c0 + 0.6 * c1 + 0.1 * c2) / n, dim = Math.min(1, 0.33 / Math.max(l, 0.01));
        a.rgb = [(c0 / n) * dim, (c1 / n) * dim, Math.min(c2 / n, (c1 / n) * 0.9) * dim];
      });
    }
    return out;
  }

  /** Height of the road's surface as it's drawn, or null off the road. */
  heightAt(x: number, z: number): number | null {
    let best: { points: Point[]; k: number; half: number } | null = null, near = Infinity;
    const c = Math.round(x / 4), r = Math.round(z / 4);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const q of this.laid.get((r + j) * 65536 + c + i) ?? []) {
      const p = q.points[q.k], d = Math.hypot(p.x - x, p.z - z);
      if (d < near) [near, best] = [d, q];
    }
    if (!best) return null;
    const { points, k, half } = best, p = points[k], across = (x - p.x) * p.sx + (z - p.z) * p.sz, wide = half + 0.7;
    if (Math.abs(across) > wide || near > Math.hypot(wide, STEP)) return null;
    const on = (x - p.x) * p.sz - (z - p.z) * p.sx, o = points[Math.min(points.length - 1, Math.max(0, k + Math.sign(on)))], gap = Math.hypot(o.x - p.x, o.z - p.z), t = gap > 0.1 ? Math.min(1, Math.abs(on) / gap) : 0;
    return p.y + (o.y - p.y) * t + (p.bank + (o.bank - p.bank) * t) * across + 0.05 * (1 - (across / wide) ** 2) + 0.03;
  }

  private lay(lines: { points: Point[]; half: number; paved: boolean }[]) {
    this.laid.clear();
    for (const { points, half } of lines) points.forEach((p, k) => {
      const key = Math.round(p.z / 4) * 65536 + Math.round(p.x / 4), list = this.laid.get(key);
      if (list) list.push({ points, k, half });
      else this.laid.set(key, [{ points, k, half }]);
    });
    const pos: number[] = [], normal: number[] = [], road: number[] = [], right: number[] = [], tint: number[] = [], tri: number[] = [];
    for (const { points, half, paved } of lines) {
      const from = pos.length / 3, wide = half + 0.7;
      points.forEach((p, k) => {
        const b = points[Math.min(points.length - 1, k + 1)], c = points[Math.max(0, k - 1)], climb = (b.y - c.y) / (Math.hypot(b.x - c.x, b.z - c.z) || 1);
        for (let i = 0; i <= ACROSS; i++) {
          const u = (i / ACROSS) * 2 - 1, d = u * wide, crown = 0.05 * (1 - u * u);
          pos.push(p.x + p.sx * d, p.y + p.bank * d + crown + 0.03, p.z + p.sz * d);
          const fx = p.sz, fz = -p.sx, tilt = -p.bank + (0.1 * u) / wide; // forward is along the road
          normal.push(p.sx * tilt - fx * climb, 1, p.sz * tilt - fz * climb);
          road.push(d, p.along, half, paved ? 1 : 0);
          right.push(p.sx, 0, p.sz);
          tint.push(...p.rgb);
          if (k && i) {
            const q = from + k * (ACROSS + 1) + i;
            tri.push(q - ACROSS - 2, q - ACROSS - 1, q - 1, q - ACROSS - 1, q, q - 1);
          }
        }
      });
    }
    const g = this.road.geometry;
    g.dispose();
    const next = (this.road.geometry = new THREE.BufferGeometry());
    next.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    next.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    next.setAttribute("aRoad", new THREE.Float32BufferAttribute(road, 4));
    next.setAttribute("aRight", new THREE.Float32BufferAttribute(right, 3));
    next.setAttribute("aTint", new THREE.Float32BufferAttribute(tint, 3));
    next.setIndex(tri);
    this.road.visible = tri.length > 0;
  }

  private *plant(lines: { points: Point[]; half: number; id: number }[], eye: THREE.Vector3): Generator<void> {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3(), soft = [0, 0, 0, 0], t = this.terrain;
    let n = 0;
    const close = lines.map((o) => ({ ...o, points: o.points.filter((c) => Math.hypot(c.x - eye.x, c.z - eye.z) < GRASS + 12) }));
    for (const { points, half, id } of close) for (const p of points) {
      const off = Math.hypot(p.x - eye.x, p.z - eye.z);
      if (off > GRASS) continue;
      yield;
      // Thick at the edge where water runs off, thinner further out, in patches.
      // Other roads close enough for this one's grass to land on.
      const others = close.flatMap((o) => (o.id === id ? [] : o.points.filter((c) => Math.hypot(c.x - p.x, c.z - p.z) < half + 8 + o.half).map((c) => ({ x: c.x, z: c.z, half: o.half }))));
      const many = Math.round(46 * (off < 18 ? 1 : 0.62)), slot = Math.round(p.along / STEP);
      for (let k = 0; k < many && n < this.most; k++) {
        const r = (j: number) => dice(slot * 64 + k, id, j), s = r(1) < 0.5 ? -1 : 1, d = half + 0.1 + 6.5 * r(2) ** 1.9, patch = 0.5 + 0.5 * Math.sin(p.along * 0.23 + s * 2 + id) * Math.sin(p.along * 0.071 + d * 0.4);
        if (r(3) > 0.45 + 0.7 * patch) continue;
        const f = (r(4) - 0.5) * STEP, x = p.x + p.sx * d * s + p.sz * f, z = p.z + p.sz * d * s - p.sx * f;
        if (others.some((c) => Math.hypot(c.x - x, c.z - z) < c.half)) continue;
        const tall = (0.38 + 0.5 * r(5)) * (d < half + 0.8 ? 0.7 : 1);
        at.set(x, t.heightAt(x, z) - 0.03, z);
        m.compose(at, q.setFromAxisAngle(up, r(6) * 6.283), size.set(tall * 1.15, tall, tall * 1.15));
        this.grass.setMatrixAt(n, m);
        // Straw, a little of it still green, as light or dark as the photo is there.
        const seen = t.photoAt(x, z, soft, soft), l = seen ? THREE.MathUtils.clamp(((0.3 * soft[0] + 0.6 * soft[1] + 0.1 * soft[2]) / 255) ** 2.2, 0.12, 0.34) : 0.2, g = r(7) < 0.16 ? 1 : 0;
        this.tint.setXYZ(n++, l * (g ? 0.8 : 1.34 + 0.25 * r(8)), l * (g ? 1.02 : 1.17 + 0.18 * r(8)), l * (g ? 0.5 : 0.74));
      }
    }
    this.grass.count = n;
    sendFirst(n, this.grass.instanceMatrix, this.tint);
  }
}

const near = (p: THREE.Vector3, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax, dz = bz - az, t = Math.min(1, Math.max(0, ((p.x - ax) * dx + (p.z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(ax + dx * t - p.x, az + dz * t - p.z);
};
