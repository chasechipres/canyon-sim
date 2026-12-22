// The canyon surface: a mesh from the lidar elevation, draped with the aerial photo and lit from the full-resolution
// slopes, with fire, burn scars, snow, plans and the fuel map drawn on it. Starts coarse and sharpens as detail loads.
import * as THREE from "three";
import type { Ground } from "../map/load.worker.ts";
import { FIRE_GLSL, NOISE_GLSL, SEASON_GLSL, type FireMap } from "./fireGlsl.ts";

export class Terrain {
  readonly mesh: THREE.Mesh;
  readonly size: number;
  private ground: Ground;
  private readonly segments: number;
  private readonly sides: THREE.Mesh;
  readonly group = new THREE.Group();
  readonly overlay: THREE.DataTexture;
  readonly uniforms: {
    uPhoto: { value: THREE.Texture };
    uSlope: { value: THREE.Texture };
    uOverlay: { value: THREE.Texture };
    uSnow: { value: number };
    uSummer: { value: number };
    uWet: { value: number };
    uBrush: { value: THREE.Vector4 };
    uBrushColor: { value: THREE.Color };
  };

  constructor(ground: Ground, photo: ImageBitmap, size: number, segments: number, fire: FireMap) {
    this.size = size;
    this.ground = ground;
    this.segments = segments;
    const g = fire.n;
    this.overlay = new THREE.DataTexture(new Uint8Array(4 * g * g), g, g, THREE.RGBAFormat);
    this.overlay.magFilter = THREE.LinearFilter;
    this.overlay.minFilter = THREE.LinearFilter;
    this.overlay.needsUpdate = true;
    this.overlay.onUpdate = () => (this.overlay.userData.sent = true);
    this.uniforms = {
      uPhoto: { value: photoTexture(photo) }, uSlope: { value: slopeTexture(ground) }, uOverlay: { value: this.overlay },
      uSnow: { value: 0 }, uSummer: { value: 1 }, uWet: { value: 0 }, uBrush: { value: new THREE.Vector4() }, uBrushColor: { value: new THREE.Color(1, 1, 1) },
    };

    const m = segments + 1, pos = new Float32Array(3 * m * m), uv = new Float32Array(2 * m * m), nrm = new Int8Array(3 * m * m);
    for (let j = 0, k = 0; j < m; j++) {
      for (let i = 0; i < m; i++, k++) {
        pos[3 * k] = (i / segments - 0.5) * size;
        pos[3 * k + 2] = (j / segments - 0.5) * size;
        uv[2 * k] = i / segments;
        uv[2 * k + 1] = j / segments;
        nrm[3 * k + 1] = 127; // the real slope comes from the texture
      }
    }
    const index = new Uint32Array(6 * segments * segments);
    for (let j = 0, o = 0; j < segments; j++) {
      for (let i = 0; i < segments; i++) {
        const a = j * m + i, b = a + 1, c = a + m, d = c + 1;
        index[o++] = a; index[o++] = c; index[o++] = b; index[o++] = b; index[o++] = c; index[o++] = d;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3, true));
    geo.setIndex(new THREE.BufferAttribute(index, 1));

    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, fire.uniforms);
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vAt;\nvarying vec2 vMapAt;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;\nvMapAt = uv;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
varying vec3 vAt;
varying vec2 vMapAt;
uniform sampler2D uPhoto, uSlope, uOverlay;
uniform float uSnow, uWet;
uniform vec4 uBrush;
uniform vec3 uBrushColor;
${NOISE_GLSL}${FIRE_GLSL}${SEASON_GLSL}
vec3 slopeAt(vec2 uv) {
  vec2 s = texture2D(uSlope, uv).xy * 2.0 - 1.0;
  return vec3(s.x, sqrt(max(0.05, 1.0 - dot(s, s))), s.y);
}`)
        .replace("#include <map_fragment>", `
vec3 up = slopeAt(vMapAt);
vec3 ground = season(texture2D(uPhoto, vMapAt).rgb);
// The photo is a little flat; lift it, and add grain close up where it runs out of detail.
float grey = dot(ground, vec3(0.299, 0.587, 0.114));
ground = clamp(mix(vec3(grey), ground, 1.35), 0.0, 1.0);
float near = 1.0 - smoothstep(150.0, 900.0, length(vViewPosition));
if (near > 0.0) ground *= 1.0 + near * (fbm(vAt.xz * 1.3) - 0.47) * 0.7;
ground *= 1.0 - 0.3 * uWet;
float ragged = fbm(vAt.xz * 0.06);
ground = mix(ground, vec3(0.90, 0.93, 0.98), uSnow * smoothstep(0.5, 0.85, up.y + 0.3 * (ragged - 0.5)));
// Ragged edges: look the fire up a few metres off, differently from place to place.
vec2 wobble = (vec2(noise(vAt.xz * 0.11), noise(vAt.zx * 0.11 + 40.0)) - 0.5) * 14.0 / uSize;
vec4 fire = fireAt(vMapAt + wobble);
vec3 ash = mix(vec3(0.02, 0.018, 0.016), vec3(0.17, 0.16, 0.15), smoothstep(0.5, 0.8, fbm(vAt.xz * 0.14)));
ground = mix(ground, ash, fire.z * 0.93);
vec4 over = texture2D(uOverlay, vMapAt);
ground = mix(ground, over.rgb, over.a);
if (uBrush.w > 0.0) {
  float d = distance(vAt.xz, uBrush.xy), line = max(1.2, fwidth(d) * 1.5);
  ground = mix(ground, uBrushColor, max(1.0 - smoothstep(0.0, line, abs(d - uBrush.w)), step(d, uBrush.w) * 0.2));
}
diffuseColor.rgb = ground;`)
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(up, 0.0)).xyz);")
        .replace("#include <emissivemap_fragment>", `
float flick = fbm(vAt.xz * 0.09 + vec2(uTime * 1.6, -uTime * 1.2));
totalEmissiveRadiance += mix(vec3(1.0, 0.2, 0.02), vec3(1.0, 0.62, 0.2), fire.y) * fire.x * (0.5 + 5.0 * fire.y) * (0.35 + 1.2 * flick);
float seam = smoothstep(0.52, 0.72, fbm(vAt.xz * 0.35 + uTime * 0.03));
totalEmissiveRadiance += vec3(1.0, 0.16, 0.02) * fire.w * seam * 0.9;`);
    };
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.receiveShadow = this.mesh.castShadow = true;

    // A short curtain down the edges hides the seam with the coarser hills around.
    const edge = new THREE.BufferGeometry();
    edge.setAttribute("position", new THREE.BufferAttribute(new Float32Array(4 * m * 2 * 3), 3));
    edge.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(4 * m * 2 * 2), 2));
    const n = new Int8Array(4 * m * 2 * 3);
    for (let k = 1; k < n.length; k += 3) n[k] = 127;
    edge.setAttribute("normal", new THREE.BufferAttribute(n, 3, true));
    const tri: number[] = [];
    for (let s = 0; s < 4; s++) for (let i = 0; i < segments; i++) {
      const a = 2 * (s * m + i);
      tri.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
    edge.setIndex(tri);
    const sideMat = mat.clone();
    sideMat.onBeforeCompile = mat.onBeforeCompile;
    sideMat.side = THREE.DoubleSide;
    this.sides = new THREE.Mesh(edge, sideMat);
    this.group.add(this.mesh, this.sides);
    this.raise();
  }

  /** Swap in better ground. */
  setGround(g: Ground) {
    this.ground = g;
    this.uniforms.uSlope.value.dispose();
    this.uniforms.uSlope.value = slopeTexture(g);
    this.raise();
  }

  setPhoto(p: ImageBitmap) {
    this.uniforms.uPhoto.value.dispose();
    this.uniforms.uPhoto.value = photoTexture(p);
  }

  private raise() {
    const m = this.segments + 1, S = this.size;
    const pos = this.mesh.geometry.getAttribute("position") as THREE.BufferAttribute, p = pos.array as Float32Array;
    for (let k = 0; k < p.length; k += 3) p[k + 1] = this.heightAt(p[k], p[k + 2]);
    pos.needsUpdate = true;
    this.mesh.geometry.computeBoundingSphere();
    const ep = this.sides.geometry.getAttribute("position") as THREE.BufferAttribute, eu = this.sides.geometry.getAttribute("uv") as THREE.BufferAttribute;
    for (let s = 0; s < 4; s++) for (let i = 0; i < m; i++) {
      const t = i / this.segments, u = s === 0 ? t : s === 1 ? 1 : s === 2 ? 1 - t : 0, v = s === 0 ? 0 : s === 1 ? t : s === 2 ? 1 : 1 - t;
      const x = (u - 0.5) * S, z = (v - 0.5) * S, y = this.heightAt(x, z), k = 2 * (s * m + i);
      ep.setXYZ(k, x, y, z);
      ep.setXYZ(k + 1, x, y - 60, z);
      eu.setXY(k, u, v);
      eu.setXY(k + 1, u, v);
    }
    ep.needsUpdate = eu.needsUpdate = true;
    this.sides.geometry.computeBoundingSphere();
  }

  /** Height of the ground at world x, z. */
  heightAt(x: number, z: number): number {
    const { px, height } = this.ground;
    const fx = Math.min(px - 1.001, Math.max(0, (x / this.size + 0.5) * px - 0.5)), fy = Math.min(px - 1.001, Math.max(0, (z / this.size + 0.5) * px - 0.5));
    const c = fx | 0, r = fy | 0, tx = fx - c, ty = fy - r, k = r * px + c;
    return (height[k] * (1 - tx) + height[k + 1] * tx) * (1 - ty) + (height[k + px] * (1 - tx) + height[k + px + 1] * tx) * ty;
  }

  /** Where a line of sight meets the ground, or null. */
  hit(ray: THREE.Ray): THREE.Vector3 | null {
    const half = this.size / 2, p = new THREE.Vector3();
    let last = 0, step = 20;
    for (let t = 0; t < 30000; t += step) {
      ray.at(t, p);
      const over = Math.abs(p.x) > half || Math.abs(p.z) > half;
      const above = over ? 100 : p.y - this.heightAt(p.x, p.z);
      if (above < 0) {
        let a = last, b = t;
        for (let k = 0; k < 20; k++) {
          const mid = (a + b) / 2;
          ray.at(mid, p);
          if (p.y < this.heightAt(p.x, p.z)) b = mid;
          else a = mid;
        }
        return ray.at(b, p);
      }
      last = t;
      step = Math.max(3, Math.min(60, above * 0.4));
    }
    return null;
  }
}

export function photoTexture(p: ImageBitmap): THREE.Texture {
  const t = new THREE.Texture(p);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export function slopeTexture(g: Ground): THREE.DataTexture {
  const t = new THREE.DataTexture(g.normals as Uint8Array<ArrayBuffer>, g.px, g.px, THREE.RGFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
