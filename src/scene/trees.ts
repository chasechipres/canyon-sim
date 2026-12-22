// Every tree the lidar found, in its place, at its height, in the colour the photo shows. Within a hundred metres or so a
// tree is a full shape; further off it's a flat picture of that shape, taken from the matching height and lit like the
// real thing; past a few kilometres the photo itself is enough. They burn with the fire.
import * as THREE from "three";
import type { Meta } from "../map/decode.ts";
import { ASPEN, EVERGREEN, type TileTrees } from "../map/tiles.ts";
import { FIRE_GLSL, SEASON_GLSL, type FireMap, type Season } from "./fireGlsl.ts";
import { disposeOwn } from "./terrain.ts";
import { FRAME, LEAF_PX, SHAPES, TILTS, leafTexture, photograph, treeShapes } from "./treeModels.ts";

/** One smaller square of a tree file. */
interface Stand {
  x: number;
  z: number;
  count: number;
  /** x, y, z of the foot, and height. */
  at: Float32Array;
  /** Red, green, blue, and a number of its own from 0 to 255. */
  tint: Uint8Array;
  /** Crown radius and which shape. */
  shape: Float32Array;
  far: THREE.Mesh;
}
interface Square {
  x: number;
  y: number;
  state: "new" | "loading" | "ready";
  retry: number;
  stands: Stand[];
}

const INSTANCE = /* glsl */ `
attribute vec4 aAt, aTint;
attribute vec2 aShape;
uniform float uSnow;
varying vec3 vLeaf, vBark;
varying vec4 vFire;
varying float vUp;
varying vec2 vPic, vTone;`;
const COLOUR = /* glsl */ `
vFire = fireCell(ivec2(floor(fireUv(aAt.xz) * uCells))); // one cell is enough for one tree
vec3 leaf = pow(aTint.rgb, vec3(2.2));
float own = aTint.a;
// Many crowns are in shade in the photo, or show ground through the leaves. All were green in it, so lean on what's known
// of their kind for the colour, and on the photo for how light and how yellow each one is.
{
  float light = clamp(dot(leaf, vec3(0.3, 0.6, 0.1)), 0.035, 0.16);
  vec3 kind = aShape.y < 1.5 ? vec3(0.5, 0.88, 0.46) * mix(0.055, light, 0.45) : (aShape.y < 3.5 ? vec3(0.82, 1.15, 0.38) : vec3(0.72, 1.18, 0.42)) * mix(0.085, light, 0.7);
  leaf = mix(kind, leaf * light / max(0.01, dot(leaf, vec3(0.3, 0.6, 0.1))), 0.35);
}
if (aShape.y > 1.5) leaf = leaves(leaf, aShape.y > 3.5 ? 0.6 + 0.4 * own : 0.6 * own);
vBark = aShape.y > 3.5 ? vec3(0.46, 0.45, 0.4) : vec3(0.16, 0.13, 0.1); // aspens are pale
vLeaf = leaf * (0.8 + 0.45 * own);
// Leaves go first: a burned tree is a thin dark skeleton.
float bare = vFire.z * (1.0 - vFire.x * 0.6);`;
const SHADE = /* glsl */ `
vec3 leafy = mix(vBark, vLeaf * (0.4 + 1.9 * tone.x), tone.y);
leafy = mix(leafy, vec3(0.9, 0.93, 0.97), uSnow * smoothstep(0.35, 0.8, tone.x) * 0.75);
diffuseColor.rgb = mix(leafy, vec3(0.03, 0.026, 0.023), vFire.z * 0.95);`;
const GLOW = /* glsl */ `
// Tall flames wrap the crown; low ones only light it from below.
float lick = vFire.x * smoothstep(1.15, 0.0, vUp - 1.3 * vFire.y + 0.25);
totalEmissiveRadiance += mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.6, 0.18), vFire.y) * lick * (0.4 + 3.0 * vFire.y) * (0.75 + 0.25 * sin(uTime * 11.0 + vUp * 9.0));`;
/** Leaves thin out in small versions of the texture; this keeps crowns full. */
const ALPHA = (map: string, px: string) => /* glsl */ `
vec2 dx = dFdx(vPic * ${px}), dy = dFdy(vPic * ${px});
float small = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
vec4 pic = texture2D(${map}, vPic);
if (pic.a * (1.0 + 0.3 * small) < 0.42) discard;`;

/** Turn a flat card toward whoever looks: the camera, or the sun when shadows are drawn. */
const CARD = (light: boolean) => /* glsl */ `
vec3 mid = aAt.xyz + vec3(0.0, aAt.w * 0.5, 0.0);
vec3 toEye = ${light ? "vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])" : "normalize(uEye - mid)"};
float gone = distance(aAt.xz, uNearAt.xz) < uNearAt.w ? 0.0 : 1.0 - smoothstep(uFar * 0.75, uFar, distance(aAt.xz, uEye.xz));
toEye.y = max(toEye.y, 0.02);
toEye = normalize(toEye);
vec3 across = normalize(vec3(toEye.z, 0.0, -toEye.x)), upward = cross(toEye, across);
float tilt = degrees(asin(toEye.y)), row = clamp(floor((tilt - 4.0) / 26.0 + 0.5 + 0.35 * (aTint.a - 0.5)), 0.0, ${TILTS.length - 1}.0);
float R = aShape.x * (1.0 - 0.6 * bare) * gone, H = aAt.w * (1.0 - 0.25 * bare) * gone;
vec2 half2 = vec2(${FRAME} * R, 0.5 * (H * sqrt(1.0 - toEye.y * toEye.y) + ${2 * FRAME} * R * toEye.y));
float mirror = fract(aTint.a * 7.31) < 0.5 ? -1.0 : 1.0;
transformed = aAt.xyz + vec3(0.0, H * 0.5, 0.0) + across * position.x * half2.x + upward * position.y * half2.y;
vPic = (vec2(aShape.y, row) + vec2(0.5 + 0.496 * position.x * mirror, 0.5 + 0.496 * position.y)) / vec2(${SHAPES.length}.0, ${TILTS.length}.0);
vUp = 0.5 + 0.5 * position.y;`;

export class Forest {
  readonly group = new THREE.Group();
  /** New trees are standing: shadows need another look. */
  onGrown: () => void = () => {};
  private readonly squares: Square[] = [];
  private readonly side: number;
  /** World position of the north-west corner. */
  private readonly west: number;
  private readonly north: number;
  private readonly far: number;
  private readonly nearest: number;
  private busy = 0;
  private stale = true;
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private readonly near: THREE.Mesh[];
  private readonly shapes: THREE.BufferGeometry[];
  private readonly card: THREE.BufferGeometry;
  private readonly farMat: THREE.Material;
  private readonly farShade: THREE.Material;
  private readonly uniforms = { uNearAt: { value: new THREE.Vector4(1e9, 0, 0, 0) }, uEye: { value: new THREE.Vector3() }, uFar: { value: 1 } };
  private missing = 0;

  constructor(renderer: THREE.WebGLRenderer, private readonly meta: Meta, private readonly load: (x: number, y: number) => Promise<TileTrees>, private readonly fire: FireMap, private readonly season: Season, private readonly ground: { uSnow: { value: number } }, light: boolean) {
    this.west = meta.whole[0] - meta.size_m / 2;
    this.north = meta.size_m / 2 - meta.whole[3];
    this.side = meta.trees.file_m;
    this.far = this.uniforms.uFar.value = light ? 2600 : 5200;
    this.nearest = light ? 70 : 150;
    for (let y = 0; y * this.side < meta.whole[3] - meta.whole[1]; y++) for (let x = 0; x * this.side < meta.whole[2] - meta.whole[0]; x++) this.squares.push({ x, y, state: "new", retry: 0, stands: [] });
    const leaf = leafTexture(), shapes = treeShapes(!light), pics = photograph(renderer, light ? treeShapes(true) : shapes, leaf, light ? 128 : 256);

    // Up close.
    const nearMat = this.dress(new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }), "tree near", (s) => {
      s.uniforms.uLeaf = { value: leaf };
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\nattribute vec2 aTone;${INSTANCE}${FIRE_GLSL}${SEASON_GLSL}`)
        .replace("#include <beginnormal_vertex>", NEAR_NORMAL)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${COLOUR}\n${NEAR_PLACE}`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform sampler2D uLeaf;${FRAGMENT}`)
        .replace("#include <map_fragment>", `${ALPHA("uLeaf", `vec2(${LEAF_PX.join(".0, ")}.0)`)}\nvec2 tone = vec2(pic.r * vTone.x, vTone.y);${SHADE}`)
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;") // light the crown as one mass, both sides of a leaf alike
        .replace("#include <emissivemap_fragment>", GLOW);
    });
    const nearShade = this.dress(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), "tree near shade", (s) => {
      s.uniforms.uLeaf = { value: leaf };
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>\nattribute vec2 aTone;${INSTANCE}${FIRE_GLSL}${SEASON_GLSL}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${COLOUR}\n${NEAR_PLACE}`);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uLeaf;\nvarying vec2 vPic;").replace("#include <map_fragment>", "if (texture2D(uLeaf, vPic).a < 0.3) discard;");
    });
    this.shapes = shapes;
    this.near = shapes.map((shape) => {
      const g = new THREE.InstancedBufferGeometry();
      for (const name of ["position", "normal", "uv", "aTone"]) g.setAttribute(name, shape.getAttribute(name));
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, nearMat);
      mesh.customDepthMaterial = nearShade;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    });

    // Further off.
    this.card = new THREE.PlaneGeometry(2, 2);
    this.farMat = this.dress(new THREE.MeshStandardMaterial({ roughness: 1 }), "tree far", (s) => {
      Object.assign(s.uniforms, { uTone: { value: pics.tone }, uFacing: { value: pics.facing } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>${INSTANCE}\nuniform vec4 uNearAt;\nuniform vec3 uEye;\nuniform float uFar;\nvarying vec3 vAcross, vUpward, vToEye;\nvarying float vMirror;${FIRE_GLSL}${SEASON_GLSL}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${COLOUR}\n${CARD(false)}\nvAcross = across;\nvUpward = upward;\nvToEye = toEye;\nvMirror = mirror;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nuniform sampler2D uTone, uFacing;\nvarying vec3 vAcross, vUpward, vToEye;\nvarying float vMirror;${FRAGMENT}`)
        .replace("#include <map_fragment>", `${ALPHA("uTone", `vec2(${SHAPES.length}.0, ${TILTS.length}.0) * ${light ? 128 : 256}.0`)}\nvec2 tone = pic.rg / pic.a; // the background is black: take it back out\n${SHADE}`)
        .replace("#include <normal_fragment_maps>", `
vec4 turned = texture2D(uFacing, vPic);
vec3 facing = turned.xyz / max(turned.a, 0.01) * 2.0 - 1.0;
normal = normalize((viewMatrix * vec4(vAcross * facing.x * vMirror + vUpward * facing.y + vToEye * facing.z, 0.0)).xyz);`)
        .replace("#include <emissivemap_fragment>", GLOW);
    });
    this.farShade = this.dress(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), "tree far shade", (s) => {
      Object.assign(s.uniforms, { uTone: { value: pics.tone } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>${INSTANCE}\nuniform vec4 uNearAt;\nuniform vec3 uEye;\nuniform float uFar;${FIRE_GLSL}${SEASON_GLSL}`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>\n${COLOUR}\n${CARD(true)}`);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uTone;\nvarying vec2 vPic;").replace("#include <map_fragment>", "if (texture2D(uTone, vPic).a < 0.3) discard;");
    });
  }

  private dress<M extends THREE.Material>(mat: M, key: string, change: (s: THREE.WebGLProgramParametersWithUniforms) => void): M {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.fire.uniforms, this.season, this.uniforms, { uSnow: this.ground.uSnow });
      change(s);
    };
    return mat;
  }

  private async ask(q: Square) {
    q.state = "loading";
    this.busy++;
    try {
      const t = await this.load(q.x, q.y), P = this.meta.trees.parts, part = this.side / P, west = this.west + q.x * this.side, south = this.north + (q.y + 1) * this.side;
      let from = 0;
      t.parts.forEach((n, k) => {
        if (!n) return;
        const at = new Float32Array(4 * n), tint = new Uint8Array(4 * n), shape = new Float32Array(2 * n);
        let low = Infinity, high = -Infinity;
        for (let i = 0; i < n; i++) {
          const j = from + i, h = t.height[j], own = (Math.imul(j + 1, 2654435761) >>> 24) & 255;
          const y = t.ground[j] - this.meta.elev.min_m - 0.1;
          at.set([west + t.x[j], y, south - t.y[j], h], 4 * i);
          tint.set([t.rgb[j], t.rgb[t.count + j], t.rgb[2 * t.count + j], own], 4 * i);
          const kind = t.kind[j];
          shape.set([t.radius[j] * (kind === EVERGREEN ? 1.05 : kind === ASPEN ? 1.15 : h < 6.5 ? 1.35 : 1.2), // crowns that touch: the measured spacing is tip to tip
            (kind === EVERGREEN ? 0 : kind === ASPEN ? 4 : 2) + (own & 1)], 2 * i);
          low = Math.min(low, y);
          high = Math.max(high, y + h);
        }
        from += n;
        const g = new THREE.InstancedBufferGeometry();
        g.index = this.card.index;
        for (const name of ["position", "normal", "uv"]) g.setAttribute(name, this.card.getAttribute(name));
        g.setAttribute("aAt", new THREE.InstancedBufferAttribute(at, 4));
        g.setAttribute("aTint", new THREE.InstancedBufferAttribute(tint, 4, true));
        g.setAttribute("aShape", new THREE.InstancedBufferAttribute(shape, 2));
        g.instanceCount = n;
        const x = west + ((k % P) + 0.5) * part, z = south - this.side + (((k / P) | 0) + 0.5) * part;
        g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, (low + high) / 2, z), Math.hypot(part * 0.71, (high - low) / 2) + 6);
        const far = new THREE.Mesh(g, this.farMat);
        far.customDepthMaterial = this.farShade;
        far.castShadow = far.receiveShadow = true;
        this.group.add(far);
        q.stands.push({ x, z, count: n, at, tint, shape, far });
      });
      q.state = "ready";
      this.stale = true;
      this.onGrown();
    } catch {
      q.state = "new";
      q.retry = performance.now() + 15000;
    } finally {
      this.busy--;
    }
  }

  private away(q: Square, p: THREE.Vector3): number {
    const west = this.west + q.x * this.side, north = this.north + q.y * this.side;
    return Math.hypot(Math.max(west - p.x, 0, p.x - west - this.side), Math.max(north - p.z, 0, p.z - north - this.side), Math.max(0, p.y - 1200));
  }

  update(camera: THREE.Vector3) {
    this.uniforms.uEye.value.copy(camera);
    const want = this.squares.filter((q) => q.state === "new" && performance.now() > q.retry && this.away(q, camera) < this.far).sort((a, b) => this.away(a, camera) - this.away(b, camera));
    this.missing = want.length;
    for (const q of want.slice(0, Math.max(0, 3 - this.busy))) void this.ask(q);
    for (const q of this.squares) {
      if (q.state !== "ready") continue;
      if (this.away(q, camera) > this.far * 1.6) {
        for (const s of q.stands) {
          this.group.remove(s.far);
          disposeOwn(s.far.geometry, ["position", "normal", "uv"]);
        }
        q.stands = [];
        q.state = "new";
        continue;
      }
      for (const s of q.stands) {
        const d = Math.hypot(s.x - camera.x, s.far.geometry.boundingSphere!.center.y - camera.y, s.z - camera.z);
        s.far.visible = d < this.far + 300;
        // Far off, the tallest trees are the ones that show.
        (s.far.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.ceil(s.count * Math.min(1, Math.max(this.nearest > 100 ? 0.25 : 0.12, (this.far * (this.nearest > 100 ? 0.42 : 0.25)) / d)));
      }
    }
    if (!this.stale && this.last.distanceTo(camera) < this.nearest * 0.06) return;
    this.stale = false;
    this.last.copy(camera);
    this.gather(camera);
  }

  /** Hand the trees close by to the full shapes. */
  private gather(p: THREE.Vector3) {
    const R = this.nearest, picked: { s: Stand; i: number }[][] = SHAPES.map(() => []);
    for (const q of this.squares) for (const s of q.stands) {
      const b = s.far.geometry.boundingSphere!;
      if (Math.hypot(b.center.x - p.x, b.center.z - p.z) > b.radius + R || p.y - (b.center.y + b.radius) > R) continue;
      for (let i = 0; i < s.count; i++) if (Math.hypot(s.at[4 * i] - p.x, s.at[4 * i + 2] - p.z) < R) picked[s.shape[2 * i + 1]].push({ s, i });
    }
    const any = picked.some((l) => l.length);
    this.uniforms.uNearAt.value.set(p.x, 0, p.z, any ? R : 0);
    picked.forEach((list, k) => {
      const g = this.near[k].geometry as THREE.InstancedBufferGeometry;
      if (list.length > ((g.getAttribute("aAt") as THREE.BufferAttribute | undefined)?.count ?? 0)) {
        const n = Math.ceil(list.length * 1.4) + 50;
        const shape = this.shapes[k];
        disposeOwn(g, ["position", "normal", "uv", "aTone"]);
        for (const name of ["position", "normal", "uv", "aTone"]) g.setAttribute(name, shape.getAttribute(name));
        g.setAttribute("aAt", new THREE.InstancedBufferAttribute(new Float32Array(4 * n), 4));
        g.setAttribute("aTint", new THREE.InstancedBufferAttribute(new Uint8Array(4 * n), 4, true));
        g.setAttribute("aShape", new THREE.InstancedBufferAttribute(new Float32Array(2 * n), 2));
      }
      g.instanceCount = list.length;
      this.near[k].visible = list.length > 0;
      if (!list.length) return;
      const [at, tint, form] = ["aAt", "aTint", "aShape"].map((name) => g.getAttribute(name) as THREE.BufferAttribute);
      list.forEach(({ s, i }, j) => {
        at.array.set(s.at.subarray(4 * i, 4 * i + 4), 4 * j);
        tint.array.set(s.tint.subarray(4 * i, 4 * i + 4), 4 * j);
        form.array.set(s.shape.subarray(2 * i, 2 * i + 2), 2 * j);
      });
      at.needsUpdate = tint.needsUpdate = form.needsUpdate = true;
    });
  }

  get settled(): boolean {
    return this.busy === 0 && this.missing === 0;
  }
}

const NEAR_TURN = /* glsl */ `float ang = aTint.a * 43.98; mat2 turn = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));`;
const NEAR_NORMAL = /* glsl */ `
${NEAR_TURN}
vec3 objectNormal = normal;
objectNormal.xz = turn * objectNormal.xz;`;
const NEAR_PLACE = /* glsl */ `
{
  ${NEAR_TURN}
  transformed.xz = turn * transformed.xz * aShape.x * (1.0 - 0.6 * bare);
  transformed.y *= aAt.w * (1.0 - 0.25 * bare);
  transformed += aAt.xyz;
}
vPic = uv;
vTone = aTone;
vUp = position.y;`;
const FRAGMENT = /* glsl */ `
uniform float uSnow, uTime;
varying vec3 vLeaf, vBark;
varying vec4 vFire;
varying float vUp;
varying vec2 vPic, vTone;`;
