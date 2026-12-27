// The canyon surface: tiles of lidar ground draped with the aerial photo, coarse far away and fine up close, wet or
// under snow as the weather has it. A tile is replaced by its four quarters once they've all
// arrived, so there is never a hole, only ground that sharpens. The mountains around are the same, but for how fine they go.
import * as THREE from "three";
import type { Meta } from "../map/decode.ts";
import type { Ground } from "../map/load.worker.ts";
import { past } from "../map/around.ts";
import { RELIEF, type Patch } from "../map/tiles.ts";
import { photoTexture, unpack } from "./picture.ts";
import { rush, spell } from "./share.ts";
import { NOISE_GLSL, SEASON_GLSL, type Season } from "./groundGlsl.ts";
import { BANKS, Lanes, SNOWED_GLSL, SNOW_GLSL } from "./snow.ts";

export type TileLoader = (level: number, x: number, y: number) => Promise<{ ground: Ground; photo: Blob }>;

interface Tile {
  level: number;
  x: number;
  y: number;
  side: number;
  /** World position of the north-west corner. */
  left: number;
  top: number;
  state: "new" | "loading" | "ready" | "failed";
  /** When a failed tile may be tried again. */
  retry: number;
  ground: Ground | null;
  /** Its photo as it was sent. */
  photo: Blob | null;
  mesh: THREE.Mesh | null;
  /** Its pictures are on the graphics card, or on their way there. */
  sent: boolean;
  low: number;
  high: number;
  used: number;
  kids: Tile[] | null;
  parent: Tile | null;
}

const AT_ONCE = 8;
/** Milliseconds a picture may go on handing tiles to the graphics card for, after the first: an estimate. */
const SPELL = 1.5;
/** Photos kept unpacked for planting by. Roads are coloured 260 m out, which can take in 16 of the finest. */
const PHOTOS = 20;
interface Pixels {
  /** Its side, and the frame it was last looked at in. */
  w: number;
  used: number;
  sharp: Uint8ClampedArray;
  soft: Uint8ClampedArray;
}
/** What is out of view is not fetched, or its ground no finer than it is, unless it's this close, m: on the whole map that's over half of it. */
const CLOSE = 400;

export class Terrain {
  /** Edges of the ground with trees and homes in the world: x to the east, z to the south. */
  readonly edge: { west: number; north: number; east: number; south: number };
  /** And of the part of it with the finest ground. */
  readonly fine: Terrain["edge"];
  readonly group = new THREE.Group();
  readonly uniforms: {
    /** How much of the ground is under snow, how much the branches hold, and how wet everything is: each 0 to 1. */
    uSnow: { value: number };
    uLaden: { value: number };
    uWet: { value: number };
  };
  /** The roads around the camera, for the snow on them. */
  readonly lanes: Lanes;
  /** The ground got finer in a square: shadows and anything standing on it there may need another look. */
  onSharper: (where: Patch) => void = () => {};
  onFailed: () => void = () => {};
  /** Hand a picture to the graphics card now, and not when it's first drawn. */
  send: ((t: THREE.Texture) => void) | null = null;
  /** Tiles that are next to be shown, for that. A few in each picture: a square's four quarters at once would hold it up. */
  private readonly next: Tile[] = [];
  private sendNext() {
    const from = performance.now();
    for (const t of this.next) {
      for (const own of Object.values((t.mesh!.material as THREE.Material).userData)) this.send!(own as THREE.Texture);
      t.sent = true;
      if (performance.now() - from > spell(SPELL)) break;
    }
  }
  private readonly levels: number;
  /** Height above sea level of world y = 0. */
  readonly zero: number;
  private readonly load: TileLoader;
  /** The biggest tiles, enough to cover the map. */
  private readonly roots: Tile[] = [];
  private readonly rootSide: number;
  private readonly half: number;
  /** How far the map goes at each level that it hasn't everywhere, and how far the mountains around it do, in the world. */
  private readonly only: Record<string, Terrain["edge"]> = {};
  private readonly far: Record<string, Terrain["edge"]> = {};
  /** Edges of the mountains around. */
  private readonly outer: Terrain["edge"];
  /** Finest tiles across, mountains and all. */
  private readonly across: number;
  private readonly down: number;
  readonly segments: number;
  private readonly reach: number;
  private readonly most: number;
  private readonly index: THREE.BufferAttribute;
  private readonly uv: THREE.BufferAttribute;
  private readonly up: THREE.BufferAttribute;
  /** The finest loaded tile over each smallest square. */
  private readonly best: (Tile | null)[];
  readonly fineSide: number;
  private busy = 0;
  private wanted: { tile: Tile; rank: number }[] = [];
  private frame = 0;
  private readonly alive = new Set<Tile>();
  private readonly look = { frustum: new THREE.Frustum(), m: new THREE.Matrix4(), box: new THREE.Box3() };

  constructor(meta: Meta, load: TileLoader, private readonly season: Season, private readonly light: boolean) {
    const S = meta.size_m, world = ([w, s, e, n]: [number, number, number, number]) => ({ west: w - S / 2, north: S / 2 - n, east: e - S / 2, south: S / 2 - s });
    this.edge = world(meta.whole);
    this.only[meta.ground.levels - 1] = this.fine = world(meta.fine);
    const { west, north, east, south } = (this.outer = world(meta.far.whole));
    for (const [level, box] of Object.entries(meta.only ?? {})) this.only[level] = world(box);
    for (const [level, box] of Object.entries(meta.far.only)) this.far[level] = world(box);
    this.half = S / 2;
    this.rootSide = meta.ground.root_m;
    this.levels = meta.ground.levels;
    this.zero = meta.elev.min_m;
    this.load = load;
    this.segments = light ? 64 : 128;
    // A tile splits when the camera is closer than this many of its sides: about one photo pixel per screen pixel.
    this.reach = light ? 1.3 : 1.6;
    this.most = light ? 95 : 180;
    this.uniforms = { uSnow: { value: 0 }, uLaden: { value: 0 }, uWet: { value: 0 } };
    this.lanes = new Lanes(512);
    this.fineSide = this.rootSide / 2 ** (this.levels - 1);
    this.across = Math.round((east - west) / this.fineSide);
    this.down = Math.round((south - north) / this.fineSide);
    this.best = Array.from({ length: this.across * this.down }, () => null);
    for (let y = 0; y * this.rootSide < south - north; y++) for (let x = 0; x * this.rootSide < east - west; x++) this.roots.push(this.tile(0, x, y, null));

    // Every tile has the same layout: a square grid, then a skirt hanging from its rim to hide the seams.
    const n = this.segments, m = n + 1, uv = new Float32Array(2 * (m * m + 4 * m)), tri: number[] = [];
    for (let j = 0, k = 0; j < m; j++) for (let i = 0; i < m; i++, k += 2) uv.set([i / n, j / n], k);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * m + i, b = a + 1, c = a + m, d = c + 1;
      tri.push(a, c, b, b, c, d);
    }
    for (let s = 0; s < 4; s++) for (let i = 0; i < m; i++) {
      const o = this.rim(s, i), k = m * m + s * m + i;
      uv.set([uv[2 * o], uv[2 * o + 1]], 2 * k);
      if (i < n) {
        const p = this.rim(s, i + 1);
        tri.push(o, k, p, p, k, k + 1);
      }
    }
    this.index = new THREE.BufferAttribute(new Uint32Array(tri), 1);
    this.uv = new THREE.BufferAttribute(uv, 2);
    const up = new Int8Array(3 * (uv.length / 2));
    for (let k = 1; k < up.length; k += 3) up[k] = 127; // the real slope comes from the texture
    this.up = new THREE.BufferAttribute(up, 3, true);
  }

  /** Grid corner i along side s, going round so the skirt faces outward. */
  private rim(s: number, i: number): number {
    const n = this.segments, m = n + 1;
    return s === 0 ? n - i : s === 1 ? i * m : s === 2 ? n * m + i : (n - i) * m + n;
  }

  private tile(level: number, x: number, y: number, parent: Tile | null): Tile {
    const side = this.rootSide / 2 ** level;
    return {
      level, x, y, side, left: this.outer.west + x * side, top: this.outer.north + y * side, state: "new", retry: 0, ground: null, photo: null, mesh: null, sent: false,
      low: parent?.low ?? -600, high: parent?.high ?? 1900, used: 0, kids: null, parent, // from the valleys to the highest peaks around
    };
  }
  private kids(t: Tile): Tile[] {
    return (t.kids ??= [0, 1, 2, 3].map((k) => this.tile(t.level + 1, 2 * t.x + (k & 1), 2 * t.y + (k >> 1), t)));
  }

  /** Whether it goes finer than this tile here. The map does, but the finest only in the detailed part. */
  private finer(t: Tile): boolean {
    const next = t.level + 1, inside = (e?: Terrain["edge"]) => !!e && t.left >= e.west && t.top >= e.north && t.left + t.side <= e.east && t.top + t.side <= e.south;
    return next < this.levels && (next > 1 && inside(this.edge) ? !this.only[next] || inside(this.only[next]) : inside(this.far[next]));
  }
  /** Within how many of its sides a tile splits. On phones the mountains around make do with less, which leaves room for the canyon. By eye. */
  private reachOf(t: Tile): number {
    const { west, north, east, south } = this.edge, own = t.left < east && t.top < south && t.left + t.side > west && t.top + t.side > north;
    return this.light && !own ? 0.7 * this.reach : this.reach;
  }
  /** How far past where anyone may go a place is, and which way is out. */
  past(x: number, z: number): { by: number; x: number; z: number } {
    const { by, east, north } = past(x + this.half, this.half - z);
    return { by, x: east, z: -north };
  }
  /** The finest loaded tile over a place, mountains and all. */
  over(x: number, z: number): Tile | null {
    const { west, north } = this.outer, c = Math.floor((x - west) / this.fineSide), r = Math.floor((z - north) / this.fineSide);
    return c < 0 || r < 0 || c >= this.across || r >= this.down ? null : this.best[r * this.across + c];
  }

  /** Whether the map has ground of its own at world x, z, at least `margin` metres from its edge. */
  covers(x: number, z: number, margin = 0): boolean {
    const e = this.edge;
    return x > e.west + margin && x < e.east - margin && z > e.north + margin && z < e.south - margin;
  }

  /** The biggest tile around a spot and its quarters, before anything is shown. The rest of the map follows. */
  async begin(x: number, z: number): Promise<void> {
    const root = this.roots.find((t) => x >= t.left && x < t.left + t.side && z >= t.top && z < t.top + t.side)!;
    await this.ask(root);
    if (root.state !== "ready") throw new Error("the ground didn't load");
    await Promise.all(this.kids(root).map((t) => this.ask(t)));
  }

  /** Wait for the biggest tile around a spot, before standing on it. The whole map has several. */
  async under(x: number, z: number): Promise<void> {
    const t = this.roots.find((t) => x >= t.left && x < t.left + t.side && z >= t.top && z < t.top + t.side);
    while (t && t.state !== "ready" && t.state !== "failed") {
      if (t.state === "new") await this.ask(t);
      else await new Promise((ok) => setTimeout(ok, 50));
    }
  }

  private async ask(t: Tile): Promise<void> {
    if (t.state === "loading" || t.state === "ready") return;
    t.state = "loading";
    this.busy++;
    try {
      const got = await this.load(t.level, t.x, t.y);
      const photo = await unpack(got.photo);
      t.photo = got.photo;
      this.build(t, got.ground, photoTexture(photo, got.photo));
      t.state = "ready";
      this.alive.add(t);
      const n = 2 ** (this.levels - 1 - t.level);
      for (let r = t.y * n; r < Math.min(this.down, (t.y + 1) * n); r++) for (let c = t.x * n; c < Math.min(this.across, (t.x + 1) * n); c++) {
        const k = r * this.across + c, was = this.best[k];
        if (!was || was.level < t.level) this.best[k] = t;
      }
      this.onSharper(t);
    } catch {
      t.state = "failed";
      t.retry = performance.now() + 15000;
      this.onFailed();
    } finally {
      this.busy--;
    }
  }

  private build(t: Tile, g: Ground, photo: THREE.Texture) {
    const n = this.segments, m = n + 1, w = g.px + 3, f = g.px / n, pos = new Float32Array(3 * (m * m + 4 * m));
    let low = Infinity, high = -Infinity;
    for (let j = 0, k = 0; j < m; j++) for (let i = 0; i < m; i++, k += 3) {
      const y = g.height[(j * f + 1) * w + i * f + 1] - this.zero;
      low = Math.min(low, y);
      high = Math.max(high, y);
      pos[k] = t.left + (i / n) * t.side;
      pos[k + 1] = y;
      pos[k + 2] = t.top + (j / n) * t.side;
    }
    const drop = 40 + 0.03 * t.side;
    for (let s = 0; s < 4; s++) for (let i = 0; i < m; i++) {
      const o = 3 * this.rim(s, i), k = 3 * (m * m + s * m + i);
      pos[k] = pos[o];
      pos[k + 1] = pos[o + 1] - drop;
      pos[k + 2] = pos[o + 2];
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", this.uv);
    geo.setAttribute("normal", this.up);
    geo.setIndex(this.index);
    const mid = new THREE.Vector3(t.left + t.side / 2, (low + high) / 2, t.top + t.side / 2);
    geo.boundingSphere = new THREE.Sphere(mid, Math.hypot(t.side * 0.71, (high - low) / 2 + 5));
    t.mesh = new THREE.Mesh(geo, this.material(photo, slopeTexture(g), g, t.side));
    t.mesh.receiveShadow = t.mesh.castShadow = true;
    t.mesh.visible = false;
    t.mesh.matrixAutoUpdate = false;
    this.group.add(t.mesh);
    Object.assign(t, { ground: g, low, high });
  }

  private readonly finish = new Map<string, (s: THREE.WebGLProgramParametersWithUniforms) => void>();
  /** Lay more over every tile's shader, or take it off again. */
  detail(finish: ((s: THREE.WebGLProgramParametersWithUniforms) => void) | null, name = "near") {
    if (finish) this.finish.set(name, finish);
    else this.finish.delete(name);
    for (const t of this.alive) (t.mesh!.material as THREE.Material).needsUpdate = true;
  }

  /** Whether something by that name is laid over them. */
  has(name: string): boolean {
    return this.finish.has(name);
  }

  private material(photo: THREE.Texture, slope: THREE.Texture, g: Ground, side: number): THREE.Material {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
    const relief = new THREE.DataTexture(g.relief as Uint8Array<ArrayBuffer>, RELIEF, RELIEF);
    relief.magFilter = relief.minFilter = THREE.LinearFilter;
    relief.needsUpdate = true;
    mat.userData = { photo, slope, relief };
    mat.customProgramCacheKey = () => `ground ${[...this.finish.keys()].sort()}`;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms, this.lanes.uniforms, { uBanks: { value: this.light ? BANKS.phone : BANKS.computer } }, this.season, { uPhoto: { value: photo }, uSlope: { value: slope }, uCorners: { value: g.px }, uRelief: { value: relief }, uSide: { value: side } });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vAt;\nvarying vec2 vTileAt;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAt = position;\nvTileAt = uv;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
varying vec3 vAt;
varying vec2 vTileAt;
uniform sampler2D uPhoto, uSlope;
uniform float uSnow, uWet, uCorners;
${NOISE_GLSL}${SEASON_GLSL}${SNOW_GLSL}`)
        .replace("void main() {", `${SNOWED_GLSL}\nvoid main() {`)
        .replace("#include <map_fragment>", `
vec2 sl = texture2D(uSlope, (vTileAt * uCorners + 0.5) / (uCorners + 1.0)).xy * 2.0 - 1.0;
vec3 up = vec3(sl.x, sqrt(max(0.05, 1.0 - dot(sl, sl))), sl.y);
vec3 seen = texture2D(uPhoto, vTileAt).rgb, ground = season(seen);
bool buried = uSnow > 0.9 && up.y > 0.87; // all under snow but for some brush and wheel tracks: no need for its finer looks
float hollow = 1.0; // darker where the land sees less sky (afar.ts)
float far = length(vViewPosition);
// The photo runs out of detail at 0.6 m. Closer than that, add grain: tufts and stones that follow its colours, and are
// only for looks.
float near = 1.0 - smoothstep(60.0, 420.0, far);
if (near > 0.0 && !buried) {
  float grain = fbm(vAt.xz * 2.7), fleck = noise(vAt.xz * 11.0), soft = 1.0 - smoothstep(30.0, 140.0, far);
  float loud = 0.55 + 0.6 * smoothstep(0.02, 0.2, ground.g - ground.b); // plants are rougher than pavement
  ground *= 1.0 + loud * (near * (grain - 0.47) * 0.75 + soft * (fleck - 0.5) * 0.35);
  up = normalize(up + loud * soft * 0.5 * vec3(noise(vAt.xz * 5.0) - 0.5, 0.0, noise(vAt.zx * 5.0 + 9.0) - 0.5));
}
ground *= 1.0 - 0.3 * uWet;
if (uSnow > 0.0) snowed(ground, up, sl, seen, texture2D(uPhoto, vTileAt, 3.5).rgb, hollow, far);
diffuseColor.rgb = ground;`)
        .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(up, 0.0)).xyz);")
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = roughness - 0.35 * uWet * (1.0 - uSnow);");
      this.finish.forEach((f) => f(s));
    };
    return mat;
  }

  private drop(t: Tile) {
    if (!t.mesh) return;
    this.group.remove(t.mesh);
    disposeOwn(t.mesh.geometry, ["uv", "normal"]);
    const m = t.mesh.material as THREE.Material;
    (m.userData.photo as THREE.Texture).dispose();
    (m.userData.slope as THREE.Texture).dispose();
    (m.userData.relief as THREE.Texture).dispose();
    m.dispose();
    this.alive.delete(t);
    this.pixels.delete(t);
    Object.assign(t, { mesh: null, sent: false, ground: null, photo: null, state: "new" });
    for (let k = 0; k < this.best.length; k++) if (this.best[k] === t) {
      let p = t.parent;
      while (p && p.state !== "ready") p = p.parent;
      this.best[k] = p;
    }
  }

  private distance(t: Tile, p: THREE.Vector3): number {
    const dx = Math.max(t.left - p.x, 0, p.x - t.left - t.side), dz = Math.max(t.top - p.z, 0, p.z - t.top - t.side), dy = Math.max(t.low - p.y, 0, p.y - t.high);
    return Math.hypot(dx, dy, dz);
  }

  /** Whether a square of the map is in the last view updated, or right by the camera. */
  sees(left: number, top: number, side: number, p: THREE.Vector3): boolean {
    if (Math.hypot(Math.max(left - p.x, 0, p.x - left - side), Math.max(top - p.z, 0, p.z - top - side)) < CLOSE) return true;
    let low = Infinity, high = -Infinity;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      const y = this.heightAt(left + (i / 3) * side, top + (j / 3) * side);
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    // Peaks and gullies between those points, and trees.
    return this.look.frustum.intersectsBox(this.look.box.set(new THREE.Vector3(left, low - 100, top), new THREE.Vector3(left + side, high + 140, top + side)));
  }

  /** Show the right tiles for this view, and ask for the ones it lacks. */
  update(camera: THREE.PerspectiveCamera) {
    this.frame++;
    this.wanted = [];
    this.next.length = 0;
    const { frustum, m, box } = this.look;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const t of this.alive) t.mesh!.visible = false;
    const seen = (t: Tile) => frustum.intersectsBox(box.set(new THREE.Vector3(t.left, t.low - 10, t.top), new THREE.Vector3(t.left + t.side, t.high + 40, t.top + t.side)));
    // While nobody can move, what this view will need is asked for all at once, and not a level at a time.
    const ahead = (t: Tile) => {
      if (!this.finer(t) || !seen(t) || this.distance(t, camera.position) >= this.reachOf(t) * t.side) return;
      for (const k of this.kids(t)) {
        k.used = this.frame;
        if (k.state === "new" && seen(k)) this.wanted.push({ tile: k, rank: k.level * 1e5 + this.distance(k, camera.position) });
        ahead(k);
      }
    };
    const visit = (t: Tile) => {
      const d = this.distance(t, camera.position), wanted = d < CLOSE || seen(t);
      // Fine ground behind the camera stays only while there's room.
      if (wanted || !t.level) t.used = this.frame;
      if (this.finer(t) && d < this.reachOf(t) * t.side) {
        const kids = this.kids(t);
        let all = true;
        for (const k of kids) if (k.state !== "ready") {
          all = false;
          if (!wanted) continue;
          // Big tiles first, then what's in view, then what's near.
          if (k.state === "new" || (k.state === "failed" && performance.now() > k.retry)) this.wanted.push({ tile: k, rank: k.level * 1e5 + (seen(k) ? 0 : 3e5) + this.distance(k, camera.position) });
          if (rush.on) ahead(k);
        }
        // What would be asked for again isn't dropped.
        if (wanted) for (const k of kids) k.used = this.frame;
        if (all && this.send) for (const k of kids) if (!k.sent && seen(k)) {
          this.next.push(k);
          all = false; // this one stays up until they're there
        }
        if (all) return kids.forEach(visit);
      }
      if (t.mesh) t.mesh.visible = true;
    };
    for (const t of this.roots) {
      if (t.state === "ready") visit(t);
      // The canyon first, and mountains only once someone looks their way.
      else if (seen(t) && (t.state === "new" || (t.state === "failed" && performance.now() > t.retry))) this.wanted.push({ tile: t, rank: this.distance(t, camera.position) - 1e6 });
    }
    if (this.next.length) this.sendNext();
    this.wanted.sort((a, b) => a.rank - b.rank);
    for (const { tile } of this.wanted) {
      if (this.busy >= (rush.on ? 3 * AT_ONCE : AT_ONCE)) break;
      void this.ask(tile);
    }
    if (this.alive.size > this.most) {
      const old = [...this.alive].filter((t) => t.used < this.frame && t.level > 0).sort((a, b) => a.used - b.used || b.level - a.level);
      for (const t of old.slice(0, this.alive.size - this.most)) this.drop(t);
    }
  }
  /** True when everything this view needs is on screen. */
  get settled(): boolean {
    return this.busy === 0 && this.wanted.length === 0 && this.next.length === 0 && this.reading === 0;
  }

  /** Pixels of the finest photos near the camera, and the same blurred over about 5 m. */
  private readonly pixels = new Map<Tile, Pixels | null>();
  private reading = 0;
  /** The photo of a square can be read by photoAt from now on. */
  onRead: (where: Patch) => void = () => {};
  private readonly pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  /** Unpack a tile's photo once more, for the page to read. */
  private async read(t: Tile) {
    this.pixels.set(t, null);
    this.reading++;
    try {
      const p = await unpack(t.photo!), { pen } = this, w = p.width;
      const at = (px: number) => {
        // One canvas for them all: browsers on phones run out of room for canvases before they clear old ones away.
        if (pen.canvas.width !== px) pen.canvas.width = pen.canvas.height = px;
        pen.imageSmoothingQuality = "high";
        pen.drawImage(p, 0, 0, px, px);
        return pen.getImageData(0, 0, px, px).data;
      };
      const got: Pixels = { w, sharp: at(w), soft: at(w / 8), used: this.frame };
      p.close();
      if (!this.pixels.has(t)) return; // dropped meanwhile
      this.pixels.set(t, got);
      const old = [...this.pixels].filter(([, q]) => q && q.used < this.frame - 60).sort(([, a], [, b]) => a!.used - b!.used);
      for (const [q] of old.slice(0, Math.max(0, this.pixels.size - PHOTOS))) this.pixels.delete(q);
      this.onRead(t);
    } catch {
      this.pixels.delete(t); // asked for again next time
    } finally {
      this.reading--;
    }
  }
  /** The photo's colour at world x, z and the average around it, 0..255. False if the finest photo isn't here or read yet. */
  photoAt(x: number, z: number, out: number[], around: number[]): boolean {
    const t = this.over(x, z);
    if (!t?.mesh || t.level < this.levels - 1) return false;
    const p = this.pixels.get(t);
    if (!p) {
      if (p === undefined) void this.read(t);
      return false;
    }
    p.used = this.frame;
    const { w } = p, s = w / 8;
    const u = (x - t.left) / t.side, v = (z - t.top) / t.side, a = 4 * (Math.min(w - 1, (v * w) | 0) * w + Math.min(w - 1, (u * w) | 0)), b = 4 * (Math.min(s - 1, (v * s) | 0) * s + Math.min(s - 1, (u * s) | 0));
    for (let k = 0; k < 3; k++) {
      out[k] = p.sharp[a + k];
      around[k] = p.soft[b + k];
    }
    return true;
  }

  /** Height of the ground at world x, z, from the finest ground loaded there. */
  heightAt(x: number, z: number): number {
    const t = this.over(x, z);
    if (!t?.ground) return 0;
    const { px, height } = t.ground, w = px + 3;
    const fx = Math.min(px - 0.001, Math.max(0, ((x - t.left) / t.side) * px)) + 1, fy = Math.min(px - 0.001, Math.max(0, ((z - t.top) / t.side) * px)) + 1;
    const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j, k = j * w + i;
    return (height[k] * (1 - tx) + height[k + 1] * tx) * (1 - ty) + (height[k + w] * (1 - tx) + height[k + w + 1] * tx) * ty - this.zero;
  }

  /** The ground as it's drawn: flat between the corners of a grid some metres wide, so up to half a metre off `heightAt`. For what has feet. */
  drawnAt(x: number, z: number): number {
    const t = this.over(x, z);
    if (!t?.ground) return 0;
    const { px, height } = t.ground, n = this.segments, w = px + 3, f = px / n, at = (i: number, j: number) => height[(j * f + 1) * w + i * f + 1];
    const fx = Math.min(n - 0.001, Math.max(0, ((x - t.left) / t.side) * n)), fy = Math.min(n - 0.001, Math.max(0, ((z - t.top) / t.side) * n)), i = fx | 0, j = fy | 0, u = fx - i, v = fy - j;
    const right = at(i + 1, j), below = at(i, j + 1);
    if (u + v < 1) return at(i, j) * (1 - u - v) + right * u + below * v - this.zero;
    return at(i + 1, j + 1) * (u + v - 1) + below * (1 - u) + right * (1 - v) - this.zero;
  }

  /** Where a line of sight meets the ground, or null. */
  hit(ray: THREE.Ray): THREE.Vector3 | null {
    const p = new THREE.Vector3();
    let last = 0, step = 20;
    for (let t = 0; t < 40000; t += step) {
      ray.at(t, p);
      const above = this.over(p.x, p.z)?.ground ? p.y - this.heightAt(p.x, p.z) : 100;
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
      step = Math.max(1, Math.min(60, above * 0.4));
    }
    return null;
  }
}

/** Free a geometry but not the parts it shares with others: three.js would delete those from under them. */
export function disposeOwn(g: THREE.BufferGeometry, shared: string[]) {
  for (const name of shared) g.deleteAttribute(name);
  g.setIndex(null);
  g.dispose();
}

export function slopeTexture(g: Ground): THREE.DataTexture {
  const w = g.px + 1, t = new THREE.DataTexture(g.normals as Uint8Array<ArrayBuffer>, w, w, THREE.RGFormat);
  t.unpackAlignment = 1;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
