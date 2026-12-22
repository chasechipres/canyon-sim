// Buildings from their mapped outlines, with walls and roof ridges at the heights the lidar measured. The graphics
// card gets when each one caught, so they burn and collapse in step with the moment being shown.
import * as THREE from "three";
import type { Building } from "../map/decode.ts";
import { NEVER } from "../sim/messages.ts";
import type { Terrain } from "./terrain.ts";

type P = [number, number];

/** The long axis of an outline: centre, unit direction, half length and half width of its tightest box. */
export function longAxis(ring: P[]): { cx: number; cy: number; ux: number; uy: number; half: number; wide: number } {
  let best = { cx: 0, cy: 0, ux: 1, uy: 0, half: 0, wide: 0 }, least = Infinity;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) continue;
    let ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of ring) {
      const u = x * ux + y * uy, v = -x * uy + y * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area >= least) continue;
    least = area;
    const um = (u0 + u1) / 2, vm = (v0 + v1) / 2, cx = um * ux - vm * uy, cy = um * uy + vm * ux;
    let half = (u1 - u0) / 2, wide = (v1 - v0) / 2;
    if (wide > half) {
      [half, wide] = [wide, half];
      [ux, uy] = [-uy, ux];
    }
    best = { cx, cy, ux, uy, half, wide };
  }
  return best;
}

/** The part of a polygon on one side of the axis. */
function cut(ring: P[], d: (p: P) => number, sign: number): P[] {
  const out: P[] = [];
  ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length], da = sign * d(a), db = sign * d(b);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  });
  return out;
}

export class Buildings {
  readonly mesh: THREE.Mesh;
  private readonly when: THREE.DataTexture;
  private readonly marks: THREE.DataTexture;
  private readonly centers: [number, number, number][];

  constructor(list: Building[], terrain: Terrain, clock: { uNow: { value: number }; uTime: { value: number } }) {
    const S = terrain.size, pos: number[] = [], id: number[] = [], roof: number[] = [], mid: number[] = [];
    this.centers = [];
    list.forEach((b, k) => {
      const ring = b.ring.map(([x, y]): P => [x - S / 2, y - S / 2]);
      if (THREE.ShapeUtils.isClockWise(ring.map((p) => new THREE.Vector2(...p)))) ring.reverse();
      const ax = longAxis(ring);
      const side = (p: P) => -(p[0] - ax.cx) * ax.uy + (p[1] - ax.cy) * ax.ux;
      let floor = Infinity;
      for (const [x, y] of ring) floor = Math.min(floor, terrain.heightAt(x, -y));
      const eave = floor + (b.eave ?? Math.max(2.4, b.height * 0.75)), ridge = floor + Math.max(b.ridge ?? b.height + 1, (b.eave ?? 0) + 0.3);
      const top = (p: P) => ridge - (ridge - eave) * Math.min(1, Math.abs(side(p)) / Math.max(1, ax.wide));
      const v = (p: P, y: number, r: number) => {
        pos.push(p[0], y, -p[1]);
        id.push(k);
        roof.push(r);
        mid.push(ax.cx / S + 0.5, -ax.cy / S + 0.5);
      };
      for (const sign of [1, -1]) {
        const half = cut(ring, side, sign);
        if (half.length < 3) continue;
        for (const t of THREE.ShapeUtils.triangulateShape(half.map((p) => new THREE.Vector2(...p)), [])) {
          const [a, c, d] = t.map((q) => half[q]);
          const flip = (c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0]) < 0;
          for (const p of flip ? [a, d, c] : [a, c, d]) v(p, top(p), 1);
        }
        half.forEach((a, q) => {
          const c = half[(q + 1) % half.length];
          if (Math.abs(side(a)) < 0.01 && Math.abs(side(c)) < 0.01) return; // the cut itself isn't a wall
          for (const [p, y] of [[a, floor - 3], [c, floor - 3], [c, top(c)], [a, floor - 3], [c, top(c)], [a, top(a)]] as [P, number][]) v(p, y, 0);
        });
      }
      this.centers.push([ax.cx, -ax.cy, Math.hypot(ax.half, ax.wide) + 4]);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aId", new THREE.Float32BufferAttribute(id, 1));
    geo.setAttribute("aRoof", new THREE.Float32BufferAttribute(roof, 1));
    geo.setAttribute("aMid", new THREE.Float32BufferAttribute(mid, 2));
    geo.computeVertexNormals();

    const n = Math.max(1, list.length);
    this.when = new THREE.DataTexture(new Float32Array(n).fill(NEVER), n, 1, THREE.RedFormat, THREE.FloatType);
    this.marks = new THREE.DataTexture(new Uint8Array(4 * n), n, 1, THREE.RGBAFormat);
    this.when.needsUpdate = this.marks.needsUpdate = true;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uWhen: { value: this.when }, uMarks: { value: this.marks }, uNow: clock.uNow, uTime: clock.uTime, uPhoto: terrain.uniforms.uPhoto, uSnow: terrain.uniforms.uSnow });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>
attribute float aId, aRoof;
attribute vec2 aMid;
uniform highp sampler2D uWhen;
uniform sampler2D uMarks, uPhoto;
uniform float uNow;
varying float vAge, vRoof, vId;
varying vec4 vMark;
varying vec3 vRoofColor, vPos;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vAge = uNow - texelFetch(uWhen, ivec2(int(aId + 0.5), 0), 0).r;
vMark = texelFetch(uMarks, ivec2(int(aId + 0.5), 0), 0);
vRoof = aRoof;
vId = aId;
vPos = position;
vRoofColor = textureLod(uPhoto, aMid, 1.0).rgb;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
varying float vAge, vRoof, vId;
varying vec4 vMark;
varying vec3 vRoofColor, vPos;
uniform float uTime, uSnow;`)
        .replace("#include <map_fragment>", `
float tone = fract(vId * 0.6180339);
vec3 wall = mix(vec3(0.42, 0.31, 0.22), vec3(0.62, 0.57, 0.5), tone); // logs, stain and stucco
vec3 top = mix(vRoofColor, vec3(0.32, 0.3, 0.29), 0.35);
diffuseColor.rgb = mix(wall, mix(top, vec3(0.92, 0.94, 0.98), uSnow), vRoof);
diffuseColor.rgb = mix(diffuseColor.rgb, vMark.rgb, vMark.a);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.028), smoothstep(300.0, 2400.0, vAge));
// The roof falls in over the hour or so a house burns.
if (vRoof > 0.5 && vAge > 2700.0 && fract(sin(dot(floor(vPos.xz * 0.9), vec2(12.99, 78.23))) * 43758.5) < smoothstep(2700.0, 4500.0, vAge)) discard;`)
        .replace("#include <emissivemap_fragment>", `
if (vAge > 0.0) {
  float burn = smoothstep(0.0, 400.0, vAge) * (1.0 - smoothstep(3600.0, 5400.0, vAge));
  float flick = 0.7 + 0.3 * sin(uTime * 9.0 + vId * 7.0 + vPos.x + vPos.y * 2.0);
  totalEmissiveRadiance += vec3(1.0, 0.34, 0.06) * burn * flick * mix(1.3, 2.6, vRoof);
}`);
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  /** When each building caught fire. Extra values for tagged sheds and vehicles are ignored. */
  setBurning(at: Float32Array) {
    const d = this.when.image.data as Float32Array;
    d.set(at.subarray(0, d.length));
    this.when.needsUpdate = true;
  }

  /** Tint buildings: [r, g, b, strength] per building, 0..255. */
  setMarks(rgba: Uint8Array) {
    (this.marks.image.data as Uint8Array).set(rgba);
    this.marks.needsUpdate = true;
  }

  /** The building at world x, z, or -1. */
  pick(x: number, z: number): number {
    let best = -1, bd = Infinity;
    this.centers.forEach(([cx, cz, r], k) => {
      const d = Math.hypot(cx - x, cz - z);
      if (d < r && d < bd) {
        bd = d;
        best = k;
      }
    });
    return best;
  }
  get count(): number {
    return this.centers.length;
  }
  center(k: number): [number, number] {
    return [this.centers[k][0], this.centers[k][1]];
  }
}
