// Water in the creeks during a storm. Close by it's painted on the ground itself: a small map around the camera says how high the
// nearest creek stands, and the ground's shader shows water wherever it lies lower, so the shores are the land's own. Further off,
// where a creek is thinner than a pixel, it's a ribbon along the bed.
import * as THREE from "three";
import type { Lines } from "../sim/rain/beds.ts";
import { NOISE_GLSL } from "./fireGlsl.ts";
import type { Terrain } from "./terrain.ts";

/** The painted map: texels along a side, and half its side, m. Out to FADE m it's painted, and from there it hands over to the ribbons. */
const TEXELS = 512, HALF = 600, FADE = [400, 550];
const painted = {
  uFloodMap: { value: new THREE.DataTexture(new Uint8Array(4), 1, 1) as THREE.Texture },
  /** Its middle, x and z, half its side, and 1 while there's a storm. */
  uFloodAt: { value: new THREE.Vector4(0, 0, HALF, 0) },
  uFloodTime: { value: 0 },
};
const SHARE = `
uniform vec4 uFloodAt;
/** How much of the water at a spot is the ground's to paint, rather than the ribbon's. */
float floodShare(vec2 at, float far) {
  vec2 e = abs(at - uFloodAt.xy) / uFloodAt.z;
  return uFloodAt.w * (1.0 - smoothstep(0.85, 0.98, max(e.x, e.y))) * (1.0 - smoothstep(${FADE[0].toFixed(1)}, ${FADE[1].toFixed(1)}, far));
}`;
/** How deep a creek is at a flow, from its depth at a twentieth of its full flow and at that; and how far from its middle it reaches. */
const DEEP = `
float deepOf(vec4 bed, float q) { return min(6.0, bed.x * pow(max(q, 0.0) / (bed.w / 20.0), log(bed.y / bed.x) / log(20.0))); }
float reachOf(vec4 bed, float deep) { return bed.z * min(1.5, pow(deep / bed.y, 0.7)); }`;

// ---------------------------------------------------------------- the map of the water's height
const LEVEL_VERTEX = `
attribute vec4 aEnds; // x and z of both ends
attribute vec2 aHigh; // height of the bed at both
attribute vec4 aBedA, aBedB, aFlow; // flow now and next at one end, then at the other
uniform float uMix;
uniform vec4 uFloodAt;
varying vec2 vSpot;
varying vec2 vLevel, vReach;
flat varying vec4 vEnds;
${DEEP}
void main() {
  float qa = mix(aFlow.x, aFlow.y, uMix), qb = mix(aFlow.z, aFlow.w, uMix), a = deepOf(aBedA, qa), b = deepOf(aBedB, qb);
  vLevel = aHigh + vec2(a, b);
  vReach = max(vec2(0.4), vec2(reachOf(aBedA, a), reachOf(aBedB, b)));
  vEnds = aEnds;
  float wide = 6.0 + 1.6 * max(vReach.x, vReach.y);
  vec2 run = normalize(aEnds.zw - aEnds.xy + vec2(1e-4, 0.0)), at = mix(aEnds.xy, aEnds.zw, position.x) + run * (position.x * 2.0 - 1.0) * wide + vec2(-run.y, run.x) * position.y * wide;
  vSpot = at;
  gl_Position = max(qa, qb) > 0.004 ? vec4((at - uFloodAt.xy) / uFloodAt.z, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
const LEVEL_FRAGMENT = `
varying vec2 vSpot;
varying vec2 vLevel, vReach;
flat varying vec4 vEnds;
void main() {
  vec2 run = vEnds.zw - vEnds.xy, off = vSpot - vEnds.xy;
  float t = clamp(dot(off, run) / max(1e-4, dot(run, run)), 0.0, 1.0), d = distance(off, run * t), level = mix(vLevel.x, vLevel.y, t);
  gl_FragDepth = min(1.0, d / 100.0); // the nearest creek wins
  gl_FragColor = vec4(floor(level), fract(level), d, mix(vReach.x, vReach.y, t)); // half floats are too coarse for the height in one
}`;

// ---------------------------------------------------------------- what the ground does with it
const GROUND_GLSL = `
uniform sampler2D uFloodMap;
uniform float uFloodTime;
${SHARE}
/** Blotches of silt, carried along by the water. */
float silt(vec2 at, vec2 run, float big) {
  float sum = 0.0;
  for (int k = 0; k < 2; k++) {
    float t = fract(uFloodTime * 0.2 + 0.5 * float(k)), on = 1.0 - abs(2.0 * t - 1.0);
    sum += on * noise((at - run * t * 5.0) * big + 17.0 * float(k));
  }
  return sum;
}
/** Height of the water some texels off, or the middle's where there's none. */
float levelBy(ivec2 at, float mid) {
  vec4 v = texelFetch(uFloodMap, at, 0);
  return v.w > 0.01 ? v.x + v.y : mid;
}
void flood(inout vec3 ground, inout vec3 up, inout float gloss, vec3 at, float far, vec3 toEye, float under) {
  float share = floodShare(at.xz, far);
  if (share <= 0.0) return;
  vec2 g = ((at.xz - uFloodAt.xy) / uFloodAt.z * 0.5 + 0.5) * ${TEXELS.toFixed(1)} - 0.5, f = fract(g);
  if (under < 0.05 && texelFetch(uFloodMap, ivec2(g + 0.5), 0).w < 0.01) return; // most of the ground
  ivec2 i = ivec2(floor(g));
  vec4 a = texelFetch(uFloodMap, i, 0), b = texelFetch(uFloodMap, i + ivec2(1, 0), 0), c = texelFetch(uFloodMap, i + ivec2(0, 1), 0), d = texelFetch(uFloodMap, i + ivec2(1, 1), 0);
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) * step(0.01, vec4(a.w, b.w, c.w, d.w));
  float sum = dot(w, vec4(1.0));
  bool creek = sum > 0.01;
  if (!creek && under < 0.05) return;
  w /= max(sum, 0.01);
  vec4 high = vec4(a.x + a.y, b.x + b.y, c.x + c.y, d.x + d.y);
  float away = creek ? dot(w, vec4(a.z, b.z, c.z, d.z)) : 100.0, reach = dot(w, vec4(a.w, b.w, c.w, d.w)), rag = noise(at.xz * 0.45) + 0.5 * noise(at.xz * 1.6) - 0.75;
  float level = creek ? dot(w, high) : at.y;
  // Water lies where the ground is lower than the creek, no further off than its banks let it. The bed itself, narrower than the
  // ground is drawn, is always under, and so is a road worked out to be.
  float deep = clamp(level - at.y, -0.5, 1.5);
  deep = mix(-0.5, deep, 1.0 - smoothstep(1.0 + 1.1 * reach, 4.0 + 1.5 * reach, away + 2.0 * rag));
  deep = max(deep, 0.3 * (1.0 - (away + 0.7 * rag) / (0.7 + 0.6 * reach)));
  deep = max(deep, 0.6 * (under - 0.14 + 0.1 * rag)) + 0.07 * rag;
  float damp = share * smoothstep(-0.13, 0.0, deep), water = share * smoothstep(0.0, 0.09, deep), thick = smoothstep(0.0, 0.35, deep);
  ground *= 1.0 - 0.3 * damp;
  if (water <= 0.0) return;
  float still = smoothstep(260.0, 60.0, far), blot, fine = 0.5;
  vec2 run = vec2(levelBy(i - ivec2(5, 0), level) - levelBy(i + ivec2(6, 0), level), levelBy(i - ivec2(0, 5), level) - levelBy(i + ivec2(0, 6), level));
  run /= max(0.05, length(run)); // downhill
  blot = silt(at.xz, run, 0.4);
  if (still > 0.0) fine = silt(at.xz + 70.0, run, 2.6);
  vec3 mud = mix(vec3(0.125, 0.092, 0.054), vec3(0.205, 0.156, 0.096), smoothstep(0.25, 0.75, blot + 0.25 * (fine - 0.5) * still));
  mud = mix(mud, vec3(0.36, 0.30, 0.21), 0.3 * still * smoothstep(0.62, 0.8, fine) * smoothstep(0.45, 0.65, blot)); // froth
  float low = pow(1.0 - clamp(toEye.y, 0.0, 1.0), 3.0); // the sky shows more the flatter it's looked across
  vec3 top = mix(mix(ground, mud, 0.55 + 0.43 * thick), vec3(0.27, 0.31, 0.34), 0.10 + 0.6 * low);
  ground = mix(ground, top, water);
  vec2 rip = still > 0.0 ? vec2(noise(at.xz * 1.9 - run * uFloodTime * 1.7) - 0.5, noise(at.zx * 1.9 - run.yx * uFloodTime * 1.7 + 9.0) - 0.5) * 0.07 * still : vec2(0.0);
  up = normalize(mix(up, vec3(rip.x, 1.0, rip.y), water));
  gloss = water;
}`;
const HOOKS = ["diffuseColor.rgb = ground;", "#include <roughnessmap_fragment>", "void main() {"];
function paint(s: THREE.WebGLProgramParametersWithUniforms) {
  if (HOOKS.some((h) => !s.fragmentShader.includes(h))) throw new Error("the ground's shader has changed: floodwater.ts needs another look");
  Object.assign(s.uniforms, painted);
  s.fragmentShader = s.fragmentShader
    .replace(HOOKS[2], `${GROUND_GLSL}\nvoid main() {`)
    .replace(HOOKS[0], `float gloss = 0.0;
if (uFloodAt.w > 0.0) flood(ground, up, gloss, vAt, far, normalize(cameraPosition - vAt), over.r * (1.0 - over.a));
diffuseColor.rgb = ground;`)
    .replace(HOOKS[1], `${HOOKS[1]}\nroughnessFactor = mix(roughnessFactor, 0.8, gloss);`);
}

// ---------------------------------------------------------------- the ribbons far away
const VERTEX = `
attribute vec2 aSide;
attribute vec4 aBed; // depth low and high, reach, full flow
attribute vec2 aFlow; // now and next
uniform float uMix, uPixel;
varying float vFlow;
varying vec2 vSpot;
${DEEP}`;
const PLACE = `
float q = mix(aFlow.x, aFlow.y, uMix), deep = deepOf(aBed, q), wide = 0.0;
vec3 transformed = position;
if (q > 0.004) {
  // From afar a creek is thinner than a pixel and the ground is drawn coarser: keep it in sight, more so the more it carries.
  float away = distance(cameraPosition, (modelMatrix * vec4(position, 1.0)).xyz);
  wide = max(min(0.8 + reachOf(aBed, deep), 5.0), away * uPixel * clamp(0.5 + 0.3 * log2(1.0 + 4.0 * q), 0.0, 2.0) * smoothstep(0.02, 0.15, q));
  transformed.y += deep + max(0.0, away - 250.0) * 0.0016;
}
transformed.xz += aSide * wide;
vFlow = q;
vSpot = transformed.xz;`;
const FAR = `
float seen = length(vViewPosition), mine = 1.0 - floodShare(vSpot, seen);
if (mine < 0.01) discard;
// From afar it shows the sky more than its silt, which also tells it from a dirt road.
vec3 mud = mix(vec3(0.06, 0.13, 0.17), vec3(0.15, 0.11, 0.07), mix(0.12, 1.0, 1.0 - smoothstep(350.0, 1500.0, seen)));
diffuseColor = vec4(mud, smoothstep(0.004, 0.03, vFlow) * 0.96 * mine);`;

/** The lines eased, so creeks bend instead of stepping from cell to cell. */
function eased(l: Lines): Pick<Lines, "x" | "y" | "z" | "low" | "high" | "reach"> {
  const n = l.x.length, above = new Int32Array(n).fill(-1);
  for (let k = 0; k < n; k++) {
    const to = l.next[k];
    if (to >= 0 && (above[to] < 0 || l.full[k] > l.full[above[to]])) above[to] = k; // the bigger creek is the one that carries on
  }
  const ease = (v: Float32Array, times: number) => {
    let now = v;
    for (let j = 0; j < times; j++) now = now.map((p, k) => (l.next[k] < 0 || above[k] < 0 ? p : 0.5 * p + 0.25 * (now[l.next[k]] + now[above[k]])));
    return now;
  };
  return { x: ease(l.x, 4), y: ease(l.y, 4), z: ease(l.z, 2), low: ease(l.low, 4), high: ease(l.high, 4), reach: ease(l.reach, 4) };
}

export class FloodWater {
  readonly mesh: THREE.Mesh;
  private readonly flow: THREE.BufferAttribute;
  private readonly uniforms = { uMix: { value: 0 }, uPixel: { value: 0.001 } };
  /** Pieces of creek, from each point to the next, and how they're drawn on the map. */
  private readonly from: number[] = [];
  private readonly to: number[] = [];
  private readonly ends: THREE.InstancedBufferAttribute;
  private readonly level: THREE.Mesh;
  private readonly plan = new THREE.Scene();
  private readonly eye = new THREE.Camera();
  private readonly map = new THREE.WebGLRenderTarget(TEXELS, TEXELS, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, generateMipmaps: false });
  /** Where and when the map was last drawn. */
  private drawn = "";

  /** Lines are in the map's metres, and `half` turns them into the scene's. */
  constructor(l: Lines, half: number, terrain: Terrain, private readonly time: { value: number }) {
    const { zero } = terrain, e = eased(l), n = l.x.length, pos = new Float32Array(n * 6), side = new Float32Array(n * 4), bed = new Float32Array(n * 8), index: number[] = [];
    const bedOf = (k: number) => [e.low[k], Math.max(e.high[k], e.low[k] + 0.02), e.reach[k], Math.max(0.01, l.full[k])];
    // Which way each creek runs at a point, from both sides of it.
    const dx = new Float32Array(n), dy = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const to = l.next[k];
      if (to < 0) continue;
      const x = e.x[to] - e.x[k], y = e.y[to] - e.y[k], len = Math.hypot(x, y) || 1, w = l.full[k];
      for (const p of [k, to]) {
        dx[p] += (x / len) * w;
        dy[p] += (y / len) * w;
      }
      index.push(2 * k, 2 * k + 1, 2 * to, 2 * k + 1, 2 * to + 1, 2 * to);
      this.from.push(k);
      this.to.push(to);
    }
    for (let k = 0; k < n; k++) {
      const len = Math.hypot(dx[k], dy[k]) || 1;
      for (const s of [0, 1]) {
        const v = 2 * k + s, way = s ? 1 : -1;
        pos.set([e.x[k] - half, e.z[k] - zero, half - e.y[k]], 3 * v);
        side.set([(way * dy[k]) / len, (way * dx[k]) / len], 2 * v);
        bed.set(bedOf(k), 4 * v);
      }
    }
    const geo = new THREE.BufferGeometry(), up = new Float32Array(n * 6);
    for (let v = 1; v < up.length; v += 3) up[v] = 1;
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(up, 3));
    geo.setAttribute("aSide", new THREE.BufferAttribute(side, 2));
    geo.setAttribute("aBed", new THREE.BufferAttribute(bed, 4));
    this.flow = new THREE.BufferAttribute(new Float32Array(n * 4), 2).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("aFlow", this.flow);
    geo.setIndex(index);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.3, metalness: 0, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    mat.customProgramCacheKey = () => "floodwater";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, { uFloodAt: painted.uFloodAt });
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>${VERTEX}`).replace("#include <begin_vertex>", PLACE);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying float vFlow;\nvarying vec2 vSpot;${SHARE}`).replace("#include <map_fragment>", FAR);
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;

    const { from, to } = this, m = from.length, each = (size: number, f: (a: number, b: number) => number[]) => {
      const out = new Float32Array(m * size);
      for (let k = 0; k < m; k++) out.set(f(from[k], to[k]), k * size);
      return new THREE.InstancedBufferAttribute(out, size);
    };
    const quads = new THREE.InstancedBufferGeometry();
    quads.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 0, 1, 0, 1, 1, 0]), 3));
    quads.setIndex([0, 1, 2, 1, 3, 2]);
    quads.setAttribute("aEnds", each(4, (a, b) => [e.x[a] - half, half - e.y[a], e.x[b] - half, half - e.y[b]]));
    quads.setAttribute("aHigh", each(2, (a, b) => [e.z[a] - zero, e.z[b] - zero]));
    quads.setAttribute("aBedA", each(4, bedOf));
    quads.setAttribute("aBedB", each(4, (_, b) => bedOf(b)));
    this.ends = each(4, () => [0, 0, 0, 0]).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    quads.setAttribute("aFlow", this.ends);
    quads.instanceCount = m;
    this.level = new THREE.Mesh(quads, new THREE.ShaderMaterial({ uniforms: { uMix: this.uniforms.uMix, uFloodAt: painted.uFloodAt }, vertexShader: LEVEL_VERTEX, fragmentShader: LEVEL_FRAGMENT, side: THREE.DoubleSide, blending: THREE.NoBlending }));
    this.level.frustumCulled = false;
    this.plan.add(this.level);
    if (!terrain.has("flood")) terrain.detail(paint, "flood");
  }
  /** Show the creeks part way between two pictures of their flow. */
  show(now: Float32Array, next: Float32Array) {
    const a = this.flow.array, b = this.ends.array, { from, to } = this;
    for (let k = 0; k < now.length; k++) {
      a[4 * k] = a[4 * k + 2] = now[k];
      a[4 * k + 1] = a[4 * k + 3] = next[k];
    }
    for (let k = 0; k < from.length; k++) {
      b[4 * k] = now[from[k]];
      b[4 * k + 1] = next[from[k]];
      b[4 * k + 2] = now[to[k]];
      b[4 * k + 3] = next[to[k]];
    }
    this.flow.needsUpdate = this.ends.needsUpdate = true;
    this.drawn = "";
  }
  /** How far between the two, 0 to 1. */
  move(part: number, renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
    const { value: at } = painted.uFloodAt, { uMix, uPixel } = this.uniforms;
    this.mesh.visible = true;
    painted.uFloodTime.value = this.time.value;
    uPixel.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / renderer.domElement.clientHeight;
    uMix.value = part;
    // The map lies mostly ahead of the camera, moves in steps, and is drawn again only when that or the water changed.
    const e = camera.matrixWorld.elements, flat = Math.hypot(e[8], e[10]) || 1, step = (v: number) => Math.round(v / 50) * 50;
    const x = step(e[12] - (e[8] / flat) * HALF * 0.55), z = step(e[14] - (e[10] / flat) * HALF * 0.55), key = `${x}|${z}|${Math.round(part * 30)}`;
    if (key === this.drawn) return;
    this.drawn = key;
    at.set(x, z, HALF, 1);
    const was = renderer.getRenderTarget(), auto = renderer.autoClear, colour = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.map);
    renderer.autoClear = true;
    renderer.setClearColor(0, 0);
    renderer.render(this.plan, this.eye);
    renderer.setRenderTarget(was);
    renderer.autoClear = auto;
    renderer.setClearColor(colour, alpha);
    painted.uFloodMap.value = this.map.texture;
  }
  hide() {
    this.mesh.visible = false;
    painted.uFloodAt.value.w = 0;
    this.drawn = "";
  }
  dispose() {
    this.hide();
    painted.uFloodMap.value = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    this.map.dispose();
    for (const m of [this.mesh, this.level]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
