// Buildings. Where the lidar could measure a roof, every face is drawn at its real height and slope, in its colour in
// the photo; where trees hide parts of it, a plain shape fitted to what shows. The rest get their mapped outline and a plain ridged roof, which is a guess. Walls, windows, doors and
// overhangs are always a guess: nothing free shows them. Drawn on at first, then built from Blender parts (houses.ts). The graphics card gets when each one caught, so they burn and
// collapse in step with the moment being shown.
import * as THREE from "three";
import type { Building, Meta, Road, Roof } from "../map/decode.ts";
import type { Pond, Slot, Window } from "../map/window.ts";
import type { RoadLine } from "./cover.ts";
import type { Shell as Walls } from "./houseLayout.ts";
import type { Dressed, Houses } from "./houses.ts";
import type { Models } from "./models.ts";
import { NEVER } from "../sim/messages.ts";
import type { Patch } from "../map/tiles.ts";
import type { Terrain } from "./terrain.ts";
import { ponds } from "./water.ts";

type P = [number, number];
/** Kinds of road that are always paved. Lanes and driveways here can be either. */
const PAVED = /^(motorway|trunk|primary|secondary|tertiary)/;
/** How far eaves reach past the walls, m: estimate. */
const OVERHANG = 0.5;

/** The long axis of an outline: centre, unit direction, half length and half width of its tightest box. */
export function longAxis(ring: P[]): { cx: number; cy: number; ux: number; uy: number; half: number; wide: number } {
  let best = { cx: 0, cy: 0, ux: 1, uy: 0, half: 0, wide: 0 }, least = Infinity;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) continue;
    let ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of ring) {
      const u = x * ux + y * uy, v = -x * uy + y * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area >= least) continue;
    least = area;
    const um = (u0 + u1) / 2, vm = (v0 + v1) / 2, cx = um * ux - vm * uy, cy = um * uy + vm * ux;
    let half = (u1 - u0) / 2, wide = (v1 - v0) / 2;
    if (wide > half) {
      [half, wide] = [wide, half];
      [ux, uy] = [-uy, ux];
    }
    best = { cx, cy, ux, uy, half, wide };
  }
  return best;
}

/** The part of a polygon on one side of the axis. */
function cut(ring: P[], d: (p: P) => number, sign: number): P[] {
  const out: P[] = [];
  ring.forEach((a, k) => {
    const b = ring[(k + 1) % ring.length], da = sign * d(a), db = sign * d(b);
    if (da >= 0) out.push(a);
    if (da >= 0 !== db >= 0) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  });
  return out;
}

const turn = (ring: P[]) => ring.reduce((s, a, k) => { const b = ring[(k + 1) % ring.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0);

/** One roof face: a polygon, counter-clockwise, with the height of each corner above the building's lowest ground. */
export interface Face {
  ring: P[];
  h: number[];
  rgb: number[];
}

/** Roof faces in local metres, measured if there's a roof for it, else a plain ridge along the outline. */
export function faces(b: Building, roof?: Roof): Face[] {
  if (roof) return roof.faces.map((f) => {
    const ring = f.c.map((i): P => [roof.xy[2 * i] / 100, roof.xy[2 * i + 1] / 100]), h = f.h.map((v) => v / 100);
    return turn(ring) < 0 ? { ring: ring.reverse(), h: h.reverse(), rgb: f.rgb } : { ring, h, rgb: f.rgb };
  });
  const ring = turn(b.ring) < 0 ? [...b.ring].reverse() : b.ring, ax = longAxis(ring);
  const side = (p: P) => -(p[0] - ax.cx) * ax.uy + (p[1] - ax.cy) * ax.ux;
  // Big buildings have nearly flat roofs; homes don't.
  const top = Math.max(2.6, b.ridge ?? b.height), rise = Math.min(top * 0.45, ax.wide * (b.area > 500 ? 0.06 : 0.42));
  return [1, -1].map((sign) => cut(ring, side, sign)).filter((r) => r.length > 2).map((r) => ({ ring: r, h: r.map((p) => top - rise * Math.min(1, Math.abs(side(p)) / Math.max(1, ax.wide))), rgb: b.rgb }));
}

/** Everything the graphics card needs for a list of buildings. */
interface Shell {
  pos: number[];
  /** Which building, and 0 wall, 1 roof, 2 trim. */
  id: number[];
  colour: number[];
  /** On walls: metres along, metres up from the ground there, wall length and height. */
  wall: number[];
}

/** Adds a building's walls and roof, and says where they are for the windows and doors to be fitted to. */
function addBuilding(o: Shell, k: number, b: Building, roof: Roof | undefined, half: number, zero: number): Walls {
  const shell: Walls = { base: b.floor - zero, walls: [], eaves: [], roof: [], area: b.area };
  const base = b.floor - zero, list = faces(b, roof);
  const put = (x: number, y: number, up: number, part: number, rgb: number[], w: number[]) => {
    o.pos.push(x - half, base + up, half - y);
    o.id.push(k, part);
    o.colour.push(...rgb);
    o.wall.push(...w);
  };
  const quad = (a: P, c: P, lowA: number, lowC: number, topA: number, topC: number, part: number, rgb: number[]) => {
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]), tall = Math.min(topA, topC);
    for (const [p, y, u] of [[a, lowA, 0], [c, lowC, len], [c, topC, len], [a, lowA, 0], [c, topC, len], [a, topA, 0]] as [P, number, number][]) put(p[0], p[1], y, part, rgb, [u, y, len, tall]);
  };
  const edges = new Map<string, { a: P; c: P; ha: number; hc: number; mate: boolean }>();
  const key = (p: P) => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)}`;
  for (const f of list) {
    const tri = THREE.ShapeUtils.triangulateShape(f.ring.map((p) => new THREE.Vector2(...p)), []);
    for (const t of tri) {
      const [p, q, r] = t.map((i) => f.ring[i]), flip = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) < 0;
      for (const i of flip ? [t[0], t[2], t[1]] : t) {
        put(f.ring[i][0], f.ring[i][1], f.h[i], 1, f.rgb, [0, 0, 0, 0]);
        shell.roof.push(f.ring[i][0] - half, base + f.h[i], half - f.ring[i][1]);
      }
    }
    f.ring.forEach((a, i) => {
      const j = (i + 1) % f.ring.length, c = f.ring[j], back = edges.get(`${key(c)};${key(a)}`);
      if (!back) return edges.set(`${key(a)};${key(c)}`, { a, c, ha: f.h[i], hc: f.h[j], mate: false });
      back.mate = true;
      // Two faces meet. If one is higher there, there's a bit of wall between them.
      const da = f.h[i] - back.hc, dc = f.h[j] - back.ha;
      if (Math.max(Math.abs(da), Math.abs(dc)) < 0.12) return;
      if (da + dc > 0) quad(a, c, back.hc, back.ha, f.h[i], f.h[j], 2, [0, 0, 0]);
      else quad(c, a, f.h[j], f.h[i], back.ha, back.hc, 2, [0, 0, 0]);
    });
  }
  // The rest of the edges are the rim. Walls stand back from it all round, meeting at the corners.
  const small = b.area < 25 ? 0.15 : OVERHANG, rim = [...edges.values()].filter((e) => !e.mate && Math.hypot(e.c[0] - e.a[0], e.c[1] - e.a[1]) > 0.03);
  const after = new Map(rim.map((e) => [key(e.a), e])), before = new Map(rim.map((e) => [key(e.c), e]));
  const way = (e: { a: P; c: P }): P => { const l = Math.hypot(e.c[0] - e.a[0], e.c[1] - e.a[1]); return [(e.c[0] - e.a[0]) / l, (e.c[1] - e.a[1]) / l]; };
  const corner = (p: P, one: P, two: P): P => {
    // Where the two walls' lines cross, `small` to the left (inside) of each edge.
    const turnBy = one[0] * two[1] - one[1] * two[0], x = -one[1] - two[1], y = one[0] + two[0], along = 1 + one[0] * two[0] + one[1] * two[1];
    if (along < 0.3) return [p[0] + small * (one[0] * -0.5 + two[0] * 0.5 - one[1]), p[1] + small * (one[1] * -0.5 + two[1] * 0.5 + one[0])];
    return Math.abs(turnBy) < 1e-6 ? [p[0] - one[1] * small, p[1] + one[0] * small] : [p[0] + (x * small) / along, p[1] + (y * small) / along];
  };
  for (const e of rim) {
    const t = 0.24, d = way(e), prev = before.get(key(e.a)), next = after.get(key(e.c));
    // The roof's edge board, the soffit under it, and the wall.
    quad(e.a, e.c, e.ha - t, e.hc - t, e.ha, e.hc, 2, [0, 0, 0]);
    const line = (a: P, c: P) => { const length = Math.hypot(c[0] - a[0], c[1] - a[1]); return { x: a[0] - half, z: half - a[1], dx: (c[0] - a[0]) / length, dz: (a[1] - c[1]) / length, length }; };
    if (Math.abs(e.ha - e.hc) < 0.12) shell.eaves.push({ ...line(e.a, e.c), y: base + (e.ha + e.hc) / 2 });
    const wa = corner(e.a, prev ? way(prev) : d, d), wc = corner(e.c, d, next ? way(next) : d);
    const soffit: [P, number][] = [[e.a, e.ha - t], [wa, e.ha - t], [wc, e.hc - t], [e.a, e.ha - t], [wc, e.hc - t], [e.c, e.hc - t]];
    for (const [p, y] of soffit) put(p[0], p[1], y, 2, [0, 0, 0], [0, 0, 0, 0]);
    if ((wc[0] - wa[0]) * d[0] + (wc[1] - wa[1]) * d[1] > 0.02) {
      const ta = Math.max(0.3, e.ha - t), tc = Math.max(0.3, e.hc - t), w = line(wa, wc);
      quad(wa, wc, -4, -4, ta, tc, 0, [0, 0, 0]);
      shell.walls.push({ ...w, tops: [[0, base + ta], [w.length, base + tc]] });
    }
  }
  return shell;
}

/** The buildings of one square of the map. Drawn when the camera comes near. */
interface Block {
  name: string;
  left: number;
  top: number;
  state: "new" | "loading" | "ready";
  retry: number;
  count: number;
  mesh: THREE.Mesh | null;
  water: THREE.Mesh | null;
  /** When each caught, and its tint: one pixel a building. */
  when: THREE.DataTexture | null;
  marks: THREE.DataTexture | null;
  /** The roofs the lidar gave, whole or as a plain shape. */
  roofs: Map<number, Roof>;
  list: Building[];
  shells: Walls[];
  roads: RoadLine[];
  /** What it's dressed in, once the Blender parts have loaded. */
  dressed: Dressed | null;
}

type Loader = (square: string) => Promise<{ buildings: Building[]; roofs: Roof[]; water: Pond[]; roads: Road[] }>;
type Clock = { uNow: { value: number }; uTime: { value: number } };

export class Buildings {
  readonly group = new THREE.Group();
  /** More are standing: shadows need another look. */
  onBuilt: () => void = () => {};
  /** Other windows, doors and decks are standing: shadows need another look, but the roads are the same. */
  onDressed: () => void = () => {};
  private readonly blocks: Block[] = [];
  private readonly side: number;
  private readonly half: number;
  private readonly load: Loader;
  private readonly terrain: Terrain;
  private readonly clock: Clock;
  /** How near the camera has to be for a square to be drawn, m. */
  private readonly reach: number;
  private readonly light: boolean;
  private houses: Houses | null = null;
  private tidy: Models["house"]["tidy"] | null = null;
  private busy = 0;
  private missing = 0;
  // The buildings in the fire window, in the simulation's order.
  private centers: [number, number, number][] = [];
  private slots: Slot[] = [];
  /** Where each square's buildings start in that order. */
  private readonly first = new Map<string, number>();
  private burning: Float32Array = new Float32Array(0);
  private tint: Uint8Array = new Uint8Array(0);

  constructor(meta: Meta, load: Loader, terrain: Terrain, clock: Clock, reach: number, light: boolean) {
    this.light = light;
    this.load = load;
    this.terrain = terrain;
    this.clock = clock;
    this.reach = reach;
    this.half = meta.size_m / 2;
    this.side = meta.square_m;
    const [west, south, east, north] = meta.whole;
    for (let y = 0; y * this.side < north - south; y++) for (let x = 0; x * this.side < east - west; x++) {
      this.blocks.push({ name: `${x}-${y}`, left: terrain.edge.west + x * this.side, top: terrain.edge.north + y * this.side, state: "new", retry: 0, count: 0, mesh: null, water: null, when: null, marks: null, roofs: new Map(), list: [], shells: [], roads: [], dressed: null });
    }
  }

  /** The fire window moved: these are its buildings now, in metres from its south-west corner. */
  setWindow(list: Building[], slots: Slot[], corner: Window) {
    this.slots = slots;
    this.centers = list.map((b) => {
      const ax = longAxis(b.ring);
      return [ax.cx + corner.x - this.half, this.half - ax.cy - corner.y, Math.hypot(ax.half, ax.wide) + 4];
    });
    this.first.clear();
    slots.forEach((s, i) => s.k || this.first.set(s.square, i));
    this.setBurning(new Float32Array(list.length).fill(NEVER));
    this.setMarks(new Uint8Array(4 * list.length));
  }

  private async ask(q: Block) {
    q.state = "loading";
    this.busy++;
    try {
      const { buildings, roofs, water, roads } = await this.load(q.name), n = Math.max(1, buildings.length);
      q.count = buildings.length;
      q.when = new THREE.DataTexture(new Float32Array(n).fill(NEVER), n, 1, THREE.RedFormat, THREE.FloatType);
      q.marks = new THREE.DataTexture(new Uint8Array(4 * n), n, 1, THREE.RGBAFormat);
      const o: Shell = { pos: [], id: [], colour: [], wall: [] }, by = (q.roofs = new Map(roofs.map((r) => [r.b, r])));
      q.list = buildings;
      q.roads = roads.map((r) => ({ line: r.line.map(([x, y]): [number, number] => [x - this.half, this.half - y]), width: r.width, paved: PAVED.test(r.kind) }));
      q.shells = buildings.map((b, k) => addBuilding(o, k, b, by.get(k), this.half, this.terrain.zero));
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(o.pos, 3));
      geo.setAttribute("aId", new THREE.Float32BufferAttribute(o.id, 2));
      geo.setAttribute("aColour", new THREE.BufferAttribute(new Uint8Array(o.colour), 3, true));
      geo.setAttribute("aWall", new THREE.Float32BufferAttribute(o.wall, 4));
      geo.computeVertexNormals();
      q.mesh = new THREE.Mesh(geo, this.material(q.when, q.marks));
      q.mesh.castShadow = q.mesh.receiveShadow = true;
      if (buildings.length) this.group.add(q.mesh);
      q.water = water.length ? ponds(water, this.half, this.terrain.zero, this.clock.uTime) : null;
      if (q.water) this.group.add(q.water);
      q.state = "ready";
      this.dress(q);
      this.show(q);
      this.onBuilt();
    } catch {
      q.state = "new";
      q.retry = performance.now() + 15000;
    } finally {
      this.busy--;
    }
  }

  private material(when: THREE.Texture, marks: THREE.Texture): THREE.Material {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide });
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uWhen: { value: when }, uMarks: { value: marks }, uNow: this.clock.uNow, uTime: this.clock.uTime, uSnow: this.terrain.uniforms.uSnow });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>
attribute vec2 aId;
attribute vec3 aColour;
attribute vec4 aWall;
uniform highp sampler2D uWhen;
uniform sampler2D uMarks;
uniform float uNow;
varying float vAge, vPart;
flat varying float vId;
varying vec4 vMark, vWall;
varying vec3 vRoofColour, vPos;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vAge = uNow - texelFetch(uWhen, ivec2(int(aId.x + 0.5), 0), 0).r;
vMark = texelFetch(uMarks, ivec2(int(aId.x + 0.5), 0), 0);
vPart = aId.y;
vId = aId.x;
vPos = position;
vWall = aWall;
vRoofColour = pow(aColour, vec3(2.2));`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
varying float vAge, vPart;
flat varying float vId;
varying vec4 vMark, vWall;
varying vec3 vRoofColour, vPos;
uniform float uTime, uSnow;
float dice(float k) { return fract(sin(vId * 12.9898 + k * 78.233) * 43758.5453); }`)
        .replace("#include <map_fragment>", `
bool isRoof = vPart > 0.5 && vPart < 1.5, isWall = vPart < 0.5;
float seen = length(vViewPosition), glass = 0.0;
// Wall colours, windows and doors are made up: logs, stained boards or stucco, a window every few metres on each floor.
float pickOne = dice(1.0);
vec3 wall = pickOne < 0.35 ? mix(vec3(0.24, 0.13, 0.07), vec3(0.36, 0.22, 0.12), dice(2.0)) : pickOne < 0.75 ? mix(vec3(0.2, 0.17, 0.14), vec3(0.42, 0.36, 0.28), dice(2.0)) : mix(vec3(0.5, 0.46, 0.4), vec3(0.3, 0.33, 0.33), dice(2.0));
vec3 trim = pickOne < 0.35 ? wall * 0.7 : mix(vec3(0.6, 0.58, 0.54), vec3(0.12, 0.1, 0.09), step(0.45, dice(3.0)));
vec3 paint = isRoof ? vRoofColour : isWall ? wall : trim;
if (isWall) {
  float close = 1.0 - smoothstep(60.0, 220.0, seen), up = vWall.y, along = vWall.x, wide = vWall.z;
  float board = fract(up / (pickOne < 0.35 ? 0.32 : 0.2));
  if (pickOne < 0.75) paint *= 1.0 - close * 0.45 * smoothstep(0.72, 1.0, board);
  vec2 soft = max(fwidth(vWall.xy), vec2(0.015));
  // Some homes have stone to waist height, all have a foundation, and corner boards.
  float stones = fract(sin(dot(floor(vec2(along / 0.42 + 0.5 * mod(floor(up / 0.24), 2.0), up / 0.24)), vec2(12.99, 78.23))) * 43758.5);
  if (dice(4.0) < 0.4 && up < 1.5) paint = mix(vec3(0.3, 0.26, 0.21), vec3(0.42, 0.38, 0.32), stones);
  if (up < 0.45) paint = mix(paint, vec3(0.3, 0.29, 0.27), 0.8);
  if (wide > 2.0 && min(along, wide - along) < 0.12) paint = mix(paint, trim, 0.8);
  // Openings fit whole between the ends of the wall and under the eave: a wide garage door on one long wall, else a row
  // of windows, with a door or a glass door here and there on the ground floor.
  float floors = max(1.0, floor((vWall.w - 0.25) / 2.75)), level = floor(up / 2.75), base = level * 2.75, wallDice = dice(floor(wide * 7.0));
  float garage = level < 0.5 && wide > 6.5 && wallDice < 0.3 ? 5.4 : 0.0, from = garage > 0.0 ? garage + 0.9 : 0.0;
  float count = wide - from > 1.7 && vWall.w > 2.3 ? max(1.0, floor((wide - from - 0.4) / 2.5)) : 0.0;
  if (up > 0.0 && garage > 0.0 && along > 0.6 && along < 0.6 + garage) {
    vec2 at = vec2(along - 0.6 - garage * 0.5, up - 1.3), size = vec2(garage * 0.5 - 0.15, 1.1), off = abs(at) - size;
    float door = (1.0 - smoothstep(0.0, soft.x, off.x)) * (1.0 - smoothstep(0.0, soft.y, off.y)), edge = (1.0 - smoothstep(0.12, 0.12 + soft.x, off.x)) * (1.0 - smoothstep(0.12, 0.12 + soft.y, off.y));
    float panel = close * smoothstep(0.9, 1.0, fract((up - 0.2) / 0.55));
    paint = mix(mix(paint, trim, edge), mix(vec3(0.42, 0.4, 0.37), wall * 0.8, step(0.5, dice(6.0))) * (1.0 - 0.4 * panel), door);
  } else if (up > 0.0 && count > 0.0 && level < floors && along > from) {
    float gap = (wide - from) / count, cell = floor((along - from) / gap), r = dice(9.0 + cell * 3.1 + level * 7.7 + floor(wide * 10.0));
    bool ground0 = level < 0.5, entry = ground0 && r < 0.13, patio = !entry && r < (ground0 ? 0.36 : 0.1);
    vec2 size = entry ? vec2(0.5, 1.05) : patio ? vec2(min(1.05, gap * 0.36), 1.03) : r < 0.7 ? vec2(min(0.85, gap * 0.34), 0.62) : vec2(0.45, 0.62);
    vec2 at = vec2((fract((along - from) / gap) - 0.5) * gap, up - base - (entry || patio ? 1.35 : 1.6)), off = abs(at) - size;
    float here = r < 0.93 ? 1.0 : 0.0;
    float frame = here * (1.0 - smoothstep(0.1, 0.1 + soft.x, off.x)) * (1.0 - smoothstep(0.1, 0.1 + soft.y, off.y));
    float hole = here * (1.0 - smoothstep(0.0, soft.x, off.x)) * (1.0 - smoothstep(0.0, soft.y, off.y));
    float bar = entry ? 0.0 : 1.0 - smoothstep(0.03, 0.03 + soft.x, abs(at.x));
    paint = mix(paint, trim, frame);
    paint = mix(paint, entry ? mix(vec3(0.16, 0.07, 0.05), vec3(0.08, 0.12, 0.15), dice(5.0)) : trim, hole);
    glass = entry ? 0.0 : hole * (1.0 - bar);
    // Glass is dark, with the sky in its upper part.
    paint = mix(paint, mix(vec3(0.03, 0.04, 0.05), vec3(0.16, 0.21, 0.27), smoothstep(-0.4, 1.0, at.y / size.y + 0.4 * (r - 0.5))), glass);
  }
  paint *= 1.0 - 0.45 * smoothstep(0.9, 0.0, vWall.w - up); // shade under the eaves
}
if (isRoof) {
  float close = 1.0 - smoothstep(50.0, 260.0, seen);
  float rows = fract(vPos.y / 0.16), chips = fract(sin(dot(floor(vPos * vec3(3.0, 6.0, 3.0)), vec3(12.99, 78.23, 37.7))) * 43758.5);
  paint *= 1.0 + close * (0.22 * (chips - 0.5) - 0.16 * smoothstep(0.75, 1.0, rows));
  paint = mix(paint, vec3(0.92, 0.94, 0.98), uSnow);
}
diffuseColor.rgb = mix(paint, vMark.rgb, vMark.a);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.028), smoothstep(300.0, 2400.0, vAge));
// The roof falls in over the hour or so a house burns.
if (vPart > 0.5 && vAge > 2700.0 && fract(sin(dot(floor(vPos.xz * 0.9), vec2(12.99, 78.23))) * 43758.5) < smoothstep(2700.0, 4500.0, vAge)) discard;`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(roughness, 0.12, glass);")
        .replace("#include <emissivemap_fragment>", `
if (vAge > 0.0) {
  float burn = smoothstep(0.0, 400.0, vAge) * (1.0 - smoothstep(3600.0, 5400.0, vAge));
  float flick = 0.7 + 0.3 * sin(uTime * 9.0 + vId * 7.0 + vPos.x + vPos.y * 2.0);
  totalEmissiveRadiance += vec3(1.0, 0.34, 0.06) * burn * flick * (isRoof ? 2.6 : 1.3 + 2.5 * glass);
}`);
    };
    mat.customProgramCacheKey = () => "building";
    return mat;
  }

  /** Swap drawn-on windows and doors for Blender's parts and surfaces, or back. `sky` is what the windows reflect. */
  detail(models: Models | null, sky: Record<string, { value: unknown }>) {
    if (this.houses) {
      this.group.remove(this.houses.group);
      for (const q of this.blocks) if (q.dressed) {
        this.houses.remove(q.dressed);
        q.dressed = null;
      }
    }
    this.tidy = models && models.house.tidy;
    this.houses = models && new models.house.Houses(models.house, { ...sky, uNow: this.clock.uNow, uTime: this.clock.uTime, uSnow: this.terrain.uniforms.uSnow }, (x, z) => this.terrain.heightAt(x, z), (x, z) => this.nearestRoad(x, z), this.light);
    if (this.houses) {
      this.houses.onBuilt = () => this.onDressed();
      this.group.add(this.houses.group);
    }
    for (const q of this.blocks) if (q.mesh) {
      (q.mesh.material as THREE.Material).dispose();
      q.mesh.material = this.material(q.when!, q.marks!);
      this.dress(q);
    }
    this.onBuilt();
  }
  /** What's drawn of the detailed homes, for scripts. */
  get drawn() {
    return this.houses?.drawn ?? null;
  }
  private dress(q: Block) {
    if (!this.houses || !q.mesh || !q.list.length) return;
    const middle = q.list.map((b): [number, number] => {
      const a = longAxis(b.ring);
      return [a.cx - this.half, this.half - a.cy];
    });
    q.dressed = this.houses.add({ list: q.list, shells: q.shells.map(this.tidy!), middle, when: q.when!, marks: q.marks! });
    this.houses.surface(q.mesh.material as THREE.Material, q.dressed);
  }
  /** Every road in the squares that have loaded. */
  *roads(): Iterable<RoadLine> {
    for (const q of this.blocks) yield* q.roads;
  }
  /** Finer ground arrived in a square: doors and decks there may stand differently. */
  again(where: Patch) {
    this.houses?.again(where);
  }
  /** The nearest bit of road within 90 m, which front doors and garages face. */
  private nearestRoad(x: number, z: number): [number, number] | null {
    let best: [number, number] | null = null, d = 90;
    for (const q of this.blocks) if (x > q.left - 90 && x < q.left + this.side + 90 && z > q.top - 90 && z < q.top + this.side + 90) for (const { line } of q.roads) for (const r of line) {
      const e = Math.hypot(r[0] - x, r[1] - z);
      if (e < d) [d, best] = [e, r];
    }
    return best;
  }

  /** Fetch squares as the camera nears them, and let go of the ones left behind. */
  /** Fetch the squares in reach, once they come into view. */
  update(p: THREE.Vector3) {
    const away = (q: Block) => Math.hypot(Math.max(q.left - p.x, 0, p.x - q.left - this.side), Math.max(q.top - p.z, 0, p.z - q.top - this.side));
    const want = this.blocks.filter((q) => q.state === "new" && performance.now() > q.retry && away(q) < this.reach && this.terrain.sees(q.left, q.top, this.side, p)).sort((a, b) => away(a) - away(b));
    this.missing = want.length;
    for (const q of want.slice(0, Math.max(0, 2 - this.busy))) void this.ask(q);
    this.houses?.update(p);
    for (const q of this.blocks) if (q.state === "ready" && away(q) > this.reach * 1.5) {
      if (q.dressed) this.houses!.remove(q.dressed);
      this.group.remove(q.mesh!);
      q.mesh!.geometry.dispose();
      (q.mesh!.material as THREE.Material).dispose();
      q.when!.dispose();
      q.marks!.dispose();
      if (q.water) {
        this.group.remove(q.water);
        q.water.geometry.dispose();
        (q.water.material as THREE.Material).dispose();
      }
      Object.assign(q, { mesh: null, water: null, when: null, marks: null, state: "new", list: [], shells: [], roads: [], dressed: null });
    }
  }
  get settled(): boolean {
    return this.busy === 0 && this.missing === 0 && !this.houses?.behind;
  }

  /** Pass one square its part of what's burning and tinted. Squares outside the fire window have none. */
  private show(q: Block) {
    if (!q.when || !q.marks) return;
    const at = this.first.get(q.name), when = q.when.image.data as Float32Array, marks = q.marks.image.data as Uint8Array;
    when.fill(NEVER);
    marks.fill(0);
    if (at !== undefined) {
      when.set(this.burning.subarray(at, at + q.count));
      marks.set(this.tint.subarray(4 * at, 4 * (at + q.count)));
    }
    q.when.needsUpdate = q.marks.needsUpdate = true;
  }

  /** When each building in the window caught fire. Extra values for tagged sheds and vehicles are ignored. */
  setBurning(at: Float32Array) {
    this.burning = at;
    this.blocks.forEach((q) => this.show(q));
    this.houses?.burn();
  }

  /** Tint buildings: [r, g, b, strength] per building in the window, 0..255. */
  setMarks(rgba: Uint8Array) {
    this.tint = rgba;
    this.blocks.forEach((q) => this.show(q));
    this.houses?.burn();
  }

  /** How a building's roof is known, in a few words. */
  roofFrom(k: number): string {
    const s = this.slots[k], r = this.blocks.find((q) => q.name === s?.square)?.roofs.get(s.k);
    if (!r) return "A guess";
    return `${r.simple ? "Plain shape fitted" : "Measured"}, within ${Math.max(1, Math.round(r.off * 39.37))} in`;
  }

  /** The building in the fire window at world x, z, or -1. */
  pick(x: number, z: number): number {
    let best = -1, bd = Infinity;
    this.centers.forEach(([cx, cz, r], k) => {
      const d = Math.hypot(cx - x, cz - z);
      if (d < r && d < bd) {
        bd = d;
        best = k;
      }
    });
    return best;
  }
  get count(): number {
    return this.centers.length;
  }
  center(k: number): [number, number] {
    return [this.centers[k][0], this.centers[k][1]];
  }
}
