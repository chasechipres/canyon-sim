// Lakes and ponds are flat water at the height the lidar found, and rivers fall with their banks: the photo's own water
// shows through looking down, and the sky takes over toward the horizon.
import * as THREE from "three";
import type { Pond } from "../map/window.ts";
import { NOISE_GLSL } from "./groundGlsl.ts";

export function ponds(list: Pond[], half: number, zero: number, time: { value: number }): THREE.Mesh {
  const pos: number[] = [];
  for (const w of list) {
    const ring = w.ring.map(([x, y]) => new THREE.Vector2(x - half, half - y));
    for (const t of THREE.ShapeUtils.triangulateShape(ring, [])) {
      const [a, b, c] = t.map((i) => ring[i]), high = (p: THREE.Vector2) => w.heights?.[ring.indexOf(p)] ?? w.level, up = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0;
      for (const p of up ? [a, b, c] : [a, c, b]) pos.push(p.x, high(p) - zero + 0.25, p.y);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.12, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 });
  mat.customProgramCacheKey = () => "water";
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vAt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vAt;\nuniform float uTime;${NOISE_GLSL}`)
      .replace("#include <map_fragment>", `
float toward = pow(1.0 - abs(dot(normalize(vViewPosition), normalize(vNormal))), 3.0);
diffuseColor = vec4(mix(vec3(0.025, 0.06, 0.07), vec3(0.2, 0.3, 0.36), toward), mix(0.5, 0.92, toward)); // the photo shows through`)
      .replace("#include <normal_fragment_maps>", `
float calm = 1.0 - smoothstep(80.0, 900.0, length(vViewPosition));
vec2 rip = vec2(noise(vAt.xz * 0.9 + uTime * 0.5), noise(vAt.zx * 0.9 - uTime * 0.4)) - 0.5;
normal = normalize((viewMatrix * vec4(normalize(vec3(rip.x * 0.12 * calm, 1.0, rip.y * 0.12 * calm)), 0.0)).xyz);`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}
