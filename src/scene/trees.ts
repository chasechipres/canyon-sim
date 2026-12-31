// Every tree the lidar found, in its place, at its height, in the colour the photo shows. Within a hundred metres or so a
// tree is a full shape; further off it's a flat picture of that shape, taken from the matching height and lit like the
// real thing; past a few kilometres the photo itself is enough. How they're drawn, simply or in
// detail, is in treeLooks.ts.
import * as THREE from "three";
import type { Meta } from "../map/decode.ts";
import { ASPEN, EVERGREEN, MAPLE, type Patch, type TileTrees } from "../map/tiles.ts";
import type { Season } from "./groundGlsl.ts";
import type { Models } from "./models.ts";
import { rush } from "./share.ts";
import { finerThan, sendFirst } from "./spare.ts";
import { disposeOwn } from "./terrain.ts";
import { BARE, fineLook, plainLook, type TreeLook } from "./treeLooks.ts";
import { SHAPES } from "./treeModels.ts";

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
/** What every near tree has of its own, and what it shares with others of its shape. */
const OWN = [["aAt", 4], ["aTint", 4], ["aShape", 2]] as const, SHARED = ["position", "normal", "uv", "aTone"];
interface Square {
  x: number;
  y: number;
  state: "new" | "loading" | "ready";
  retry: number;
  stands: Stand[];
}

const corners = (g: THREE.BufferGeometry) => (g.index ?? g.getAttribute("position")).count;

export class Forest {
  readonly group = new THREE.Group();
  /** New trees are standing, in a square or everywhere: shadows need another look. */
  onGrown: (where?: Patch) => void = () => {};
  private readonly squares: Square[] = [];
  private readonly side: number;
  /** World position of the north-west corner. */
  private readonly west: number;
  private readonly north: number;
  private readonly far: number;
  private readonly light: boolean;
  private busy = 0;
  private stale = true;
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private readonly card = new THREE.PlaneGeometry(2, 2);
  private readonly plain: TreeLook;
  private fine: TreeLook | null = null;
  private look: TreeLook;
  /** Trees close by: a mesh for each level of the look and each shape. */
  private near: THREE.Mesh[][] = [];
  /** How many trees are drawn in full, for scripts and the page's own checks. */
  readonly drawn = { trees: [0, 0], triangles: 0 };
  private readonly uniforms = { uNearAt: { value: new THREE.Vector4(1e9, 0, 0, 0) }, uEye: { value: new THREE.Vector3() }, uFar: { value: 1 } };
  private missing = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly meta: Meta, private readonly load: (x: number, y: number) => Promise<TileTrees>, private readonly sees: (left: number, top: number, side: number, p: THREE.Vector3) => boolean, private readonly time: { value: number }, private readonly season: Season, private readonly ground: { uLaden: { value: number } }, light: boolean) {
    this.west = meta.whole[0] - meta.size_m / 2;
    this.north = meta.size_m / 2 - meta.whole[3];
    this.side = meta.trees.file_m;
    this.far = this.uniforms.uFar.value = light ? 2600 : 5200;
    this.light = light;
    for (let y = 0; y * this.side < meta.whole[3] - meta.whole[1]; y++) for (let x = 0; x * this.side < meta.whole[2] - meta.whole[0]; x++) {
      const box = meta.only?.trees, west = meta.whole[0] + x * this.side, north = meta.whole[3] - y * this.side;
      if (box && (west < box[0] || north - this.side < box[1] || west + this.side > box[2] || north > box[3])) continue; // a cut-down map
      this.squares.push({ x, y, state: "new", retry: 0, stands: [] });
    }
    this.look = this.plain = plainLook(renderer, this.dress, light);
    this.standNear();
  }

  /** Swap the simple trees for the detailed ones. */
  /** Take the pictures of the detailed trees before they're wanted.
   * @returns something drawn like them, to have the code for it made */
  prepare(models: Models | null): THREE.Object3D {
    const look = models ? (this.fine ??= fineLook(this.renderer, this.dress, this.light, models.trees)) : this.plain, like = new THREE.Group();
    look.turn(this.season.uBare.value > BARE);
    look.levels.forEach(({ shapes, mats, shades }) => shapes.forEach((shape, k) => like.add(Object.assign(new THREE.Mesh(shape, mats[k]), { customDepthMaterial: shades[k], castShadow: true, receiveShadow: true }))));
    like.add(Object.assign(new THREE.Mesh(this.card, look.far), { customDepthMaterial: look.farShade, castShadow: true, receiveShadow: true }));
    return like;
  }
  detail(models: Models | null) {
    if (models) this.fine ??= fineLook(this.renderer, this.dress, this.light, models.trees);
    const next = models ? this.fine! : this.plain;
    if (next === this.look) return;
    this.look = next;
    this.standNear();
    for (const q of this.squares) for (const s of q.stands) {
      s.far.material = next.far;
      s.far.customDepthMaterial = next.farShade;
    }
    this.stale = true;
    this.onGrown();
  }

  /** Empty meshes for the trees close by, in the look of the moment. */
  private standNear() {
    for (const m of this.near.flat()) {
      this.group.remove(m);
      disposeOwn(m.geometry, SHARED);
    }
    this.near = this.look.levels.map(({ shapes, mats, shades }) => shapes.map((shape, k) => {
      const g = new THREE.InstancedBufferGeometry();
      g.index = shape.index;
      for (const name of SHARED) g.setAttribute(name, shape.getAttribute(name));
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, mats[k]);
      mesh.customDepthMaterial = shades[k];
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = mesh.visible = false;
      // Where each stands, for a renderer that can leave out those that aren't in the picture (src/gpu/renderer.ts). WebGL draws them all.
      mesh.userData.ball = (i: number, out: THREE.Sphere) => {
        const at = mesh.geometry.getAttribute("aAt"), tall = at.getW(i);
        out.center.set(at.getX(i), at.getY(i) + tall / 2, at.getZ(i));
        out.radius = tall / 2 + 1.5 * mesh.geometry.getAttribute("aShape").getX(i) + 1; // and room to sway
      };
      finerThan(1, mesh);
      this.group.add(mesh);
      return mesh;
    }));
  }

  private readonly dress = <M extends THREE.Material>(mat: M, key: string, change: (s: THREE.WebGLProgramParametersWithUniforms) => void): M => {
    mat.customProgramCacheKey = () => key;
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.season, this.uniforms, { uTime: this.time, uSnow: this.ground.uLaden });
      change(s);
    };
    return mat;
  };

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
            (kind === EVERGREEN ? 0 : kind === ASPEN ? 4 : kind === MAPLE ? 6 : 2) + (own & 1)], 2 * i);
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
        const far = new THREE.Mesh(g, this.look.far);
        far.customDepthMaterial = this.look.farShade;
        far.castShadow = far.receiveShadow = true;
        this.group.add(far);
        q.stands.push({ x, z, count: n, at, tint, shape, far });
      });
      q.state = "ready";
      this.stale = true;
      this.onGrown({ left: west, top: this.north + q.y * this.side, side: this.side });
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
    this.look.turn(this.season.uBare.value > BARE);
    const want = this.squares.filter((q) => q.state === "new" && performance.now() > q.retry && this.away(q, camera) < this.far && this.sees(this.west + q.x * this.side, this.north + q.y * this.side, this.side, camera)).sort((a, b) => this.away(a, camera) - this.away(b, camera));
    this.missing = want.length;
    for (const q of want.slice(0, Math.max(0, (rush.on ? 16 : 3) - this.busy))) void this.ask(q);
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
        (s.far.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.ceil(s.count * Math.min(1, Math.max(this.light ? 0.12 : 0.25, (this.far * (this.light ? 0.25 : 0.42)) / d)));
      }
    }
    if (!this.stale && this.last.distanceTo(camera) < (this.light ? 5 : 9)) return;
    this.stale = false;
    this.last.copy(camera);
    this.gather(camera);
  }

  /** Hand the trees close by to the full shapes, nearest first, until each level's reach or its triangles run out. */
  private gather(p: THREE.Vector3) {
    const { levels } = this.look, R = levels[levels.length - 1].reach, found: { s: Stand; i: number; d: number; off: number }[] = [];
    for (const q of this.squares) for (const s of q.stands) {
      const b = s.far.geometry.boundingSphere!;
      if (Math.hypot(b.center.x - p.x, b.center.z - p.z) > b.radius + R) continue;
      for (let i = 0; i < s.count; i++) {
        const d = Math.hypot(s.at[4 * i] - p.x, s.at[4 * i + 2] - p.z);
        if (d < R) found.push({ s, i, d, off: Math.hypot(d, Math.max(0, p.y - s.at[4 * i + 1] - s.at[4 * i + 3])) });
      }
    }
    if (found.every((t) => t.off > R)) found.length = 0; // high above them all
    found.sort((a, b) => a.d - b.d);
    const picked = levels.map(() => SHAPES.map((): { s: Stand; i: number }[] => [])), spent = levels.map(() => 0);
    this.drawn.trees = levels.map(() => 0);
    let edge = found.length ? R : 0;
    for (const t of found) {
      const k = t.s.shape[2 * t.i + 1];
      const level = levels.findIndex((l, j) => (j === levels.length - 1 || t.off < l.reach) && spent[j] + corners(l.shapes[k]) / 3 <= l.most);
      if (level < 0) {
        edge = t.d; // from here out they're flat pictures
        break;
      }
      picked[level][k].push(t);
      spent[level] += corners(levels[level].shapes[k]) / 3;
      this.drawn.trees[level]++;
    }
    this.drawn.triangles = spent.reduce((a, b) => a + b, 0);
    this.uniforms.uNearAt.value.set(p.x, 0, p.z, edge);
    picked.forEach((shapes, l) => shapes.forEach((list, k) => {
      const mesh = this.near[l][k], g = mesh.geometry as THREE.InstancedBufferGeometry;
      if (list.length > ((g.getAttribute("aAt") as THREE.BufferAttribute | undefined)?.count ?? 0)) {
        const n = Math.ceil(list.length * 1.4) + 30, shape = levels[l].shapes[k];
        disposeOwn(g, SHARED); // freed first, or three.js would keep drawing only as many as fitted before
        g.index = shape.index;
        for (const name of SHARED) g.setAttribute(name, shape.getAttribute(name));
        for (const [name, size] of OWN) g.setAttribute(name, name === "aTint" ? new THREE.InstancedBufferAttribute(new Uint8Array(size * n), size, true) : new THREE.InstancedBufferAttribute(new Float32Array(size * n), size));
      }
      g.instanceCount = list.length;
      mesh.visible = list.length > 0;
      if (!list.length) return;
      const [at, tint, form] = OWN.map(([name]) => g.getAttribute(name) as THREE.BufferAttribute);
      list.forEach(({ s, i }, j) => {
        at.array.set(s.at.subarray(4 * i, 4 * i + 4), 4 * j);
        tint.array.set(s.tint.subarray(4 * i, 4 * i + 4), 4 * j);
        form.array.set(s.shape.subarray(2 * i, 2 * i + 2), 2 * j);
      });
      sendFirst(list.length, at, tint, form);
    }));
  }

  /** Every crown that reaches into a square of the world: its middle and radius, its tree's height, and whether that's a conifer, oak, aspen or maple. */
  crowns(x: number, z: number, reach: number, each: (x: number, z: number, r: number, tall: number, kind: number) => void) {
    for (const q of this.squares) for (const s of q.stands) {
      const b = s.far.geometry.boundingSphere!;
      if (Math.abs(b.center.x - x) > b.radius + reach || Math.abs(b.center.z - z) > b.radius + reach) continue;
      for (let i = 0; i < s.count; i++) if (Math.abs(s.at[4 * i] - x) < reach + 6 && Math.abs(s.at[4 * i + 2] - z) < reach + 6) each(s.at[4 * i], s.at[4 * i + 2], s.shape[2 * i], s.at[4 * i + 3], s.shape[2 * i + 1] >> 1);
    }
  }

  get settled(): boolean {
    return this.busy === 0 && this.missing === 0;
  }
}
