// The Blender parts and surfaces on every building: siding, stone and roofing drawn on the measured walls and roofs, and
// windows, doors, decks and trim standing on them (houseLayout.ts decides where). All of it is a guess that fits what
// was measured. One set of parts serves the whole map: the graphics card draws each part many times in one go.
import * as THREE from "three";
import { NOISE_GLSL } from "./fireGlsl.ts";
import type { Building } from "../map/decode.ts";
import { joinWalls, layOut, type House, type Shell, type Wall } from "./houseLayout.ts";
import type { Models } from "./models.ts";
import { reaches, type Patch } from "../map/tiles.ts";

/** Stained and painted woods common on mountain homes, as light reflected. */
const WALLS = [[0.31, 0.165, 0.08], [0.235, 0.125, 0.065], [0.165, 0.11, 0.075], [0.29, 0.255, 0.215], [0.37, 0.31, 0.235], [0.2, 0.215, 0.165], [0.25, 0.095, 0.06], [0.33, 0.33, 0.31]];
const TRIMS = [[0.075, 0.06, 0.05], [0.62, 0.59, 0.53], [0.2, 0.115, 0.06]];
const DOORS = [[0.22, 0.11, 0.055], [0.1, 0.06, 0.04], [0.26, 0.07, 0.045], [0.07, 0.11, 0.12]];

const PATTERN = /* glsl */ `
uniform highp sampler2DArray uSurface;
vec3 lean = vec3(0.0);
/** One of the six surfaces on a face, at a point: how light it is. Leaves which way it leans in \`lean\`. */
float surfaceAt(int layer, vec3 at, vec3 n, float bump) {
  vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0), n) + vec3(1e-5, 0.0, 0.0)), b = cross(n, t);
  vec3 s = texture(uSurface, vec3(dot(at, t) * 0.5, -dot(at, b) * 0.5, float(layer))).rgb;
  vec2 l = s.gb * 2.0 - 1.0;
  lean = (t * l.x + b * l.y) * bump;
  return s.r * 2.0;
}`;

/** Laying out a home takes about half a millisecond, and hundreds can come into view at once. This much of a picture's time
 * goes on it, ms, nearest first; the rest wait for the next picture. */
const SPELL = 4;
/** How far a home and its decks reach from its middle, m. */
const REACH = 40;

const SHARED = ["position", "normal", "aKind"], UP = new THREE.Vector3(0, 1, 0);
const pick = (k: number, q: number) => ((Math.imul(k * 31 + q * 977 + 11, 2654435761) >>> 0) % 1000) / 1000;

/** A square's buildings as this file needs them. `shells` come from buildings.ts as it puts the walls up. */
export interface Homes {
  list: Building[];
  shells: Shell[];
  /** Middle of each in the world. */
  middle: [number, number][];
  /** When each caught fire and its tint, as buildings.ts keeps them. */
  when: THREE.DataTexture;
  marks: THREE.DataTexture;
}
export interface Dressed {
  homes: Homes;
  /** Surface, stone height and roofing; and wall colour: one pixel a building. */
  style: THREE.DataTexture;
  wall: THREE.DataTexture;
  colours: { trim: number[]; door: number[] }[];
  /** `old` once finer ground has arrived under it: it stays up until it's laid out again. */
  plans: Map<number, { old: boolean; house: House }>;
}
interface Stock {
  mesh: THREE.InstancedMesh;
  room: number;
  of: { q: Dressed; k: number }[];
}
const EXTRA = [["aTrim", 3], ["aDoor", 3], ["aWho", 1], ["aWhen", 1], ["aMark", 4]] as const;

export class Houses {
  readonly group = new THREE.Group();
  /** Different parts are standing: shadows need another look. */
  onBuilt: () => void = () => {};
  readonly drawn = { homes: 0, windowsOnly: 0, parts: 0, triangles: 0, draws: 0 };
  private readonly models: Models["house"];
  /** Sky, clock and snow, which every part's shader reads. */
  private readonly shared: Record<string, { value: unknown }>;
  private readonly ground: (x: number, z: number) => number;
  private readonly road: (x: number, z: number) => [number, number] | null;
  private readonly squares = new Set<Dressed>();
  private readonly stock = new Map<string, Stock>();
  private readonly mat: THREE.Material;
  /** How near a building has to be for all its parts, and for just windows, m. */
  private readonly full: number;
  private readonly some: number;
  /** Most homes with all their parts at once. */
  private readonly most: number;
  private readonly last = new THREE.Vector3(1e9, 0, 0);
  private stale = true;

  constructor(models: Models["house"], shared: Record<string, { value: unknown }>, ground: (x: number, z: number) => number, road: (x: number, z: number) => [number, number] | null, light: boolean) {
    this.models = models;
    this.shared = shared;
    this.ground = ground;
    this.road = road;
    this.full = light ? 130 : 260;
    this.some = light ? 700 : 1500;
    this.most = light ? 14 : 80;
    this.mat = this.material();
  }

  /** Choose what each building in a square is made of. */
  add(homes: Homes): Dressed {
    const n = Math.max(1, homes.list.length), style = new Float32Array(4 * n), wall = new Float32Array(4 * n);
    const colours = homes.list.map((b, i) => {
      const k = b.id, kind = pick(k, 1) < 0.34 ? 1 : pick(k, 1) < 0.72 ? 0 : 2; // logs, lap siding, board and batten
      const body = WALLS[kind === 1 ? (pick(k, 2) * 3) | 0 : (pick(k, 2) * WALLS.length) | 0], v = 0.88 + 0.24 * pick(k, 3);
      const blue = b.rgb[2] + b.rgb[1] - 2 * b.rgb[0];
      style.set([kind, 0.35, blue > 18 || pick(k, 5) < 0.18 ? 4 : 3, 0], 4 * i); // greenish and bluish roofs are most likely metal
      wall.set([...body.map((c) => c * v), 1], 4 * i);
      return { trim: TRIMS[kind === 1 ? (pick(k, 4) < 0.5 ? 0 : 2) : (pick(k, 4) * 3) | 0], door: DOORS[(pick(k, 6) * DOORS.length) | 0] };
    });
    const row = (d: Float32Array) => {
      const t = new THREE.DataTexture(d, n, 1, THREE.RGBAFormat, THREE.FloatType);
      t.needsUpdate = true;
      return t;
    };
    const q: Dressed = { homes, style: row(style), wall: row(wall), colours, plans: new Map() };
    this.squares.add(q);
    this.stale = true;
    return q;
  }
  remove(q: Dressed) {
    this.squares.delete(q);
    q.style.dispose();
    q.wall.dispose();
    this.stale = true;
  }

  /** Lay the homes in a square out again: finer ground has arrived there. */
  again(where: Patch) {
    for (const q of this.squares) for (const [k, plan] of q.plans) if (!plan.old && reaches(where, ...q.homes.middle[k], REACH)) this.stale = plan.old = true;
  }
  /** Some homes in view are still to be laid out: it goes on with every update. */
  get behind(): boolean {
    return this.late;
  }
  private late = false;

  /** The new surfaces, over a square's own wall and roof shader. */
  surface(mat: THREE.Material, q: Dressed): THREE.Material {
    const before = mat.onBeforeCompile;
    mat.customProgramCacheKey = () => "fine building";
    mat.onBeforeCompile = (s, r) => {
      before(s, r);
      Object.assign(s.uniforms, { uSurface: { value: this.models.surface }, uStyle: { value: q.style }, uWallC: { value: q.wall } });
    s.vertexShader = s.vertexShader.replace("void main() {", "varying vec3 vFace;\nvoid main() {").replace("#include <begin_vertex>", "#include <begin_vertex>\nvFace = normal;");
      s.fragmentShader = s.fragmentShader
        .replace("void main() {", `varying vec3 vFace;\nuniform highp sampler2D uStyle, uWallC;${PATTERN}${NOISE_GLSL}\nvoid main() {`)
        // Fire shows through a burning home in ragged patches that climb, with charred wood between them.
        .replace("burn * flick * (isRoof ?", "burn * flick * vec3(1.0, 0.8, 0.55) * (0.1 + 1.1 * smoothstep(0.42, 0.7, fbm(vec2(vPos.x + vPos.z, vPos.y - uTime * 1.6) * 0.5 + vId))) * (isRoof ?")
        .replace("diffuseColor.rgb = mix(paint, vMark.rgb, vMark.a);", `
  {
    ivec2 me = ivec2(int(vId + 0.5), 0);
    vec4 st = texelFetch(uStyle, me, 0);
    vec3 body = texelFetch(uWallC, me, 0).rgb, n = normalize(vFace);
    if (dot(n, cameraPosition - vPos) < 0.0) n = -n;
    glass = 0.0;
    if (isWall || vWall.z > 0.0 && abs(n.y) < 0.2 && vWall.w - vWall.y > 0.245) {
      if (vWall.y < st.y) {
        float l = st.y > 0.5 ? surfaceAt(5, vPos, n, 1.0) : 1.0;
        paint = st.y > 0.5 ? mix(vec3(0.3, 0.25, 0.2), vec3(0.29, 0.29, 0.28), smoothstep(0.7, 1.2, l)) * l : vec3(0.34, 0.33, 0.31);
      } else paint = body * surfaceAt(int(st.x + 0.5), vPos, n, 0.8);
    } else if (isRoof) {
      float l = surfaceAt(int(st.z + 0.5), vPos, n, st.z > 3.5 ? 0.9 : 0.7);
      paint = mix(vRoofColour * l, vec3(0.92, 0.94, 0.98), uSnow);
      lean *= 1.0 - 0.7 * uSnow;
    } else paint = body * 0.62; // fascia and soffit
  }
  diffuseColor.rgb = mix(paint, vMark.rgb, vMark.a);`)
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(lean, 0.0)).xyz);");
    };
    return mat;
  }

  private material(): THREE.Material {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide });
    mat.customProgramCacheKey = () => "house parts";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.shared, { uSurface: { value: this.models.surface } });
    s.vertexShader = s.vertexShader
        .replace("#include <common>", `#include <common>
  attribute vec2 aKind;
  attribute vec3 aTrim, aDoor;
  attribute float aWho, aWhen;
  attribute vec4 aMark;
  uniform float uNow;
  flat varying float vKind, vWho;
  varying float vSky, vAge;
  varying vec3 vPaint, vAt, vOwn, vFace;
  varying vec4 vMark;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
  vKind = aKind.x;
  vSky = aKind.y;
  vWho = aWho;
  vOwn = position;
  vFace = mat3(instanceMatrix) * normal;
  vPaint = aKind.x < 0.5 ? aTrim : aDoor;
  vAt = (instanceMatrix * vec4(position, 1.0)).xyz;
  vAge = uNow - aWhen;
  vMark = aMark;`);
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>
  flat varying float vKind, vWho;
  varying float vSky, vAge;
  varying vec3 vPaint, vAt, vOwn, vFace;
  varying vec4 vMark;
  uniform vec3 uTop, uHorizon;
  uniform float uNight, uTime, uSnow;
  float roll(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }${PATTERN}`)
        .replace("#include <map_fragment>", `
  int kind = int(vKind + 0.5);
  bool pane = kind == 2;
  vec3 facing = normalize(vFace);
  if (dot(facing, cameraPosition - vAt) < 0.0) facing = -facing;
  vec3 paint = vPaint;
  if (kind == 2) paint = vec3(0.012, 0.014, 0.016);
  else if (kind == 3) paint = vec3(0.03);
  else if (kind == 4) paint = vec3(0.3, 0.215, 0.145) * (0.8 + 0.4 * roll(vec3(floor(vOwn.z / 0.15), vWho, 3.0))) * (0.92 + 0.16 * roll(floor(vAt * vec3(9.0, 9.0, 9.0))));
  else if (kind == 5) { float l = surfaceAt(5, vAt, facing, 1.0); paint = mix(vec3(0.3, 0.25, 0.2), vec3(0.29, 0.29, 0.28), smoothstep(0.7, 1.2, l)) * l; }
  else if (kind == 6) paint = vec3(0.36, 0.35, 0.33);
  else if (kind == 8) paint = vec3(0.235, 0.14, 0.08);
  float sees = mix(0.35, 1.0, vSky);
  if (!pane && facing.y > 0.7) paint = mix(paint, vec3(0.9, 0.93, 0.97), uSnow * 0.9);
  diffuseColor.rgb = mix(paint * sees, vMark.rgb, vMark.a * (pane ? 0.0 : 1.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.028), smoothstep(300.0, 2400.0, vAge));
  if (vAge > 2700.0 && roll(floor(vAt * 1.3)) < smoothstep(2700.0, 4500.0, vAge)) discard;`)
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = pane ? 0.08 : kind == 3 ? 0.45 : roughness;")
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(lean, 0.0)).xyz);")
        .replace("#include <emissivemap_fragment>", `
  if (pane) {
    // Glass: the sky or hillside it reflects, over a dim room with a blind partway down in some.
    vec3 look = normalize(vAt - cameraPosition), back = reflect(look, facing);
    float glance = 0.1 + 0.9 * pow(1.0 - abs(dot(look, facing)), 5.0);
    vec3 up = mix(uHorizon, uTop, 1.0 - exp(-max(back.y, 0.0) * 4.5)), hill = uHorizon * vec3(0.2, 0.19, 0.13);
    vec3 mirrored = mix(hill, up, smoothstep(0.02, 0.2, back.y + 0.05 * sin(vAt.x * 0.9 + vAt.z * 1.3)));
    float room = roll(vec3(floor(vAt.y / 2.7), vWho, floor((vAt.x + vAt.z) / 3.0)));
    float blind = step(1.45 - 1.1 * room, vOwn.y) * step(0.45, room);
    vec3 inside = (mix(vec3(0.022, 0.02, 0.017), vec3(0.2, 0.185, 0.155), blind) * (1.0 - 0.9 * uNight)) * max(0.15, uHorizon.g) + uNight * step(0.5, room) * vec3(1.0, 0.56, 0.2) * (0.55 + 0.4 * blind);
    totalEmissiveRadiance += (mirrored * glance * 1.1 + inside * (1.0 - glance)) * (1.0 - smoothstep(200.0, 900.0, vAge)) * mix(0.6, 1.0, vSky);
  }
  if (vAge > 0.0) {
    float burn = smoothstep(0.0, 400.0, vAge) * (1.0 - smoothstep(3600.0, 5400.0, vAge));
    totalEmissiveRadiance += vec3(1.0, 0.34, 0.06) * burn * (0.7 + 0.3 * sin(uTime * 9.0 + vWho * 7.0 + vAt.x)) * (pane ? 3.8 : 1.0);
  }`);
    };
    return mat;
  }

  /** Room for this many of a part. */
  private ask(name: string, count: number): Stock {
    const old = this.stock.get(name);
    if (old && old.room >= count) return old;
    const shape = this.models.parts.get(name);
    if (!shape) throw new Error(`${name} isn't in the model file`);
    const room = Math.ceil(count * 1.4) + 16, g = new THREE.BufferGeometry();
    g.index = shape.index;
    for (const a of SHARED) g.setAttribute(a, shape.getAttribute(a));
    for (const [a, n] of EXTRA) g.setAttribute(a, new THREE.InstancedBufferAttribute(new Float32Array(n * room), n));
    const mesh = new THREE.InstancedMesh(g, this.mat, room);
    mesh.frustumCulled = false;
    mesh.castShadow = !name.startsWith("far-");
    mesh.receiveShadow = true;
    if (old) {
      this.group.remove(old.mesh);
      for (const a of SHARED) old.mesh.geometry.deleteAttribute(a); // the shape itself lives on
      old.mesh.geometry.setIndex(null);
      old.mesh.geometry.dispose();
      old.mesh.dispose();
    }
    this.group.add(mesh);
    const s = { mesh, room, of: [] };
    this.stock.set(name, s);
    return s;
  }

  /** Call every frame. */
  update(eye: THREE.Vector3) {
    if (!this.stale && !this.late && this.last.distanceTo(eye) < 20) return;
    this.stale = this.late = false;
    const from = performance.now();
    this.last.copy(eye);
    const near: { q: Dressed; k: number; d: number }[] = [];
    for (const q of this.squares) q.homes.middle.forEach(([x, z], k) => {
      const flat = Math.hypot(x - eye.x, z - eye.z);
      if (flat > this.some || !q.homes.shells[k]) return;
      const d = Math.hypot(flat, Math.max(0, eye.y - q.homes.shells[k].base));
      if (d < this.some) near.push({ q, k, d });
    });
    near.sort((a, b) => a.d - b.d);
    const lists = new Map<string, { p: House["parts"][number]; q: Dressed; k: number }[]>(), c = this.drawn;
    Object.assign(c, { homes: 0, windowsOnly: 0, parts: 0, triangles: 0, draws: 0 });
    near.forEach(({ q, k, d }, i) => {
      const whole = d < this.full && i < this.most;
      let plan = q.plans.get(k);
      if (!plan || plan.old) {
        if (performance.now() - from > SPELL) {
          this.late = true;
          if (!plan) return;
        }
      }
      if (!plan || (plan.old && !this.late)) {
        const [x, z] = q.homes.middle[k];
        plan = { old: false, house: layOut(q.homes.shells[k], q.homes.list[k].id, this.ground, this.road(x, z)) };
        q.plans.set(k, plan);
        (q.style.image.data as Float32Array)[4 * k + 1] = plan.house.stone;
        q.style.needsUpdate = true;
      }
      c[whole ? "homes" : "windowsOnly"]++;
      for (const p of plan.house.parts) {
        const name = whole ? p.part : `far-${p.part}`;
        if (whole || this.models.parts.has(name)) (lists.get(name) ?? lists.set(name, []).get(name)!).push({ p, q, k });
      }
    });
    for (const s of this.stock.values()) s.mesh.count = 0;
    const m = new THREE.Matrix4(), turn = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3();
    for (const [name, of] of lists) {
      const s = this.ask(name, of.length), g = s.mesh.geometry, [trim, door, who] = ["aTrim", "aDoor", "aWho"].map((a) => g.getAttribute(a) as THREE.BufferAttribute);
      s.of = of;
      of.forEach(({ p, q, k }, i) => {
        s.mesh.setMatrixAt(i, m.compose(at.set(p.x, p.y, p.z), turn.setFromAxisAngle(UP, p.turn), size.set(p.sx, p.sy, p.sz)));
        trim.setXYZ(i, ...(q.colours[k].trim as [number, number, number]));
        door.setXYZ(i, ...(q.colours[k].door as [number, number, number]));
        who.setX(i, q.homes.list[k].id % 4096); // only a seed for the shader's dice
      });
      s.mesh.count = of.length;
      s.mesh.instanceMatrix.needsUpdate = trim.needsUpdate = door.needsUpdate = who.needsUpdate = true;
      c.parts += of.length;
      c.draws++;
      c.triangles += (of.length * (g.index ?? g.getAttribute("position")).count) / 3;
    }
    this.burn();
    if (!this.late) this.onBuilt();
  }

  /** Pass each part when its building caught fire, and its tint. */
  burn() {
    for (const s of this.stock.values()) {
      if (!s.mesh.count) continue;
      const [when, mark] = ["aWhen", "aMark"].map((a) => s.mesh.geometry.getAttribute(a) as THREE.BufferAttribute);
      s.of.forEach(({ q, k }, i) => {
        const tint = q.homes.marks.image.data as Uint8Array;
        when.setX(i, (q.homes.when.image.data as Float32Array)[k]);
        mark.setXYZW(i, tint[4 * k] / 255, tint[4 * k + 1] / 255, tint[4 * k + 2] / 255, tint[4 * k + 3] / 255);
      });
      when.needsUpdate = mark.needsUpdate = true;
    }
  }
}

/** Join up the short pieces of wall and eave a measured roof leaves. */
export function tidy(s: Shell): Shell {
  const eaves = joinWalls(s.eaves.map((e): Wall => ({ ...e, tops: [[0, e.y], [e.length, e.y]] })));
  return { ...s, walls: joinWalls(s.walls), eaves: eaves.map((e) => ({ x: e.x, z: e.z, dx: e.dx, dz: e.dz, length: e.length, y: e.tops[0][1] })) };
}
