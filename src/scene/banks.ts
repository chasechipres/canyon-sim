// What a plow leaves along a road close to the camera: a cut bank of snow on each side, shin to knee high, and the white marker poles with
// a red band that show where the road is. They stand while there's snow. The roads are the map's; the banks' height and
// lumps, and where the poles stand, are by eye.
import * as THREE from "three";
import { reaches, type Patch } from "../map/tiles.ts";
import type { RoadLine } from "./cover.ts";
import { NOISE_GLSL } from "./groundGlsl.ts";
import { BANKS, CLEAR, SNOW_GLSL, TONED_GLSL } from "./snow.ts";
import { goOn } from "./share.ts";
import { emptyShape, finerThan } from "./spare.ts";
import type { Terrain } from "./terrain.ts";

const STEP = 0.6;
/** Milliseconds a picture may wait for new banks, as for the picture of the roads (snow.ts). */
const SPELL = 4;
/** How far off the banks are drawn from every spot, m. */
const FINE = 32;
/** Roads narrower than this are driveways and tracks: no poles, and lower banks, m. */
const LANE = 6;
/** Metres between poles on one side, how far off they're drawn, how tall they stand and how thick. */
const POLES = 28, POLES_FAR = 170, TALL = 1.65, THICK = 0.024, MOST = 160;
/** A bank's outline from the road outward: metres out from the road's edge, share of its height, how far lumps move it, as shares of
 * its height, and how light it is: less of the sky reaches its foot. A steep cut that rounds off at the top, then thrown snow that runs out onto the drifts. */
const OUTLINE: [number, number, number, number][] = [[-0.1, -0.2, 0, 0.8], [0.03, 0.12, 0.35, 0.8], [0.09, 0.5, 0.5, 0.92], [0.17, 0.86, 0.4, 1], [0.38, 1, 0.45, 1.07], [0.8, 0.8, 0.5, 1], [1.5, 0.42, 0.35, 0.95], [2.8, -0.25, 0, 1]];
/** Lumps the plow threw, per metre of bank, how far off they lie, and a ball of few corners to make them of. */
const THROWN = 1.5, THROWN_FAR = 38, BALL = new THREE.IcosahedronGeometry(1, 0).attributes.position;

/** How much light snow throws back: fresh snow about nine tenths, less by the time it has bounced around a road. */
const THROWS = "0.85";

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

/** Which way a stretch of bank faces at each of its corners, from its neighbours'. */
function smooth(pos: number[], normal: number[], from: number, wide: number, side: number) {
  const to = pos.length / 3, d = (a: number, b: number, k: number) => pos[3 * b + k] - pos[3 * a + k];
  for (let i = from; i < to; i++) {
    const k = (i - from) % wide, a = i - wide >= from ? i - wide : i, b = i + wide < to ? i + wide : i, c = k > 0 ? i - 1 : i, e = k + 1 < wide ? i + 1 : i;
    const [ax, ay, az, ox, oy, oz] = [d(a, b, 0), d(a, b, 1), d(a, b, 2), d(c, e, 0), d(c, e, 1), d(c, e, 2)];
    const x = side * (oy * az - oz * ay), y = side * (oz * ax - ox * az), z = side * (ox * ay - oy * ax), l = Math.hypot(x, y, z) || 1;
    normal[3 * i] = x / l;
    normal[3 * i + 1] = l === 1 && !y ? 1 : y / l;
    normal[3 * i + 2] = z / l;
  }
}

export interface Spot { x: number; z: number; /** To the right of the road's line. */ sx: number; sz: number; along: number }
/** Spots along a road every `step` metres, the same ones wherever it's looked at from, in runs within `reach` of the eye. */
export function* runs(line: [number, number][], eye: { x: number; z: number }, reach: number, step = STEP): Generator<Spot[]> {
  let run: Spot[] = [], gone = 0;
  for (let k = 0; k + 1 < line.length; k++) {
    const [x0, z0] = line[k], [x1, z1] = line[k + 1], l = Math.hypot(x1 - x0, z1 - z0);
    if (l < 0.01) continue;
    // Nothing of a stretch this far off is near: only count its metres.
    const on = Math.min(1, Math.max(0, ((eye.x - x0) * (x1 - x0) + (eye.z - z0) * (z1 - z0)) / (l * l)));
    if (Math.hypot(x0 + on * (x1 - x0) - eye.x, z0 + on * (z1 - z0) - eye.z) < reach) for (let d = Math.ceil(gone / step) * step - gone; d < l; d += step) {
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
  /** New banks, while they're being laid. The last ones stand until these are done. */
  private job: Generator<void> | null = null;
  private readonly terrain: Terrain;
  private readonly road: (x: number, z: number) => number | null;

  /** @param road height of the road's own surface, where it has one */
  constructor(terrain: Terrain, road: (x: number, z: number) => number | null, light: boolean) {
    this.terrain = terrain;
    this.road = road;
    this.reach = light ? BANKS.phone : BANKS.computer;
    this.bank = new THREE.Mesh(emptyShape(), this.snow());
    this.poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1).translate(0, 0.5, 0), this.pole(), MOST);
    this.poles.count = 0;
    finerThan(1, this.poles);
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
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aRise;\nattribute vec3 aSkin;\nuniform vec3 uEye;\nuniform float uSnow, uReach;\nvarying vec3 vAt, vFace;\nvarying vec3 vSkin;\n#if NUM_DIR_LIGHT_SHADOWS > 0\nvarying vec4 vBehind;\n#endif")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
// They sink away toward where they end, and before there's snow enough.
transformed.y -= (aRise + 0.12) * max(smoothstep(uReach * 0.7, uReach * 0.96, distance(position.xz, uEye.xz)), 1.0 - smoothstep(0.35, 0.9, uSnow));
vAt = position;
vFace = normal;
vSkin = aSkin;`)
        // Where the sun's light goes in, on the far side: a little over the snow there, so that the bank's own shadow doesn't count.
        .replace("#include <shadowmap_vertex>", "#include <shadowmap_vertex>\n#if NUM_DIR_LIGHT_SHADOWS > 0\nmat4 to_ = directionalShadowMatrix[0];\nvBehind = to_ * vec4(position - 1.1 * normalize(vec3(to_[0][2], to_[1][2], to_[2][2])) + vec3(0.0, 0.2, 0.0), 1.0);\n#endif")
        // The ground further off is drawn from fewer corners, and can lie some way over them: let that not hide them.
        .replace("#include <project_vertex>", "#include <project_vertex>\n{ vec4 closer = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(0.7, 0.05 + 0.03 * length(mvPosition.xyz)) / max(length(mvPosition.xyz), 1.0)), 1.0); gl_Position.z = closer.z / closer.w * gl_Position.w; }");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vAt, vFace;\nvarying vec3 vSkin;\n#if NUM_DIR_LIGHT_SHADOWS > 0\nvarying vec4 vBehind;\n#endif\n${NOISE_GLSL}${SNOW_GLSL}\nvec3 lit;`)
        .replace("void main() {", `${TONED_GLSL}\nvoid main() {`)
        .replace("#include <map_fragment>", `
// Bumps in the bank's own skin, along it and up it, so they stay round on the steep side: worked into the slope as seen.
float far = length(vViewPosition), near_ = 1.0 - smoothstep(20.0, 70.0, far);
vec2 skin = vSkin.xy;
vec3 a = rise(skin * 2.3), b = vec3(0.5, 0.0, 0.0), c = b, face = normalize(vFace);
if (far < 70.0) b = rise(skin * 6.1 + 9.0);
if (far < 25.0) c = rise(skin * 17.0 + 4.0);
vec2 up2 = 0.075 * 2.3 * a.yz + near_ * 0.036 * 6.1 * b.yz + (1.0 - smoothstep(8.0, 25.0, far)) * 0.011 * 17.0 * c.yz;
vec3 east = dFdx(vAt), south = dFdy(vAt);
vec2 e2 = dFdx(skin), s2 = dFdy(skin);
float area = e2.x * s2.y - e2.y * s2.x;
vec3 along = (east * s2.y - south * e2.y) / area, over = (south * e2.x - east * s2.x) / area;
lit = abs(area) > 1e-9 ? normalize(face - bumpy(vAt) * (up2.x * along / max(dot(along, along), 0.2) + up2.y * over / max(dot(over, over), 0.2))) : face;
float deep = vSkin.z;
#if NUM_DIR_LIGHTS > 0
deep = pow(deep, 1.0 + 1.6 * (1.0 - smoothstep(0.6, 1.4, directionalLights[0].color.g))); // with no sun to shape them, shade in the hollows does
#endif
vec3 snow = SNOW * deep * (0.95 + 0.06 * a.x + 0.04 * near_ * (b.x - 0.5));
diffuseColor.rgb = mix(snow, toned(snow, normalize(mix(face, lit, 0.5)), vec3(0.0, 1.0, 0.0)), 0.35);`)
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(lit, 0.0)).xyz);")
        // Snow lies all round, and throws the sun's and the sky's light back up at whatever leans over it. So the side in shade still reads
        // as snow. Less by day: under trees the snow around is in shade as well.
        .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>
#if NUM_HEMI_LIGHTS > 0 && NUM_DIR_LIGHTS > 0
irradiance += 0.5 * (1.0 - lit.y) * ${THROWS} * (hemisphereLights[0].skyColor + mix(0.8, 0.3, smoothstep(1.4, 2.4, directionalLights[0].color.g)) * directionalLights[0].color * vec3(0.8, 0.95, 1.15) * max(0.0, dot(directionalLights[0].direction, viewMatrix[1].xyz)));
#endif
// A low sun comes through where the bank is thin, at its crest and in clods, unless something else keeps it off the far side. Redder than it
// went in, as it's low; how much is by eye.
#if NUM_DIR_LIGHTS > 0 && NUM_DIR_LIGHT_SHADOWS > 0
float thin = shining(vAt) * smoothstep(0.97, 1.06, vSkin.z);
if (thin > 0.01) {
  thin *= getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowIntensity, directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vBehind);
  reflectedLight.directDiffuse += 0.25 * thin * vSunny * directionalLights[0].color * vec3(1.0, 0.78, 0.55);
}
#endif`);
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
    if (!this.job) {
      if (!this.stale && Math.hypot(eye.x - at.x, eye.z - at.z) < this.reach * 0.17) return !was;
      this.stale = false;
      at.copy(eye);
      this.job = this.lay([...roads()].filter((r) => r.width >= 4 && !(r.paved && r.width >= CLEAR)));
    }
    if (!goOn(this.job, SPELL)) return !was;
    this.job = null;
    return true;
  }
  /** New banks are still being laid: it goes on with every update. */
  get behind(): boolean {
    return this.group.visible && !!this.job;
  }

  private *lay(roads: RoadLine[]): Generator<void> {
    const { terrain: t, at, reach, poles } = this, pos: number[] = [], skin: number[] = [], up: number[] = [], tri: number[] = [], normal: number[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), tip = new THREE.Vector3(), foot = new THREE.Vector3(), size = new THREE.Vector3(THICK, TALL, THICK), upward = new THREE.Vector3(0, 1, 0);
    const ground = (x: number, z: number) => Math.max(t.drawnAt(x, z), this.road(x, z) ?? -1e9);
    let n = 0;
    const wide = OUTLINE.length;
    for (const { line, width } of roads) {
      const half = width / 2;
      if (width >= LANE) for (const run of runs(line, at, POLES_FAR, POLES / 2)) for (const p of run) {
        if (n >= MOST) continue;
        const side = Math.round((2 * p.along) / POLES) % 2 ? -1 : 1; // each across from the middle of the gap on the other side
        const out = side * (half + 0.35 + 0.3 * dice(p.x, p.z)), x = p.x + p.sx * out, z = p.z + p.sz * out;
        if (!t.covers(x, z, 2) || t.lanes.on(x, z, 0)) continue;
        tip.set(0.12 * (dice(p.x + 7, p.z) - 0.5), 1, 0.12 * (dice(p.x, p.z + 7) - 0.5)).normalize();
        poles.setMatrixAt(n++, m.compose(foot.set(x, t.drawnAt(x, z), z), q.setFromUnitVectors(upward, tip), size));
      }
      for (const run of runs(line, at, reach)) for (const side of [1, -1]) {
        let from = -1; // where this stretch of bank began
        const done = () => {
          if (from >= 0) smooth(pos, normal, from, wide, side);
          from = -1;
        };
        for (const p of run) {
          // Every other spot will do further off.
          if (Math.round(p.along / STEP) % 2 && Math.hypot(p.x - at.x, p.z - at.z) > FINE) continue;
          const ex = p.x + p.sx * side * half, ez = p.z + p.sz * side * half;
          // Open where another road or a driveway comes in, and off the map.
          if (!t.covers(ex, ez, 4) || t.lanes.on(ex, ez, 0.3)) {
            done();
            continue;
          }
          const edge = ground(ex, ez), over = ground(ex + p.sx * side * 1.2, ez + p.sz * side * 1.2), far = ground(ex + p.sx * side * 2.8, ez + p.sz * side * 2.8);
          // Lower where the slope above runs down to the road, and along driveways. Here and there a piece has broken off.
          const broken = THREE.MathUtils.smoothstep(lumps(ex - 90, ez + 40, 1.7), 0.62, 0.8), climb = (far - edge) / 2.8;
          const high = (width >= LANE ? 0.46 : 0.26) * (0.6 + 0.75 * lumps(ex, ez, 3.1)) * (1 - 0.4 * broken) * (1 - 0.65 * THREE.MathUtils.smoothstep(climb, 0.08, 0.4)), wobble = 0.34 * (lumps(ex + 50, ez, 2.3) - 0.5) + 0.16 * broken;
          const first = pos.length / 3;
          let last = 0;
          OUTLINE.forEach(([out, tall, rough, light], k) => {
            const lump = rough && lumps(ex + 31 * k, ez - 17 * k, 1) - 0.5, d = out + wobble + (k > 0 && k < 4 ? -0.5 : 0.8) * rough * high * lump, y = d < 0 ? edge : d < 1.2 ? edge + ((over - edge) * d) / 1.2 : over + ((far - over) * (d - 1.2)) / 1.6;
            const rise = high * (tall + rough * lump);
            pos.push(ex + p.sx * side * d, y + rise, ez + p.sz * side * d);
            const [o, u] = k ? OUTLINE[k - 1] : OUTLINE[k];
            last += Math.hypot(out - o, (tall - u) * 0.45);
            skin.push(p.along, side * (last + 40), light);
            up.push(Math.max(0, rise));
          });
          if (from < 0) from = first;
          else for (let k = 0; k + 1 < wide; k++) {
            const a = first - wide + k, b = first + k;
            side > 0 ? tri.push(a, a + 1, b, b, a + 1, b + 1) : tri.push(a, b, a + 1, b, b + 1, a + 1);
          }
        }
        done();
        for (const p of run) if (width >= LANE && dice(p.x * 9, p.z * 9 + side) < THROWN * STEP && Math.hypot(p.x - at.x, p.z - at.z) < THROWN_FAR) {
          // More of them close to the bank, some rolled back onto the road's edge.
          const throwTo = dice(p.x * 7 + side, p.z * 7), out = side * (half - 0.35 + 2.6 * throwTo * throwTo), x = p.x + p.sx * out + 0.5 * p.sz * (throwTo - 0.5), z = p.z + p.sz * out - 0.5 * p.sx * (throwTo - 0.5);
          if (out * side > half - 0.05 && out * side < half + 0.7 || !t.covers(x, z, 2) || (out * side > half && t.lanes.on(x, z, 0))) continue;
          const big = (0.04 + 0.11 * dice(p.x * 5, p.z * 5 + side) ** 2) * (out * side < half ? 0.6 : 1), foot = pos.length / 3, beyond = out * side - half, y = ground(x, z) + (beyond > 0 ? 0.42 * Math.max(0, 1.1 - 0.5 * beyond) * 0.45 : 0);
          for (let k = 0; k < BALL.count; k++) {
            const bx = BALL.getX(k), by = BALL.getY(k), bz = BALL.getZ(k), dent = 0.75 + 0.5 * dice(bx * 40 + p.x * 3, by * 40 + bz * 90 + p.z * 3);
            pos.push(x + big * dent * bx * 1.25, y + big * dent * by * 0.8 + big * 0.35, z + big * dent * bz);
            normal.push(bx * 0.6, by * 0.6 + 0.6, bz * 0.6); // snow lets light through, so small lumps of it have no dark side
            skin.push(x + big * bx, z + big * (bz + by), 1.03);
            up.push(0.2);
            tri.push(foot + k);
          }
        }
        yield;
      }
    }
    yield;
    poles.count = n;
    poles.instanceMatrix.needsUpdate = true;
    const g = new THREE.BufferGeometry();
    g.setAttribute("aSkin", new THREE.Float32BufferAttribute(skin, 3));
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute("aRise", new THREE.Float32BufferAttribute(up, 1));
    g.setIndex(tri);
    this.bank.geometry.dispose();
    this.bank.geometry = g;
    this.bank.visible = tri.length > 0;
  }
}
