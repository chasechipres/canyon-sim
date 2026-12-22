// Dresses every measured building with the parts and surfaces made in Blender: siding, stone and roofing on the walls
// and roofs that are already there, and windows, doors, decks and trim standing on them (layout.ts decides where).
// One set of parts serves the whole map: the graphics card draws each part many times in one go.
import * as THREE from "three";
import type { FirstLook } from "../map/load.ts";
import { longAxis } from "../scene/buildings.ts";
import type { View } from "../scene/view.ts";
import { shapes, type Pictures } from "./assets.ts";
import { joinWalls, layOut, type House, type Shell, type Wall } from "./layout.ts";

const SURFACE = 512, LAYERS = 6;
/** Stained and painted woods common on mountain homes, as light reflected. The app doesn't know real colours. */
const WALLS = [[0.31, 0.165, 0.08], [0.235, 0.125, 0.065], [0.165, 0.11, 0.075], [0.29, 0.255, 0.215], [0.37, 0.31, 0.235], [0.2, 0.215, 0.165], [0.25, 0.095, 0.06], [0.33, 0.33, 0.31]];
const TRIMS = [[0.075, 0.06, 0.05], [0.62, 0.59, 0.53], [0.2, 0.115, 0.06]];
const DOORS = [[0.22, 0.11, 0.055], [0.1, 0.06, 0.04], [0.26, 0.07, 0.045], [0.07, 0.11, 0.12]];

async function surfaces(from: Pictures): Promise<THREE.DataArrayTexture> {
  const img = (await from.picture("surfaces.webp")) as (ImageBitmap & { raw?: Uint8Array });
  let px = img.raw;
  if (!px) {
    const c = document.createElement("canvas");
    [c.width, c.height] = [SURFACE, SURFACE * LAYERS];
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    px = new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer);
  }
  const t = new THREE.DataArrayTexture(px as never, SURFACE, SURFACE, LAYERS);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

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

interface Inner {
  mesh: THREE.Mesh;
  when: THREE.DataTexture;
  marks: THREE.DataTexture;
}

export async function blenderHouses(view: View, first: FirstLook, light: boolean, from: Pictures) {
  const [set, surface] = await Promise.all([shapes(from, "house.glb"), surfaces(from)]);
  const list = first.features.buildings, inner = view.buildings as unknown as Inner, S = first.meta.size_m, half = S / 2;
  const sky = (view as unknown as { sky: { uniforms: Record<string, { value: unknown }> } }).sky.uniforms, fire = (view as unknown as { fire: { uniforms: Record<string, { value: unknown }> } }).fire.uniforms;
  const zero = view.terrain.zero;
  /** How near a building has to be for all its parts, and for just windows, m. */
  const FULL = light ? 130 : 260, SOME = light ? 700 : 1500;

  // What each building is made of: surface, stone height, roofing; and its colours.
  const pick = (k: number, q: number) => ((Math.imul(k * 31 + q * 977 + 11, 2654435761) >>> 0) % 1000) / 1000;
  const style = new Float32Array(4 * list.length), wallC = new Float32Array(4 * list.length);
  const colours = list.map((b, k) => {
    const kind = pick(k, 1) < 0.34 ? 1 : pick(k, 1) < 0.72 ? 0 : 2; // logs, lap siding, board and batten
    const wall = WALLS[kind === 1 ? (pick(k, 2) * 3) | 0 : (pick(k, 2) * WALLS.length) | 0], v = 0.88 + 0.24 * pick(k, 3);
    const blue = b.rgb[2] + b.rgb[1] - 2 * b.rgb[0];
    style.set([kind, 0.35, blue > 18 || pick(k, 5) < 0.18 ? 4 : 3, 0], 4 * k); // greenish and bluish roofs are most likely metal
    wallC.set([...wall.map((c) => c * v), 1], 4 * k);
    return { trim: TRIMS[kind === 1 ? (pick(k, 4) < 0.5 ? 0 : 2) : (pick(k, 4) * 3) | 0], door: DOORS[(pick(k, 6) * DOORS.length) | 0] };
  });
  const row = (d: Float32Array) => {
    const t = new THREE.DataTexture(d, list.length, 1, THREE.RGBAFormat, THREE.FloatType);
    t.needsUpdate = true;
    return t;
  };
  const uStyle = row(style), uWallC = row(wallC);

  // ---- walls and roofs: today's mesh, new surfaces
  const oldMat = inner.mesh.material as THREE.MeshStandardMaterial, mat = oldMat.clone();
  mat.customProgramCacheKey = () => "blender house";
  mat.onBeforeCompile = (s, r) => {
    oldMat.onBeforeCompile(s, r);
    Object.assign(s.uniforms, { uSurface: { value: surface }, uStyle: { value: uStyle }, uWallC: { value: uWallC } });
    // The face's own direction, straight from the mesh: working it out per pixel is too rough this far from the origin.
    s.vertexShader = s.vertexShader.replace("void main() {", "varying vec3 vFace;\nvoid main() {").replace("#include <begin_vertex>", "#include <begin_vertex>\nvFace = normal;");
    s.fragmentShader = s.fragmentShader
      .replace("void main() {", `varying vec3 vFace;\nuniform highp sampler2D uStyle, uWallC;${PATTERN}\nvoid main() {`)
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

  // ---- parts
  const partMat = new THREE.MeshStandardMaterial({ roughness: 0.8, side: THREE.DoubleSide });
  partMat.customProgramCacheKey = () => "blender parts";
  partMat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uSurface: { value: surface }, uWhen: { value: inner.when }, uMarks: { value: inner.marks }, uNow: fire.uNow, uTime: fire.uTime, uTop: sky.uTop, uHorizon: sky.uHorizon, uNight: sky.uNight, uSnow: view.terrain.uniforms.uSnow });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>
attribute vec2 _kind;
attribute vec3 aTrim, aDoor;
attribute float aWho;
uniform highp sampler2D uWhen;
uniform sampler2D uMarks;
uniform float uNow;
flat varying float vKind, vWho;
varying float vSky, vAge;
varying vec3 vPaint, vAt, vOwn, vFace;
varying vec4 vMark;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vKind = _kind.x;
vSky = _kind.y;
vWho = aWho;
vOwn = position;
vFace = mat3(instanceMatrix) * normal;
vPaint = _kind.x < 0.5 ? aTrim : aDoor;
vAt = (instanceMatrix * vec4(position, 1.0)).xyz;
vAge = uNow - texelFetch(uWhen, ivec2(int(aWho + 0.5), 0), 0).r;
vMark = texelFetch(uMarks, ivec2(int(aWho + 0.5), 0), 0);`);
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
  const group = new THREE.Group();
  group.visible = false;
  (view as unknown as { scene: THREE.Scene }).scene.add(group);
  interface Stock {
    mesh: THREE.InstancedMesh;
    room: number;
    shape: THREE.BufferGeometry;
  }
  const stock = new Map<string, Stock>();
  const ask = (name: string, count: number): THREE.InstancedMesh => {
    const old = stock.get(name);
    if (old && old.room >= count) return old.mesh;
    const shape = set.get(name);
    if (!shape) throw new Error(`${name} isn't in the model file`);
    const room = Math.ceil(count * 1.4) + 16, g = new THREE.BufferGeometry();
    g.index = shape.index;
    for (const a of ["position", "normal", "_kind"]) g.setAttribute(a, shape.getAttribute(a));
    for (const [a, n] of [["aTrim", 3], ["aDoor", 3], ["aWho", 1]] as const) g.setAttribute(a, new THREE.InstancedBufferAttribute(new Float32Array(n * room), n));
    const mesh = new THREE.InstancedMesh(g, partMat, room);
    mesh.frustumCulled = false;
    mesh.castShadow = !name.startsWith("far-");
    mesh.receiveShadow = true;
    if (old) {
      group.remove(old.mesh);
      old.mesh.dispose();
    }
    group.add(mesh);
    stock.set(name, { mesh, room, shape });
    return mesh;
  };

  // ---- where they go
  let read = new Map<number, Shell>(), readFrom: THREE.BufferGeometry | null = null;
  const plans = new Map<number, { near: boolean; house: House }>();
  /** Read each building's walls, eaves and roof back out of the mesh on the map. */
  const shells = () => {
    const g = inner.mesh.geometry;
    if (readFrom === g) return;
    readFrom = g;
    plans.clear();
    read = new Map();
    const p = g.getAttribute("position").array as Float32Array, id = g.getAttribute("aId").array as Float32Array, w = g.getAttribute("aWall").array as Float32Array;
    const raw = new Map<number, Shell>();
    for (let v = 0; v < id.length / 2; ) {
      const k = id[2 * v], part = id[2 * v + 1];
      let s = raw.get(k);
      if (!s) raw.set(k, (s = { base: list[k].floor - zero, walls: [], eaves: [], roof: [], area: list[k].area }));
      if (part === 1) {
        for (let q = 0; q < 9; q++) s.roof.push(p[3 * v + q]);
        v += 3;
        continue;
      }
      const long = w[4 * v + 2], ax = p[3 * v], az = p[3 * v + 2], cx = p[3 * v + 3], cz = p[3 * v + 5], topC = p[3 * v + 7], topA = p[3 * (v + 5) + 1];
      if (long > 0.02) {
        const one = { x: ax, z: az, dx: (cx - ax) / long, dz: (cz - az) / long, length: long };
        if (part === 0) s.walls.push({ ...one, tops: [[0, topA], [long, topC]] });
        else if (Math.abs(topA - p[3 * v + 1] - 0.24) < 0.005 && Math.abs(topA - topC) < 0.12) s.eaves.push({ ...one, y: (topA + topC) / 2 });
      }
      v += 6;
    }
    for (const [k, s] of raw) {
      s.walls = joinWalls(s.walls);
      s.eaves = joinWalls(s.eaves.map((e): Wall => ({ ...e, tops: [[0, e.y], [e.length, e.y]] }))).map((e) => ({ x: e.x, z: e.z, dx: e.dx, dz: e.dz, length: e.length, y: e.tops[0][1] }));
      read.set(k, s);
    }
  };
  const roads = first.features.roads.flatMap((r) => r.line.map(([x, y]): [number, number] => [x - half, half - y]));
  const nearestRoad = (x: number, z: number): [number, number] | null => {
    let best: [number, number] | null = null, d = 90;
    for (const r of roads) {
      const e = Math.hypot(r[0] - x, r[1] - z);
      if (e < d) [d, best] = [e, r];
    }
    return best;
  };
  const middle = list.map((b): [number, number] => {
    const a = longAxis(b.ring);
    return [a.cx - half, half - a.cy];
  });

  let on = false;
  const last = new THREE.Vector3(1e9, 0, 0), counts = { homes: 0, windowsOnly: 0, parts: 0, triangles: 0, draws: 0 };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const arrange = (eye: THREE.Vector3) => {
    shells();
    const lists = new Map<string, { p: House["parts"][number]; k: number }[]>();
    Object.assign(counts, { homes: 0, windowsOnly: 0, parts: 0, triangles: 0, draws: 0 });
    middle.forEach(([x, z], k) => {
      const d = Math.hypot(x - eye.x, z - eye.z, Math.max(0, eye.y - view.terrain.heightAt(x, z))), near = d < FULL, shell = read.get(k);
      if (d > SOME || !shell) return;
      let plan = plans.get(k);
      if (!plan || (near && !plan.near)) {
        plan = { near, house: layOut(shell, k, (a, b) => view.terrain.heightAt(a, b), nearestRoad(x, z)) };
        plans.set(k, plan);
        style[4 * k + 1] = plan.house.stone;
        uStyle.needsUpdate = true;
      }
      counts[near ? "homes" : "windowsOnly"]++;
      for (const p of plan.house.parts) {
        const name = near ? p.part : `far-${p.part}`;
        if (near || set.has(name)) (lists.get(name) ?? lists.set(name, []).get(name)!).push({ p, k });
      }
    });
    for (const s of stock.values()) s.mesh.count = 0;
    for (const [name, of] of lists) {
      const mesh = ask(name, of.length), g = mesh.geometry, [trim, door, who] = ["aTrim", "aDoor", "aWho"].map((a) => g.getAttribute(a) as THREE.BufferAttribute);
      of.forEach(({ p, k }, i) => {
        m.compose(new THREE.Vector3(p.x, p.y, p.z), q.setFromAxisAngle(up, p.turn), new THREE.Vector3(p.sx, p.sy, p.sz));
        mesh.setMatrixAt(i, m);
        trim.setXYZ(i, ...(colours[k].trim as [number, number, number]));
        door.setXYZ(i, ...(colours[k].door as [number, number, number]));
        who.setX(i, k);
      });
      mesh.count = of.length;
      mesh.instanceMatrix.needsUpdate = trim.needsUpdate = door.needsUpdate = who.needsUpdate = true;
      counts.parts += of.length;
      counts.draws++;
      counts.triangles += (of.length * (g.index ? g.index.count : g.getAttribute("position").count)) / 3;
    }
  };
  return {
    show: (yes: boolean) => {
      on = yes;
      group.visible = yes;
      inner.mesh.material = yes ? mat : oldMat;
      last.set(1e9, 0, 0);
    },
    /** Call every frame. */
    update: (eye: THREE.Vector3) => {
      if (!on || (last.distanceTo(eye) < 20 && readFrom === inner.mesh.geometry)) return;
      last.copy(eye);
      arrange(eye);
    },
    /** Lay every home out again, for when finer ground has arrived. */
    again: () => {
      plans.clear();
      last.set(1e9, 0, 0);
    },
    count: () => ({ ...counts }),
  };
}
