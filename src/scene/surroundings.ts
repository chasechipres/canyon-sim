// The hills around the map, coarse and for the view only. Nothing out here burns.
import * as THREE from "three";
import type { Ground } from "../map/load.worker.ts";
import { SEASON_GLSL, type Season } from "./fireGlsl.ts";
import { slopeTexture } from "./terrain.ts";

export function createSurroundings(g: Ground, photo: THREE.Texture, whole: number, size: number, mid: { x: number; z: number }, edge: { west: number; north: number; east: number; south: number }, zero: number, snow: { value: number }, season: Season, segments = 383): THREE.Mesh {
  const m = segments + 1, w = g.px + 3, geo = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2);
  const p = geo.getAttribute("position").array as Float32Array, h = g.height;
  for (let j = 0, k = 1; j < m; j++) for (let i = 0; i < m; i++, k += 3) {
    const fx = 1 + Math.min(g.px - 0.001, (i / segments) * g.px), fy = 1 + Math.min(g.px - 0.001, (j / segments) * g.px);
    const c = fx | 0, r = fy | 0, tx = fx - c, ty = fy - r, a = r * w + c;
    p[k] = (h[a] * (1 - tx) + h[a + 1] * tx) * (1 - ty) + (h[a + w] * (1 - tx) + h[a + w + 1] * tx) * ty - zero;
    // Just under the detailed map's rim, so the two overlap without fighting.
    const x = p[k - 1] + mid.x, z = p[k + 1] + mid.z;
    if (x > edge.west && x < edge.east && z > edge.north && z < edge.south) p[k] -= 25;
  }
  geo.computeBoundingSphere();
  // Made once: the shader is put together again whenever the lights change.
  const mat = new THREE.MeshStandardMaterial({ roughness: 1 }), uSlope = { value: slopeTexture(g) };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, season, { uPhoto: { value: photo }, uSlope, uSize: { value: size }, uWhole: { value: whole }, uInner: { value: new THREE.Vector4(edge.west - mid.x + 30, edge.north - mid.z + 30, edge.east - mid.x - 30, edge.south - mid.z - 30) }, uSnow: snow });
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vAt;\nuniform sampler2D uPhoto, uSlope;\nuniform float uSize, uWhole, uSnow;
uniform vec4 uInner;${SEASON_GLSL}`)
      .replace("#include <map_fragment>", `
if (all(greaterThan(vAt.xz, uInner.xy)) && all(lessThan(vAt.xz, uInner.zw))) discard;
diffuseColor.rgb = mix(season(texture2D(uPhoto, vAt.xz / uWhole + 0.5).rgb), vec3(0.90, 0.93, 0.98), uSnow * 0.85);`)
      .replace("#include <normal_fragment_maps>", `
vec2 sl = texture2D(uSlope, vAt.xz / uSize + 0.5).xy * 2.0 - 1.0;
normal = normalize((viewMatrix * vec4(sl.x, sqrt(max(0.05, 1.0 - dot(sl, sl))), sl.y, 0.0)).xyz);`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(mid.x, 0, mid.z);
  return mesh;
}
