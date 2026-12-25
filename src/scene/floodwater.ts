// Water in the creeks during a storm: a ribbon along each bed, as high and as wide as its flow makes it. The ground itself cuts
// its edges, so it spreads where the land is flat and stays in the ditch where it isn't.
import * as THREE from "three";
import type { Lines } from "../sim/rain/beds.ts";
import { NOISE_GLSL } from "./fireGlsl.ts";

const VERTEX = `
attribute vec2 aSide;
attribute vec4 aBed; // depth low and high, reach, full flow
attribute vec2 aFlow; // now and next
attribute float aAlong;
uniform float uMix, uPixel;
varying vec4 vWater; // along, across, flow, speed
varying float vHalf;
varying vec3 vFlowDir;
float depthOf(float q) { return aBed.x * pow(max(q, 0.0) / (aBed.w / 20.0), log(aBed.y / aBed.x) / log(20.0)); }`;
const PLACE = `
float q = mix(aFlow.x, aFlow.y, uMix), deep = min(6.0, depthOf(q)), wide = 0.0;
vec3 transformed = position;
if (q > 0.004) {
  // As wide as the banks could need at this depth: the ground hides the rest.
  wide = 0.8 + aBed.z * min(1.5, pow(deep / aBed.y, 0.7)) + deep;
  // From afar a creek is thinner than a pixel and the ground is drawn coarser: keep it in sight, more so the more it carries.
  float away = distance(cameraPosition, (modelMatrix * vec4(position, 1.0)).xyz);
  float thin = away * uPixel * clamp(0.5 + 0.3 * log2(1.0 + 4.0 * q), 0.0, 2.0) * smoothstep(0.02, 0.15, q);
  wide = mix(max(wide, thin), max(min(wide, 5.0), thin), smoothstep(400.0, 1500.0, away));
  transformed.y += deep + max(0.0, away - 250.0) * 0.0016;
}
transformed.xz += aSide * wide;
vWater = vec4(aAlong, dot(aSide, aSide) > 0.0 ? sign(uv.x) : 0.0, q, sqrt(deep));
vHalf = wide;`;
const PAINT = `
// Storm water here is brown with silt, with foam where it's fast.
float swift = clamp(vWater.w * 1.2, 0.2, 1.6), run = vWater.x + uTime * (0.8 + 1.6 * swift), side = vWater.y * vHalf;
float near = 1.0 - smoothstep(60.0, 500.0, length(vViewPosition));
float streak = noise(vec2(run * 0.35, side * 2.2)) * 0.6 + noise(vec2(run * 1.3, side * 5.0)) * 0.4;
float foam = smoothstep(0.72, 0.95, streak + 0.12 * swift) * near * smoothstep(0.1, 0.6, swift);
vec3 mud = mix(vec3(0.08, 0.055, 0.032), vec3(0.135, 0.097, 0.06), streak);
// From afar it shows the sky more than its silt, which also tells it from a dirt road.
mud = mix(vec3(0.06, 0.13, 0.17), mud, mix(0.12, 1.0, 1.0 - smoothstep(250.0, 1500.0, length(vViewPosition))));
diffuseColor = vec4(mix(mud, vec3(0.42, 0.36, 0.28), foam * 0.6), smoothstep(0.004, 0.03, vWater.z) * mix(0.96, 0.88, near));`;

export class FloodWater {
  readonly mesh: THREE.Mesh;
  private readonly flow: THREE.BufferAttribute;
  private readonly uniforms = { uMix: { value: 0 }, uPixel: { value: 0.001 } };

  /** Lines are in the map's metres, `half` turns them into the scene's, and `zero` is the height at its floor. */
  constructor(l: Lines, half: number, zero: number, time: { value: number }) {
    const n = l.x.length, pos = new Float32Array(n * 6), side = new Float32Array(n * 4), bed = new Float32Array(n * 8), along = new Float32Array(n * 2), uv = new Float32Array(n * 4), index: number[] = [];
    // Which way each creek runs at a point, from both sides of it.
    const dx = new Float32Array(n), dy = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const to = l.next[k];
      if (to < 0) continue;
      const x = l.x[to] - l.x[k], y = l.y[to] - l.y[k], len = Math.hypot(x, y) || 1, w = l.full[k];
      for (const p of [k, to]) {
        dx[p] += (x / len) * w;
        dy[p] += (y / len) * w;
      }
      index.push(2 * k, 2 * k + 1, 2 * to, 2 * k + 1, 2 * to + 1, 2 * to);
    }
    for (let k = 0; k < n; k++) {
      const len = Math.hypot(dx[k], dy[k]) || 1;
      for (const s of [0, 1]) {
        const v = 2 * k + s, way = s ? 1 : -1;
        pos.set([l.x[k] - half, l.z[k] - zero, half - l.y[k]], 3 * v);
        side.set([(way * dy[k]) / len, (way * dx[k]) / len], 2 * v);
        bed.set([l.low[k], l.high[k], l.reach[k], Math.max(0.01, l.full[k])], 4 * v);
        uv.set([way, 0], 2 * v);
        along[v] = l.along[k];
      }
    }
    const geo = new THREE.BufferGeometry(), up = new Float32Array(n * 6);
    for (let v = 1; v < up.length; v += 3) up[v] = 1;
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(up, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("aSide", new THREE.BufferAttribute(side, 2));
    geo.setAttribute("aBed", new THREE.BufferAttribute(bed, 4));
    geo.setAttribute("aAlong", new THREE.BufferAttribute(along, 1));
    this.flow = new THREE.BufferAttribute(new Float32Array(n * 4), 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("aFlow", this.flow);
    geo.setIndex(index);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0, envMapIntensity: 0.7, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    mat.customProgramCacheKey = () => "floodwater";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, { uTime: time });
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>${VERTEX}`).replace("#include <begin_vertex>", PLACE).replace("varying vec3 vFlowDir;", "");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec4 vWater;\nvarying float vHalf;\nuniform float uTime;${NOISE_GLSL}`)
        .replace("#include <map_fragment>", PAINT)
        .replace("#include <normal_fragment_maps>", `
vec2 rip = vec2(noise(vec2(run * 1.1, side * 2.0)), noise(vec2(side * 2.6, run * 0.9 + 7.0))) - 0.5;
normal = normalize((viewMatrix * vec4(normalize(vec3(rip.x * 0.35 * near * swift, 1.0, rip.y * 0.35 * near * swift)), 0.0)).xyz);`);
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
  }
  /** Show the creeks part way between two pictures of their flow. */
  show(now: Float32Array, next: Float32Array) {
    const a = this.flow.array;
    for (let k = 0; k < now.length; k++) {
      a[4 * k] = a[4 * k + 2] = now[k];
      a[4 * k + 1] = a[4 * k + 3] = next[k];
    }
    this.flow.needsUpdate = true;
  }
  /** How far between the two, 0 to 1, and how wide a pixel is one metre away. */
  move(part: number, pixel: number) {
    this.uniforms.uMix.value = part;
    this.uniforms.uPixel.value = pixel;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
