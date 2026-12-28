// Grass between the plants close to the camera: single blades in bunches, bending in the wind. How thick it stands and its colour are the
// photo's, spot by spot: thin on pale soil, none on rock, roads, homes or water. Each blade's place, height and
// shape are a guess. What's known of the ground is worked out once for each square of it, in two small pictures that wrap round as you move on; the
// graphics card places the blades from those.
import * as THREE from "three";
import type { RoadLine } from "./cover.ts";
import { SEASON_GLSL, type Season } from "./groundGlsl.ts";
import type { Patch } from "../map/tiles.ts";
import { spell } from "./share.ts";
import type { Terrain } from "./terrain.ts";

/** A square of ground, m, and the spots along its side whose height and colour are kept. */
const SIDE = 4, SPOTS = 8, CELL = SIDE / SPOTS;
/** Milliseconds an update may work out new squares for, an estimate. */
const SPELL = 1.5;
/** How deep the snow lies on it, m: as for the plants (brush.ts). */
const DEEP = 0.26;
/** All by eye: squares across the pictures, how far out grass goes and from where on it gets sparser, m, and blades per m² closest by.
 * `levels` are for squares from so many metres off: pieces a blade is made of. */
const SIZES = {
  phone: { across: 18, reach: 30, full: 5, blades: 160, levels: [[0, 2], [6, 2], [13, 1]] },
  computer: { across: 32, reach: 58, full: 9, blades: 330, levels: [[0, 3], [10, 2], [22, 1]] },
};
/** Share of the blades still there at a distance. The shader has the same line. */
const amount = (off: number, full: number) => Math.min(1, full / Math.max(off, 0.1)) ** 1.2;
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Bumps about 1 apart, 0..1. */
const bumps = (x: number, z: number) => 0.5 + 0.25 * (Math.sin(x * 1.7 + 1.3 * Math.sin(z * 1.1)) + Math.sin(z * 1.9 + 1.7 * Math.sin(x * 0.8 + 2)));

/** How thick grass stands where the photo has this colour, 0..1. `around` is the average over some metres, both 0..255. */
export function thickness([r, g, b]: number[], around: number[]): number {
  const light = r + g + b, wide = around[0] + around[1] + around[2];
  if (r - b < 14 && g - b < 14 && light > 210) return 0; // road, roof, gravel or rock, as for the plants
  const green = smooth(-6, 14, g - r), soil = Math.max(smooth(430, 560, light), 0.8 * smooth(470, 580, wide), 0.8 * smooth(20, 36, r - g)); // bare soil is pale, or red
  return (0.9 + 0.1 * green) * (1 - 0.92 * soil) * (0.45 + 0.55 * smooth(90, 190, light));
}

interface Square extends Patch {
  /** Middle height, m, and the thickest grass on it: none while it waits for its photo. */
  y: number;
  most: number;
  old: boolean;
}
type Ring = [number, number][];
const inside = (ring: Ring, x: number, z: number) => {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (ring[i][1] > z !== ring[j][1] > z && x < ((ring[j][0] - ring[i][0]) * (z - ring[i][1])) / (ring[j][1] - ring[i][1]) + ring[i][0]) odd = !odd;
  return odd;
};

export class Turf {
  readonly group = new THREE.Group();
  private readonly size: (typeof SIZES)["phone"];
  private readonly ground: THREE.DataTexture;
  private readonly look: THREE.DataTexture;
  private readonly squares: (Square | null)[];
  private readonly levels: { mesh: THREE.Mesh; corners: THREE.InstancedBufferAttribute; from: number }[] = [];
  private stale = true;
  /** Near enough to the ground to see any: from higher up nothing is worked out. */
  private low = false;
  private readonly at = { x: 1e9, z: 0 };
  private readonly view = { frustum: new THREE.Frustum(), m: new THREE.Matrix4(), ball: new THREE.Sphere() };
  private readonly terrain: Terrain;
  private readonly roads: () => Iterable<RoadLine>;
  private readonly outlines: (where: Patch) => Iterable<Ring>;
  private readonly shade: (x: number, z: number) => number;

  /** `outlines` are what nothing grows in: homes and ponds. `shade` is how much of a tree's crown is over a spot, 0..1. */
  constructor(terrain: Terrain, season: Season, roads: () => Iterable<RoadLine>, outlines: (where: Patch) => Iterable<Ring>, shade: (x: number, z: number) => number, light: boolean) {
    this.terrain = terrain;
    this.roads = roads;
    this.outlines = outlines;
    this.shade = shade;
    const { across, reach, full, blades, levels } = (this.size = light ? SIZES.phone : SIZES.computer), px = across * SPOTS;
    this.squares = Array.from({ length: across * across }, () => null);
    this.ground = new THREE.DataTexture(new Float32Array(4 * px * px), px, px, THREE.RGBAFormat, THREE.FloatType);
    this.look = new THREE.DataTexture(new Uint8Array(4 * px * px), px, px);
    this.look.magFilter = this.look.minFilter = THREE.LinearFilter;
    this.look.wrapS = this.look.wrapT = THREE.RepeatWrapping;
    const mat = new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide });
    mat.customProgramCacheKey = () => "turf";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, season, terrain.uniforms, { uTurfGround: { value: this.ground }, uTurfLook: { value: this.look }, uTurf: { value: new THREE.Vector4(px, reach, full, light ? 0.0014 : 0.0009) } });
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>${VERTEX}`).replace("#include <beginnormal_vertex>", "turf();\nvec3 objectNormal = turfUp;").replace("#include <begin_vertex>", "vec3 transformed = turfAt;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vBlade;").replace("#include <map_fragment>", "diffuseColor.rgb = vBlade;")
        .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal), nonPerturbedNormal = normal;") // both sides of a blade as light as the ground it stands on
        .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>
reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(1.0, 0.86, 0.6) * 0.8 * pow(saturate(dot(-geometryViewDir, directLight.direction)), 4.0) * RECIPROCAL_PI; // low sun shines through`);
    };
    const all = field(blades * SIDE * SIDE);
    levels.forEach(([from, pieces], k) => {
      const g = shape(all.slice(0, Math.ceil(all.length * amount(from, full))), all.length, pieces), corners = new THREE.InstancedBufferAttribute(new Float32Array(2 * across * across), 2);
      corners.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute("aCorner", corners);
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = mesh.visible = false;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.levels.push({ mesh, corners, from });
    });
  }

  /** Finer ground, photos, roads or trees arrived, in a square or anywhere. */
  again(where?: Patch) {
    for (const q of this.squares) if (q && (!where || (q.left < where.left + where.side && q.left + SIDE > where.left && q.top < where.top + where.side && q.top + SIDE > where.top))) this.stale = q.old = true;
  }
  /** Some squares in reach are still to be worked out: it goes on with every update. */
  get behind(): boolean {
    return this.low && this.stale;
  }

  /** @param up how high the camera is over the ground, m */
  update(camera: THREE.PerspectiveCamera, up: number) {
    const { x, z } = camera.position, { size: { reach }, squares, levels, view } = this, low = (this.low = up < reach);
    if (low && (this.stale || Math.floor(x / SIDE) !== this.at.x || Math.floor(z / SIDE) !== this.at.z)) this.fill(x, z);
    const n = levels.map(() => 0);
    if (low) {
      camera.updateMatrixWorld();
      view.frustum.setFromProjectionMatrix(view.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const q of squares) {
        if (!q?.most) continue;
        const off = Math.hypot(Math.max(q.left - x, 0, x - q.left - SIDE), Math.max(q.top - z, 0, z - q.top - SIDE), Math.max(0, Math.abs(camera.position.y - q.y) - SIDE));
        if (off > reach || !view.frustum.intersectsSphere(view.ball.set(view.ball.center.set(q.left + SIDE / 2, q.y, q.top + SIDE / 2), SIDE))) continue;
        let k = levels.length - 1;
        while (k && off < levels[k].from) k--;
        levels[k].corners.setXY(n[k]++, q.left, q.top);
      }
    }
    levels.forEach(({ mesh, corners }, k) => {
      (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = n[k];
      if (!(mesh.visible = n[k] > 0)) return;
      corners.clearUpdateRanges();
      corners.addUpdateRange(0, 2 * n[k]);
      corners.needsUpdate = true;
    });
  }

  /** Work out the squares that came into the pictures, nearest first, for a moment. */
  private fill(x: number, z: number) {
    const { across } = this.size, c0 = Math.floor(x / SIDE), r0 = Math.floor(z / SIDE), half = across >> 1, todo: { k: number; q: Square; d: number }[] = [];
    Object.assign(this.at, { x: c0, z: r0 });
    this.stale = false;
    for (let r = r0 - half; r < r0 + half; r++) for (let c = c0 - half; c < c0 + half; c++) {
      const k = (((r % across) + across) % across) * across + (((c % across) + across) % across), left = c * SIDE, top = r * SIDE;
      let q = this.squares[k];
      if (q?.left !== left || q.top !== top) q = this.squares[k] = { left, top, side: SIDE, y: 0, most: 0, old: true };
      if (q.old) todo.push({ k, q, d: Math.hypot(left + SIDE / 2 - x, top + SIDE / 2 - z) });
    }
    if (!todo.length) return;
    const window = { left: x - half * SIDE, top: z - half * SIDE, side: across * SIDE }, near: number[][] = [], none = [...this.outlines(window)].map((ring) => ({ ring, box: ring.reduce((b, [a, c]) => [Math.min(b[0], a), Math.min(b[1], c), Math.max(b[2], a), Math.max(b[3], c)], [1e9, 1e9, -1e9, -1e9]) }));
    for (const { line, width } of this.roads()) for (let k = 0; k + 1 < line.length; k++) {
      const [ax, az] = line[k], [bx, bz] = line[k + 1], w = width / 2 + 2;
      if (Math.max(ax, bx) + w > window.left && Math.min(ax, bx) - w < window.left + window.side && Math.max(az, bz) + w > window.top && Math.min(az, bz) - w < window.top + window.side) near.push([ax, az, bx - ax, bz - az, width / 2]);
    }
    const from = performance.now();
    for (const { k, q } of todo.sort((a, b) => a.d - b.d)) {
      if (performance.now() - from > spell(SPELL)) {
        this.stale = true;
        break;
      }
      const mx = q.left + SIDE / 2, mz = q.top + SIDE / 2;
      this.grow(k, q, near.filter((s) => away(s, mx, mz) < s[4] + 2 + SIDE), none.filter(({ box }) => box[0] < q.left + SIDE + 1 && box[2] > q.left - 1 && box[1] < q.top + SIDE + 1 && box[3] > q.top - 1).map((o) => o.ring));
    }
    this.ground.needsUpdate = this.look.needsUpdate = true;
  }

  private grow(k: number, q: Square, roads: number[][], none: Ring[]) {
    const { terrain, size: { across } } = this, px = across * SPOTS, col = (k % across) * SPOTS, row = Math.floor(k / across) * SPOTS, ground = this.ground.image.data as Float32Array, look = this.look.image.data as Uint8Array, rgb = [0, 0, 0], soft = [0, 0, 0];
    q.old = false;
    q.most = 0;
    q.y = terrain.heightAt(q.left + SIDE / 2, q.top + SIDE / 2);
    for (let j = 0; j < SPOTS; j++) for (let i = 0; i < SPOTS; i++) {
      const x = q.left + (i + 0.5) * CELL, z = q.top + (j + 0.5) * CELL, o = 4 * ((row + j) * px + col + i);
      look[o + 3] = 0;
      if (!terrain.covers(x, z, 2)) continue;
      if (!terrain.photoAt(x, z, rgb, soft)) continue; // again() comes with the photo
      const gx = (terrain.heightAt(x + 1, z) - terrain.heightAt(x - 1, z)) / 2, gz = (terrain.heightAt(x, z + 1) - terrain.heightAt(x, z - 1)) / 2;
      let edge = 9;
      for (const s of roads) edge = Math.min(edge, away(s, x, z) - s[4]);
      const wild = bumps(x * 0.55, z * 0.55), green = smooth(-6, 14, soft[1] - soft[0]);
      let thick = thickness(rgb, soft) * (0.6 + 0.65 * wild) * smooth(1.3, 0.8, Math.hypot(gx, gz)) * smooth(0.1, 0.9, edge) * (1 - 0.75 * this.shade(x, z));
      if (thick > 0 && none.some((ring) => inside(ring, x, z))) thick = 0;
      ground[o] = terrain.drawnAt(x, z);
      ground[o + 1] = gx;
      ground[o + 2] = gz;
      ground[o + 3] = (0.24 + 0.14 * wild + 0.1 * green) * (1 + 0.35 * smooth(2.2, 0.8, edge)); // a bit taller where rain runs off the road
      for (let c = 0; c < 3; c++) look[o + c] = 0.4 * rgb[c] + 0.6 * soft[c];
      look[o + 3] = Math.round(255 * Math.min(1, thick));
      q.most = Math.max(q.most, thick);
    }
  }
}
/** Metres from a stretch of road's middle. */
const away = ([ax, az, dx, dz]: number[], x: number, z: number) => {
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(ax + dx * t - x, az + dz * t - z);
};

/** Where the blades stand on a square, 0..1 each way, which bunch's dice they go by, and which way they lean. The first of them stay the longest. */
function field(n: number): number[][] {
  let seed = 7;
  const dice = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) / 16777216, turn = 6.2832;
  const bunches = Array.from({ length: Math.round(7 * SIDE * SIDE) }, () => [dice(), dice(), dice(), 0.5 + dice()]), wrap = (v: number) => v - Math.floor(v);
  return Array.from({ length: n }, () => {
    if (dice() < 0.3) return [dice(), dice(), dice(), dice() * turn];
    const [x, z, own, wide] = bunches[Math.floor(dice() * bunches.length)], a = dice() * turn, off = (0.11 * wide * Math.sqrt(dice())) / SIDE;
    return [wrap(x + Math.cos(a) * off), wrap(z + Math.sin(a) * off), own, a + dice() - 0.5];
  });
}
/** Those blades as one shape. In position: how far up, which side, and which way it leans. In aBlade the rest, and its place in line. */
function shape(blades: number[][], all: number, pieces: number): THREE.InstancedBufferGeometry {
  const m = 2 * pieces + 1, pos = new Float32Array(3 * m * blades.length), own = new Float32Array(4 * m * blades.length), tri: number[] = [];
  blades.forEach(([x, z, bunch, lean], b) => {
    for (let k = 0; k < m; k++) {
      pos.set([(k >> 1) / pieces, k === m - 1 ? 0 : k & 1 ? 1 : -1, lean], 3 * (b * m + k));
      own.set([x, z, bunch, b / all], 4 * (b * m + k));
      if (k > 1) tri.push(b * m + k - 2, b * m + k - 1, b * m + k);
    }
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", g.getAttribute("position")); // not read, but without one three.js would light each piece flat
  g.setAttribute("aBlade", new THREE.BufferAttribute(own, 4));
  g.setIndex(tri);
  return g;
}

const VERTEX = /* glsl */ `
attribute vec2 aCorner;
attribute vec4 aBlade;
uniform highp sampler2D uTurfGround;
uniform sampler2D uTurfLook;
uniform vec4 uTurf, uGale;
uniform float uSnow, uLaden, uWet;
varying vec3 vBlade;
vec3 turfAt, turfUp;
${SEASON_GLSL}
void turf() {
  // Each square is the same one turned or mirrored, so it doesn't show.
  vec2 spot = aBlade.xy, dir = vec2(cos(position.z), sin(position.z));
  float side = fract(sin(dot(aCorner, vec2(0.127, 0.311))) * 4375.5), up = position.x;
  if (side > 0.5) { spot = spot.yx; dir = dir.yx; }
  if (fract(side * 4.0) > 0.5) { spot.x = 1.0 - spot.x; dir.x = -dir.x; }
  if (fract(side * 16.0) > 0.5) { spot.y = 1.0 - spot.y; dir.y = -dir.y; }
  vec2 at = aCorner + spot * ${SIDE.toFixed(1)}, cell = floor(at / ${CELL});
  vec4 ground = texelFetch(uTurfGround, ivec2(mod(cell, uTurf.x)), 0), look = texture2D(uTurfLook, at / (${CELL} * uTurf.x));
  turfAt = vec3(at.x, ground.x + dot(ground.yz, at - (cell + 0.5) * ${CELL}), at.y);
  turfUp = vec3(0.0, 1.0, 0.0);
  vBlade = vec3(0.0);
  float rank = aBlade.w, one = fract(rank * 571.3), bunch = fract(aBlade.z + side), far = distance(cameraPosition, turfAt);
  // Fewer and wider blades with distance. They grow and shrink, so none comes or goes at once.
  float some = pow(min(1.0, uTurf.z / far), 1.2), grown = clamp((some - rank) / (0.3 * some), 0.0, 1.0);
  grown *= clamp(4.0 * (1.0 - smoothstep(0.55, 1.0, far / uTurf.y)) - 3.0 * one, 0.0, 1.0) * smoothstep(0.0, 0.25, look.a * 1.25 - bunch);
  float tall = ground.w * (0.4 + 0.6 * one + 0.8 * bunch * bunch) * grown, buried = ${DEEP} * uSnow;
  if (tall < buried + 0.01) return;
  vec2 toEye = cameraPosition.xz - at;
  toEye /= max(length(toEye), 0.01);
  vec2 wide = normalize(vec2(-dir.y, dir.x) * (dir.x * toEye.x + dir.y * toEye.y < 0.0 ? -1.0 : 1.0) + 0.8 * vec2(-toEye.y, toEye.x)); // turned some way to the eye
  float blow = min(length(uGale.xy), 16.0), wave = 0.0;
  vec2 bend = dir * (0.12 + 0.6 * one * one);
  if (blow > 0.3) {
    vec2 along = uGale.xy / length(uGale.xy);
    wave = sin(dot(at, along) * 0.45 - uGale.z * 2.1 + 1.5 * sin(dot(at, along.yx) * 0.13)); // gusts run across the hill
    bend += along * blow * (0.035 + 0.022 * wave + 0.008 * sin(uGale.z * 6.1 + one * 40.0));
  }
  float high = tall * up / sqrt(1.0 + dot(bend, bend) * up * up);
  turfAt.xz += bend * up * high + wide * position.y * max(0.0024 + 0.0018 * one, far * uTurf.w) * (1.0 - 0.8 * up * up);
  turfAt.y += high - buried - 0.02;
  turfUp = normalize(vec3(-ground.y, 1.0, -ground.z) + vec3(dir.x, 0.0, dir.y) * 0.3 + vec3(wide.x, 0.0, wide.y) * position.y * 0.25);
  // The foot is as light as the ground there and the rest straw, or green where the photo is.
  vec3 soil = pow(look.rgb, vec3(2.2));
  soil.b = min(soil.b, soil.g * 0.98);
  soil.r = clamp(soil.r, soil.g * 0.72, soil.g * 1.5);
  float light = dot(soil, vec3(0.3, 0.6, 0.1));
  soil = season(soil / (1.0 + 0.9 * max(0.0, light - 0.22)));
  light = dot(soil, vec3(0.3, 0.6, 0.1));
  float dry = smoothstep(-0.02, 0.05, (soil.r - soil.g) / (light + 0.01));
  vec3 straw = mix(soil * vec3(1.12, 1.18, 0.8), light * vec3(1.42, 1.15, 0.64), dry) * (0.85 + 0.75 * fract(bunch * 7.7)) * mix(vec3(1.0), vec3(1.08, 0.94, 0.74), fract(bunch * 23.1)); // some paler, some more golden
  vBlade = mix(soil * 0.32, straw * 1.25, smoothstep(0.0, 0.8, up));
  vBlade = mix(vBlade, soil * 0.95, 0.65 * smoothstep(0.35, 0.95, far / uTurf.y)) * (1.0 - 0.25 * uWet * (1.0 - uSnow));
  vBlade *= mix(vec3(1.0), vec3(1.0, 0.86, 0.68), uSnow); // against snow it's darker, and the snow's blue light would grey it
  vBlade = mix(vBlade, vec3(0.86, 0.9, 0.96), uSnow * uLaden * 0.45 * step(0.6, one));
}`;
