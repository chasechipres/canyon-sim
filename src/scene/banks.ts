// What a plow leaves along a road close to the camera: a cut bank of snow on each side, shin to knee high, and the white marker poles with
// a red band that show where the road is. They stand while there's snow. The roads are the map's; the banks' height and
// lumps, and where the poles stand, are by eye.
import * as THREE from "three";
import { reaches, type Patch } from "../map/tiles.ts";
import type { RoadLine } from "./cover.ts";
import { NOISE_GLSL } from "./groundGlsl.ts";
import { BANKS, CLEAR, SNOW_GLSL, TONED_GLSL } from "./snow.ts";
import type { Terrain } from "./terrain.ts";

const STEP = 1.2;
/** Roads narrower than this are driveways and tracks: no poles, and lower banks, m. */
const LANE = 6;
/** Metres between poles on one side, how far off they're drawn, how tall they stand and how thick. */
const POLES = 28, POLES_FAR = 170, TALL = 1.65, THICK = 0.024, MOST = 160;
/** A bank's outline: metres out from the road's edge, share of its height, and which way it faces (outward, up). The wall and its lip
 * share a corner but not a direction, so the edge stays crisp. */
const OUTLINE: [number, number, number, number][] = [[0.02, -0.15, -1, 0.3], [0.11, 0.86, -1, 0.35], [0.11, 0.86, -0.45, 0.9], [0.27, 1, 0, 1], [0.8, 0.82, 0.25, 1], [1.7, 0.4, 0.3, 1], [2.8, -0.2, 0.2, 1]];

/** Repeatable per-spot dice, 0..1. */
const dice = (x: number, y: number) => {
  let h = Math.imul(Math.round(x), 374761393) ^ Math.imul(Math.round(y), 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Slow ups and downs, 0..1, the same ones each time. */
const lumps = (x: number, z: number, size: number) => {
  const u = x / size, v = z / size, i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g);
  return (dice(i, j) * (1 - s) + dice(i + 1, j) * s) * (1 - t) + (dice(i, j + 1) * (1 - s) + dice(i + 1, j + 1) * s) * t;
};

export interface Spot { x: number; z: number; /** To the right of the road's line. */ sx: number; sz: number; along: number }
/** Spots along a road every STEP metres, the same ones wherever it's looked at from, in runs within `reach` of the eye. */
export function* runs(line: [number, number][], eye: { x: number; z: number }, reach: number): Generator<Spot[]> {
  let run: Spot[] = [], gone = 0;
  for (let k = 0; k + 1 < line.length; k++) {
    const [x0, z0] = line[k], [x1, z1] = line[k + 1], l = Math.hypot(x1 - x0, z1 - z0);
    if (l < 0.01) continue;
    // Nothing of a stretch this far off is near: only count its metres.
    const on = Math.min(1, Math.max(0, ((eye.x - x0) * (x1 - x0) + (eye.z - z0) * (z1 - z0)) / (l * l)));
    if (Math.hypot(x0 + on * (x1 - x0) - eye.x, z0 + on * (z1 - z0) - eye.z) < reach) for (let d = Math.ceil(gone / STEP) * STEP - gone; d < l; d += STEP) {
      const x = x0 + ((x1 - x0) * d) / l, z = z0 + ((z1 - z0) * d) / l;
      if (Math.hypot(x - eye.x, z - eye.z) < reach) run.push({ x, z, sx: -(z1 - z0) / l, sz: (x1 - x0) / l, along: gone + d });
      else if (run.length) {
        yield run;
        run = [];
      }
    }
    gone += l;
  }
  if (run.length) yield run;
}

export class Banks {
  readonly group = new THREE.Group();
  private readonly reach: number;
  private readonly bank: THREE.Mesh;
  private readonly poles: THREE.InstancedMesh;
  private readonly at = new THREE.Vector3(1e9, 0, 0);
  private readonly eye = { value: new THREE.Vector3() };
  private stale = true;
  private readonly terrain: Terrain;
  private readonly road: (x: number, z: number) => number | null;

  /** @param road height of the road's own surface, where it has one */
  constructor(terrain: Terrain, road: (x: number, z: number) => number | null, light: boolean) {
    this.terrain = terrain;
    this.road = road;
    this.reach = light ? BANKS.phone : BANKS.computer;
    this.bank = new THREE.Mesh(new THREE.BufferGeometry(), this.snow());
    this.poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1).translate(0, 0.5, 0), this.pole(), MOST);
    this.poles.count = 0;
    for (const m of [this.bank, this.poles]) {
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      this.group.add(m);
    }
    this.group.visible = false;
  }
  /** Finer ground arrived in a square, or, without one, more roads. */
  again(where?: Patch) {
    this.stale ||= !where || reaches(where, this.at.x, this.at.z, POLES_FAR);
  }

  private snow() {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    mat.customProgramCacheKey = () => "snow bank";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uSnow: this.terrain.uniforms.uSnow, uEye: this.eye, uReach: { value: this.reach } });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aRise;\nuniform vec3 uEye;\nuniform float uSnow, uReach;\nvarying vec3 vAt, vFace;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
// They sink away toward where they end, and before there's snow enough.
transformed.y -= (aRise + 0.12) * max(smoothstep(uReach * 0.7, uReach * 0.96, distance(position.xz, uEye.xz)), 1.0 - smoothstep(0.35, 0.9, uSnow));
vAt = position;
vFace = normal;`)
        // The ground further off is drawn from fewer corners, and can lie some way over them: let that not hide them.
        .replace("#include <project_vertex>", "#include <project_vertex>\n{ vec4 closer = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(0.7, 0.05 + 0.03 * length(mvPosition.xyz)) / max(length(mvPosition.xyz), 1.0)), 1.0); gl_Position.z = closer.z / closer.w * gl_Position.w; }");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vAt, vFace;\n${NOISE_GLSL}${SNOW_GLSL}\nvec3 lit;`)
        .replace("void main() {", `${TONED_GLSL}\nvoid main() {`)
        .replace("#include <map_fragment>", `
float far = length(vViewPosition), near_ = bumpy() * (1.0 - smoothstep(25.0, 80.0, far));
vec2 at = vAt.xz + vAt.y * vec2(0.37, 0.71);
vec3 a = rise(at * 1.9), b = rise(at * 6.7 + 9.0), face = normalize(vFace);
lit = normalize(face - vec3(1.0, 0.0, 0.0) * (0.14 * 1.9 * a.y + near_ * 0.045 * 6.7 * b.y) - vec3(0.0, 0.0, 1.0) * (0.14 * 1.9 * a.z + near_ * 0.045 * 6.7 * b.z));
diffuseColor.rgb = toned(SNOW * (0.93 + 0.08 * a.x) * (0.84 + 0.16 * smoothstep(0.1, 0.7, face.y)), lit, vec3(0.0, 1.0, 0.0));`)
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(lit, 0.0)).xyz);");
    };
    return mat;
  }
  private pole() {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.55 });
    mat.customProgramCacheKey = () => "marker pole";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uSnow: this.terrain.uniforms.uSnow });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uSnow;\nvarying float vUp;")
        // Never thinner than about a pixel of a phone, or they'd flicker.
        .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed.xz *= max(1.0, length((modelViewMatrix * instanceMatrix * vec4(0.0, 0.5, 0.0, 1.0)).xyz) * 0.029);\ntransformed.y *= smoothstep(0.35, 0.6, uSnow);\nvUp = position.y;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vUp;")
        .replace("#include <map_fragment>", "diffuseColor.rgb = vUp > 0.88 && vUp < 0.965 ? vec3(0.62, 0.035, 0.03) : vec3(0.95);")
        .replace("#include <normal_fragment_maps>", "normal = normalize(normal + 1.2 * viewMatrix[1].xyz);"); // light off the snow all round keeps them white
    };
    return mat;
  }

  /** @returns whether they stand differently now, so shadows need another look */
  update(eye: THREE.Vector3, cover: number, roads: () => Iterable<RoadLine>): boolean {
    const { terrain: t, at } = this, was = this.group.visible, low = eye.y - t.heightAt(eye.x, eye.z) < 60;
    this.eye.value.copy(eye);
    this.group.visible = low && cover > 0.35;
    if (!this.group.visible) return was;
    if (!this.stale && Math.hypot(eye.x - at.x, eye.z - at.z) < this.reach * 0.17) return !was;
    this.stale = false;
    at.copy(eye);
    this.lay([...roads()].filter((r) => r.width >= 4 && !(r.paved && r.width >= CLEAR)));
    return true;
  }

  private lay(roads: RoadLine[]) {
    const { terrain: t, at, reach, poles } = this, pos: number[] = [], normal: number[] = [], up: number[] = [], tri: number[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), tip = new THREE.Vector3(), foot = new THREE.Vector3(), size = new THREE.Vector3(THICK, TALL, THICK), upward = new THREE.Vector3(0, 1, 0);
    const ground = (x: number, z: number) => Math.max(t.drawnAt(x, z), this.road(x, z) ?? -1e9);
    let n = 0;
    const wide = OUTLINE.length;
    for (const { line, width } of roads) {
      const half = width / 2;
      if (width >= LANE) for (const run of runs(line, at, POLES_FAR)) for (const p of run) for (const side of [1, -1]) {
        // Across from the middle of the gap on the other side.
        const slot = Math.floor((p.along + (side > 0 ? 0 : POLES / 2)) / POLES), here = (p.along + (side > 0 ? 0 : POLES / 2)) - slot * POLES;
        if (here >= STEP || n >= MOST) continue;
        const out = side * (half + 0.35 + 0.3 * dice(p.x, p.z)), x = p.x + p.sx * out, z = p.z + p.sz * out;
        if (!t.covers(x, z, 2) || t.lanes.on(x, z, 0)) continue;
        tip.set(0.12 * (dice(p.x + 7, p.z) - 0.5), 1, 0.12 * (dice(p.x, p.z + 7) - 0.5)).normalize();
        poles.setMatrixAt(n++, m.compose(foot.set(x, t.drawnAt(x, z), z), q.setFromUnitVectors(upward, tip), size));
      }
      for (const run of runs(line, at, reach)) for (const side of [1, -1]) {
        let last = -1;
        for (const p of run) {
          const ex = p.x + p.sx * side * half, ez = p.z + p.sz * side * half;
          // Open where another road or a driveway comes in, and off the map.
          if (!t.covers(ex, ez, 4) || t.lanes.on(ex, ez, 0.3)) {
            last = -1;
            continue;
          }
          const edge = ground(ex, ez), climb = (t.drawnAt(ex + p.sx * side * 2.5, ez + p.sz * side * 2.5) - edge) / 2.5;
          // Lower where the slope above runs down to the road, and along driveways.
          const high = (width >= LANE ? 0.42 : 0.24) * (0.62 + 0.7 * lumps(ex, ez, 3.1)) * (1 - 0.65 * THREE.MathUtils.smoothstep(climb, 0.08, 0.4)), wobble = 0.3 * (lumps(ex + 50, ez, 2.3) - 0.5);
          const first = pos.length / 3;
          for (const [out, tall, away, upright] of OUTLINE) {
            const d = side * (out + wobble), x = ex + p.sx * d, z = ez + p.sz * d, l = Math.hypot(away, upright), rise = tall * high * (out > 0.2 ? 0.75 + 0.5 * lumps(x, z, 1.4) : 1);
            pos.push(x, (out < 0.2 ? edge : ground(x, z)) + rise, z);
            normal.push((p.sx * side * away) / l, upright / l, (p.sz * side * away) / l);
            up.push(Math.max(0, rise));
          }
          if (last >= 0) for (let k = 0; k + 1 < wide; k++) {
            if (k === 1) continue; // the lip: two corners in one place
            const a = last + k, b = first + k;
            side > 0 ? tri.push(a, a + 1, b, b, a + 1, b + 1) : tri.push(a, b, a + 1, b, b + 1, a + 1);
          }
          last = first;
        }
      }
    }
    poles.count = n;
    poles.instanceMatrix.needsUpdate = true;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute("aRise", new THREE.Float32BufferAttribute(up, 1));
    g.setIndex(tri);
    this.bank.geometry.dispose();
    this.bank.geometry = g;
    this.bank.visible = tri.length > 0;
  }
}
