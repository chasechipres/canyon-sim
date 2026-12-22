// Every tree the lidar found, in its place and at its height, taking its colour from the photo beneath it. Trees near
// the camera get a fuller shape, far ones a simple one, and very far ones only the tallest. They burn with the fire.
import * as THREE from "three";
import type { Trees } from "../map/decode.ts";
import { FIRE_GLSL, NOISE_GLSL, SEASON_GLSL, type FireMap } from "./fireGlsl.ts";
import type { Terrain } from "./terrain.ts";

const CHUNK = 250;

/** The cheapest thing that still looks round from afar: five sides, two bands and a flat-topped cap. */
function dome(): THREE.BufferGeometry {
  const rings: [number, number][] = [[0.62, 0.08], [1, 0.45], [0.55, 0.93]], pos: number[] = [];
  const at = ([r, y]: [number, number], k: number) => [r * Math.cos((k * 2 * Math.PI) / 5), y, r * Math.sin((k * 2 * Math.PI) / 5)];
  for (let k = 0; k < 5; k++) {
    for (let b = 0; b < 2; b++) {
      const [p, q, r, s] = [at(rings[b], k), at(rings[b], k + 1), at(rings[b + 1], k), at(rings[b + 1], k + 1)];
      pos.push(...p, ...r, ...q, ...q, ...r, ...s);
    }
    pos.push(...at(rings[2], k), 0, 1.02, 0, ...at(rings[2], k + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** Unit tree: 1 m tall, 1 m crown radius, standing at the origin. */
function broadleaf(detail: number): THREE.BufferGeometry {
  if (!detail) return finish(dome(), true);
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.getAttribute("position");
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
    // Lumpy crown, same bump for shared corners.
    const bump = 1 + 0.16 * Math.sin(5.1 * x + 3.7 * z) * Math.cos(4.3 * y + 2.9 * x);
    p.setXYZ(k, x * bump, 0.56 + 0.46 * y * bump, z * bump);
  }
  return finish(g, true);
}
function conifer(detail: number): THREE.BufferGeometry {
  if (!detail) return finish(new THREE.ConeGeometry(1, 0.95, 4, 1, true).translate(0, 0.525, 0), false);
  const parts = [[1, 0.5, 0.3], [0.76, 0.45, 0.52], [0.48, 0.42, 0.79]].map(([r, h, y]) => new THREE.ConeGeometry(r, h, 7, 1, true).translate(0, y, 0).toNonIndexed());
  const n = parts.reduce((a, q) => a + q.getAttribute("position").count, 0), pos = new Float32Array(3 * n);
  let o = 0;
  for (const q of parts) {
    pos.set(q.getAttribute("position").array as Float32Array, o);
    o += q.getAttribute("position").count * 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  return finish(g, true);
}
function finish(g: THREE.BufferGeometry, round: boolean): THREE.BufferGeometry {
  const f = g.index ? g.toNonIndexed() : g;
  if (!round) f.computeVertexNormals();
  else {
    // Light the crown as one rounded mass, not as facets.
    const p = f.getAttribute("position"), n = new Float32Array(3 * p.count), v = new THREE.Vector3();
    for (let k = 0; k < p.count; k++) v.set(p.getX(k), (p.getY(k) - 0.4) * 1.3, p.getZ(k)).normalize().toArray(n, 3 * k);
    f.setAttribute("normal", new THREE.BufferAttribute(n, 3));
  }
  f.deleteAttribute("uv");
  return f;
}

interface Chunk {
  x: number;
  y: number;
  z: number;
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh;
  count: number;
}

export class Forest {
  readonly group = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private readonly nearAt: number;

  constructor(trees: Trees, terrain: Terrain, fire: FireMap, light: boolean) {
    this.nearAt = light ? 350 : 800;
    const S = terrain.size, side = Math.ceil(S / CHUNK);
    const buckets: number[][] = Array.from({ length: side * side * 2 }, () => []);
    for (let k = 0; k < trees.count; k++) {
      const c = Math.min(side - 1, (trees.x[k] / CHUNK) | 0), r = Math.min(side - 1, ((S - trees.y[k]) / CHUNK) | 0);
      buckets[2 * (r * side + c) + trees.kind[k]].push(k);
    }
    const shapes = [[broadleaf(1), broadleaf(0)], [conifer(1), conifer(0)]];
    const mats = [0, 1].map((kind) => [true, false].map((close) => this.material(terrain, fire, kind, close)));
    const m = new THREE.Matrix4();
    buckets.forEach((list, b) => {
      if (!list.length) return;
      list.sort((i, j) => trees.height[j] - trees.height[i]); // tallest first, so far chunks can stop early
      const kind = b % 2, q = b >> 1, cx = ((q % side) + 0.5) * CHUNK - S / 2, cz = (((q / side) | 0) + 0.5) * CHUNK - S / 2;
      const near = new THREE.InstancedMesh(shapes[kind][0], mats[kind][0], list.length);
      const far = new THREE.InstancedMesh(shapes[kind][1], mats[kind][1], 1);
      far.instanceMatrix = near.instanceMatrix;
      const a = near.instanceMatrix.array as Float32Array;
      list.forEach((k, i) => {
        const x = trees.x[k] - S / 2, z = S / 2 - trees.y[k], h = trees.height[k], turn = (k * 2.399) % 6.283;
        m.makeRotationY(turn).scale(new THREE.Vector3(trees.radius[k], h, trees.radius[k])).setPosition(x, terrain.heightAt(x, z) - 0.15, z).toArray(a, 16 * i);
      });
      const y = terrain.heightAt(cx, cz);
      const ball = new THREE.Sphere(new THREE.Vector3(cx, y, cz), CHUNK * 0.95);
      for (const mesh of [near, far]) {
        mesh.boundingSphere = ball;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
      }
      far.count = list.length;
      this.chunks.push({ x: cx, y, z: cz, near, far, count: list.length });
    });
  }

  private material(terrain: Terrain, fire: FireMap, kind: number, close: boolean): THREE.Material {
    const mat = new THREE.MeshStandardMaterial({ roughness: 1 });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, fire.uniforms, { uPhoto: terrain.uniforms.uPhoto, uSnow: terrain.uniforms.uSnow, uSummer: terrain.uniforms.uSummer });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>
uniform sampler2D uPhoto;
varying vec3 vLeaf;
varying vec4 vFire;
varying float vUp;
varying vec3 vTree;
${FIRE_GLSL}${SEASON_GLSL}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vec3 root = instanceMatrix[3].xyz;
vec2 at = root.xz / uSize + 0.5;
vFire = fireCell(ivec2(at * uCells)); // one cell is enough for one tree
vUp = position.y;
vTree = position + vec3(root.x, 0.0, root.z);
float tone = fract(root.x * 0.137 + root.z * 0.219);
vec3 leaf = season(textureLod(uPhoto, at, 1.0).rgb);
float grey = dot(leaf, vec3(0.3, 0.6, 0.1));
leaf = mix(vec3(grey), leaf, 1.3) * mix(${kind ? "vec3(0.62, 0.78, 0.66)" : "vec3(0.92, 1.05, 0.72)"}, vec3(1.0), 0.25);
vLeaf = leaf * (0.85 + 0.3 * tone);
// Leaves go first: a burned tree is a thin dark skeleton.
float bare = vFire.z * (1.0 - vFire.x * 0.6);
transformed.xz *= 1.0 - 0.72 * bare;
transformed.y *= 1.0 - 0.25 * bare * tone;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vLeaf, vTree;\nvarying vec4 vFire;\nvarying float vUp;\nuniform float uSnow, uTime;${close ? NOISE_GLSL : ""}`)
        .replace("#include <map_fragment>", `
vec3 leafy = vLeaf * mix(0.5, 1.12, smoothstep(0.1, 0.9, vUp)); // darker inside and below
leafy = mix(leafy, vec3(0.9, 0.93, 0.97), uSnow * smoothstep(0.35, 0.9, vUp) * 0.8);
${close ? `
// Clumps of leaves, and a ragged outline instead of a smooth ball.
float clump = 0.6 * noise(vTree.xz * 5.0 + vTree.y * 6.0) + 0.4 * noise(vTree.xy * 12.0 + vTree.z * 9.0);
if (abs(dot(normalize(vNormal), normalize(vViewPosition))) < 0.75 * clump - 0.05) discard;
leafy *= 0.45 + 1.1 * clump;` : ""}
diffuseColor.rgb = mix(leafy, vec3(0.03, 0.026, 0.023), vFire.z * 0.95);`)
        .replace("#include <emissivemap_fragment>", `
// Tall flames wrap the crown; low ones only light it from below.
float lick = vFire.x * smoothstep(1.15, 0.0, vUp - 1.3 * vFire.y + 0.25);
totalEmissiveRadiance += mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.6, 0.18), vFire.y) * lick * (0.4 + 3.0 * vFire.y) * (0.75 + 0.25 * sin(uTime * 11.0 + vUp * 9.0));`);
    };
    mat.customProgramCacheKey = () => `tree${kind}${close}`;
    return mat;
  }

  /** Choose shapes by distance. */
  update(camera: THREE.Vector3) {
    for (const c of this.chunks) {
      const d = Math.hypot(c.x - camera.x, c.y - camera.y, c.z - camera.z);
      c.near.visible = d < this.nearAt;
      c.far.visible = !c.near.visible;
      const share = d < 2200 ? 1 : Math.max(0.3, 2200 / d);
      c.far.count = Math.ceil(c.count * share);
    }
  }

  /** Put the trees back on the ground after it sharpens. */
  settle(terrain: Terrain) {
    for (const c of this.chunks) {
      const a = c.near.instanceMatrix.array as Float32Array;
      for (let k = 0; k < c.count; k++) a[16 * k + 13] = terrain.heightAt(a[16 * k + 12], a[16 * k + 14]) - 0.15;
      c.near.instanceMatrix.needsUpdate = true;
    }
  }
}
