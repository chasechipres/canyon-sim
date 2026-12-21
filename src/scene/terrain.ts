// The canyon surface: a height-mapped grid from the lidar elevation, draped with the aerial photo, lit with a
// per-pixel normal map baked from the full 2.4 m elevation, with the fire, burn scars, snow and map overlays
// drawn on top in the shader.
import * as THREE from "three";
import type { MapData } from "../map/data.ts";

export interface Terrain {
  mesh: THREE.Mesh;
  fireTex: THREE.DataTexture;
  overlayTex: THREE.DataTexture;
  uniforms: {
    uTime: { value: number };
    uSnow: { value: number };
    uOverlay: { value: number };
    uBrush: { value: THREE.Vector4 };
    uBrushColor: { value: THREE.Color };
  };
  /** World height (y) at world x, z. */
  heightAt(x: number, z: number): number;
  base: number;
}

export function createTerrain(data: MapData, segments: number): Terrain {
  const S = data.meta.size_m;
  const px = data.meta.dem.px;
  const base = data.meta.dem.min_m;
  const dem = data.dem;

  const sample = (u: number, v: number) => {
    const fx = Math.min(px - 1.001, Math.max(0, u * px - 0.5));
    const fy = Math.min(px - 1.001, Math.max(0, v * px - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const a = dem[y0 * px + x0], b = dem[y0 * px + x0 + 1], c = dem[(y0 + 1) * px + x0], d = dem[(y0 + 1) * px + x0 + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty - base;
  };

  // Grid: x east, z south (row 0 of every image is the north edge), y up. uv = (east, south) fractions.
  const m = segments + 1;
  const pos = new Float32Array(m * m * 3);
  const uv = new Float32Array(m * m * 2);
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) {
      const u = i / segments, v = j / segments;
      const k = j * m + i;
      pos[3 * k] = u * S - S / 2;
      pos[3 * k + 1] = sample(u, v);
      pos[3 * k + 2] = v * S - S / 2;
      uv[2 * k] = u;
      uv[2 * k + 1] = v;
    }
  }
  const index = new Uint32Array(segments * segments * 6);
  let o = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * m + i, b = a + 1, c = a + m, d = c + 1;
      index.set([a, c, b, b, c, d], o);
      o += 6;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  // Normal map from the full-resolution elevation (world space, packed 0..1).
  const cellM = S / px;
  const nrm = new Uint8Array(px * px * 4);
  for (let r = 0; r < px; r++) {
    for (let c = 0; c < px; c++) {
      const l = dem[r * px + Math.max(0, c - 1)], rr = dem[r * px + Math.min(px - 1, c + 1)];
      const up = dem[Math.max(0, r - 1) * px + c], dn = dem[Math.min(px - 1, r + 1) * px + c];
      const gx = (rr - l) / (2 * cellM); // rise per metre east
      const gz = (dn - up) / (2 * cellM); // rise per metre south
      const len = Math.hypot(gx, 1, gz);
      const k = 4 * (r * px + c);
      nrm[k] = Math.round(((-gx / len) * 0.5 + 0.5) * 255);
      nrm[k + 1] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nrm[k + 2] = Math.round(((-gz / len) * 0.5 + 0.5) * 255);
      nrm[k + 3] = 255;
    }
  }
  const nrmTex = new THREE.DataTexture(nrm, px, px, THREE.RGBAFormat);
  nrmTex.magFilter = THREE.LinearFilter;
  nrmTex.minFilter = THREE.LinearMipmapLinearFilter;
  nrmTex.generateMipmaps = true;
  nrmTex.needsUpdate = true;

  const photo = new THREE.Texture(data.photo);
  photo.colorSpace = THREE.SRGBColorSpace;
  photo.flipY = false;
  photo.anisotropy = 8;
  photo.needsUpdate = true;

  const g = data.meta.grid.px;
  const fireTex = new THREE.DataTexture(new Uint8Array(g * g * 4), g, g, THREE.RGBAFormat);
  fireTex.magFilter = THREE.LinearFilter;
  fireTex.minFilter = THREE.LinearFilter;
  fireTex.needsUpdate = true;
  const overlayTex = new THREE.DataTexture(new Uint8Array(g * g * 4), g, g, THREE.RGBAFormat);
  overlayTex.magFilter = THREE.NearestFilter;
  overlayTex.minFilter = THREE.LinearFilter;
  overlayTex.needsUpdate = true;

  const uniforms = {
    uTime: { value: 0 },
    uSnow: { value: 0 },
    uOverlay: { value: 0 },
    uBrush: { value: new THREE.Vector4(0, 0, 0, 0) },
    uBrushColor: { value: new THREE.Color(1, 1, 1) },
  };

  const mat = new THREE.MeshStandardMaterial({ map: photo, roughness: 0.93, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, {
      nrmTex: { value: nrmTex },
      fireTex: { value: fireTex },
      overlayTex: { value: overlayTex },
    });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWorld;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vWorld;
uniform sampler2D nrmTex, fireTex, overlayTex;
uniform float uTime, uSnow, uOverlay;
uniform vec4 uBrush;
uniform vec3 uBrushColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
// NAIP is a little flat; lift saturation and contrast a touch.
float luma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
diffuseColor.rgb = clamp(mix(vec3(luma), diffuseColor.rgb, 1.25) * 1.05, 0.0, 1.0);
vec3 wn = texture2D(nrmTex, vMapUv).xyz * 2.0 - 1.0;
vec4 fire = texture2D(fireTex, vMapUv);
// Snow settles on gentle slopes first.
float snow = uSnow * smoothstep(0.55, 0.85, wn.y + 0.15 * (fbm(vWorld.xz * 0.05) - 0.5));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.94, 0.98), snow);
// Scorched ground: black ash with a little grey where fine fuel burned clean.
float ash = fbm(vWorld.xz * 0.15);
vec3 charred = mix(vec3(0.025, 0.022, 0.02), vec3(0.16, 0.15, 0.14), smoothstep(0.55, 0.8, ash));
diffuseColor.rgb = mix(diffuseColor.rgb, charred, fire.b * 0.92);
vec4 ov = texture2D(overlayTex, vMapUv);
diffuseColor.rgb = mix(diffuseColor.rgb, ov.rgb, ov.a * uOverlay);
if (uBrush.w > 0.0) {
  float d = length(vWorld.xz - uBrush.xy);
  float ring = smoothstep(uBrush.w * 0.06 + 1.5, 0.0, abs(d - uBrush.w));
  diffuseColor.rgb = mix(diffuseColor.rgb, uBrushColor, max(ring, step(d, uBrush.w) * 0.18));
}
`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        "normal = normalize((viewMatrix * vec4(normalize(wn), 0.0)).xyz);",
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
float flick = fbm(vWorld.xz * 0.08 + vec2(uTime * 1.7, -uTime * 1.3));
float hot = clamp((fire.g - 0.35) / 0.55, 0.0, 1.0);
vec3 flameCol = mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.72, 0.28), hot);
totalEmissiveRadiance += flameCol * fire.r * (2.2 + 5.0 * hot) * (0.55 + 0.9 * flick);
float coals = fire.a * smoothstep(0.45, 0.75, fbm(vWorld.xz * 0.3 + uTime * 0.05));
totalEmissiveRadiance += vec3(1.0, 0.18, 0.02) * coals * 1.4;
`,
      );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;

  return {
    mesh,
    fireTex,
    overlayTex,
    uniforms,
    base,
    heightAt(x: number, z: number) {
      return sample((x + S / 2) / S, (z + S / 2) / S);
    },
  };
}
