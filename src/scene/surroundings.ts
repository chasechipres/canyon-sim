// The hills around the map, coarse and for the view only. Nothing out here burns.
import * as THREE from "three";
import type { Ground } from "../map/load.worker.ts";
import { SEASON_GLSL } from "./fireGlsl.ts";
import { photoTexture, slopeTexture } from "./terrain.ts";

export function createSurroundings(g: Ground, photo: ImageBitmap, size: number, inner: number, season: { uSummer: { value: number }; uSnow: { value: number } }, segments = 383): THREE.Mesh {
  const m = segments + 1, geo = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2);
  const p = geo.getAttribute("position").array as Float32Array;
  for (let j = 0, k = 1; j < m; j++) for (let i = 0; i < m; i++, k += 3) {
    const fx = Math.min(g.px - 1.001, Math.max(0, (i / segments) * g.px - 0.5)), fy = Math.min(g.px - 1.001, Math.max(0, (j / segments) * g.px - 0.5));
    const c = fx | 0, r = fy | 0, tx = fx - c, ty = fy - r, a = r * g.px + c, h = g.height;
    p[k] = (h[a] * (1 - tx) + h[a + 1] * tx) * (1 - ty) + (h[a + g.px] * (1 - tx) + h[a + g.px + 1] * tx) * ty;
  }
  geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ roughness: 1 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uPhoto: { value: photoTexture(photo) }, uSlope: { value: slopeTexture(g) }, uSize: { value: size }, uInner: { value: inner / 2 }, uSummer: season.uSummer, uSnow: season.uSnow });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vAt;\nuniform sampler2D uPhoto, uSlope;\nuniform float uSize, uInner, uSnow;${SEASON_GLSL}`)
      .replace("#include <map_fragment>", `
if (max(abs(vAt.x), abs(vAt.z)) < uInner) discard;
vec2 at = vAt.xz / uSize + 0.5;
diffuseColor.rgb = season(texture2D(uPhoto, at).rgb);
float grey = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
diffuseColor.rgb = clamp(mix(vec3(grey), diffuseColor.rgb, 1.35), 0.0, 1.0);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.93, 0.98), uSnow * 0.85);`)
      .replace("#include <normal_fragment_maps>", `
vec2 sl = texture2D(uSlope, at).xy * 2.0 - 1.0;
normal = normalize((viewMatrix * vec4(sl.x, sqrt(max(0.05, 1.0 - dot(sl, sl))), sl.y, 0.0)).xyz);`);
  };
  return new THREE.Mesh(geo, mat);
}
