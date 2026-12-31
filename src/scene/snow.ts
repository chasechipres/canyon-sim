// Snow on the ground and on the roads. It drifts with the wind, thins out where it's steep or blown, and lets dark brush
// through. Roads are plowed but white: packed snow with fine grooves and treads. The Timberline district, also in Summit County,
// says its unpaved roads "remain snow covered for the duration of winter" (timberlinessdut.gov). Only the interstate and US 40 are
// down to wet asphalt. Where the snow lies is the weather's; its shapes and the grooves are by eye.
import * as THREE from "three";
import { reaches, type Patch } from "../map/tiles.ts";
import type { RoadLine } from "./cover.ts";
import { goOn } from "./share.ts";

/** Metres from the middle of a road that the picture of them tells apart, close by. */
const RANGE = 9;
/** Widest road it can hold, m from the middle to the edge. */
const WIDEST = 16;
/** Narrower than this is a path, and isn't plowed, m. */
const PATH = 3;

/** How far off the plowed banks have a shape of their own (banks.ts), m. */
export const BANKS = { phone: 75, computer: 140 };
/** Roads this wide that are paved for certain are plowed down to the asphalt: the interstate and US 40, m. */
export const CLEAR = 16;
/** How much snow lies on a road for wheels to throw, 0 to 1, when so much of the country is covered: as `snowed` below draws it. */
export const onRoad = (cover: number, paved: boolean, width: number) => (paved && width >= CLEAR ? 0 : THREE.MathUtils.smoothstep(cover, 0.25, 0.6));

/** Milliseconds an update may work on the picture of the roads for, a quarter of a picture's time at 60 a second, and after how many roads it looks at the clock. */
const SPELL = 4, SOME = 32;

/** How far it is to the middle of the nearest road, on which side, and how wide that is, as a picture around the camera.
 * Worked out while there's snow, and now and then: it reaches further than the car goes in some seconds. */
export class Lanes {
  readonly uniforms: { uLanes: { value: THREE.DataTexture | null }; uLanesAt: { value: THREE.Vector4 } } = { uLanes: { value: null }, uLanesAt: { value: new THREE.Vector4(1e9, 0, 1, RANGE) } };
  private stale = true;
  private readonly px: number;
  /** The next picture, while it's being worked out: seen from high up, there are thousands of roads in it. */
  private job: Generator<void> | null = null;
  private spare: Uint8Array | null = null;
  constructor(px: number) {
    this.px = px;
  }
  /** More roads have loaded, in a square or anywhere. */
  again(where?: Patch) {
    const at = this.uniforms.uLanesAt.value;
    this.stale ||= !where || reaches(where, at.x, at.y, 1.5 * at.z);
  }
  /** @param up how high the eye is over the ground, m: from higher up it takes in more */
  update(eye: { x: number; z: number }, up: number, roads: Iterable<RoadLine>) {
    const at = this.uniforms.uLanesAt.value, half = 256 * 2 ** Math.min(5, Math.max(0, Math.ceil(Math.log2(Math.max(up, 1) / 130))));
    if (!this.job) {
      if (!this.stale && half === at.z && Math.hypot(eye.x - at.x, eye.z - at.y) < half * 0.2) return;
      this.stale = false;
      this.job = this.work({ x: eye.x, z: eye.z }, half, roads);
    }
    if (goOn(this.job, SPELL)) this.job = null;
  }
  /** The picture is still being worked out: it goes on with every update. */
  get behind(): boolean {
    return !!this.job;
  }
  private *work(eye: { x: number; z: number }, half: number, roads: Iterable<RoadLine>): Generator<void> {
    const at = this.uniforms.uLanesAt.value, { px } = this, to = (this.spare ??= new Uint8Array(4 * px * px));
    const size = (2 * half) / px, x0 = Math.round(eye.x / size) * size - half, z0 = Math.round(eye.z / size) * size - half, range = Math.max(RANGE, 5 * size);
    to.fill(0);
    // A road comes in pieces, drawn either way. Turned to follow on from each other, their left stays left.
    const ends = new Map<string, "from" | "to">(), key = ([x, z]: [number, number]) => `${x.toFixed(1)} ${z.toFixed(1)}`;
    let n = 0;
    for (const { line, width, paved } of roads) {
      if (width < PATH) continue;
      if (++n % SOME === 0) yield;
      const a0 = key(line[0]), b0 = key(line[line.length - 1]), turn = ends.get(a0) === "from" || ends.get(b0) === "to" ? -1 : 1;
      ends.set(turn > 0 ? a0 : b0, "from").set(turn > 0 ? b0 : a0, "to");
      const wide = Math.round((255 * Math.min(WIDEST, width / 2)) / WIDEST), clear = paved && width >= CLEAR ? 255 : 0;
      for (let k = 0; k + 1 < line.length; k++) {
        const ax = line[k][0] - x0, az = line[k][1] - z0, dx = line[k + 1][0] - x0 - ax, dz = line[k + 1][1] - z0 - az, long = dx * dx + dz * dz || 1;
        if (Math.max(ax, ax + dx) < -range || Math.min(ax, ax + dx) > 2 * half + range) continue;
        const from = Math.max(0, Math.floor((Math.min(az, az + dz) - range) / size)), last = Math.min(px - 1, Math.ceil((Math.max(az, az + dz) + range) / size));
        for (let j = from; j <= last; j++) {
          // The bit of it that can be near this row, and so which spots to look at.
          const z = (j + 0.5) * size, a = dz ? (z - range - az) / dz : 0, b = dz ? (z + range - az) / dz : 1, t0 = Math.min(1, Math.max(0, Math.min(a, b))), t1 = Math.max(0, Math.min(1, Math.max(a, b)));
          const west = ax + Math.min(t0 * dx, t1 * dx) - range, east = ax + Math.max(t0 * dx, t1 * dx) + range, end = Math.min(px - 1, Math.ceil(east / size));
          for (let i = Math.max(0, Math.floor(west / size)); i <= end; i++) {
            const x = (i + 0.5) * size, on = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / long)), ex = ax + on * dx - x, ez = az + on * dz - z, square = ex * ex + ez * ez;
            if (square >= range * range) continue;
            const off = Math.sqrt(square) / range, o = 4 * (j * px + i); // Math.hypot would take several times as long
            if ((1 - off) * 255 <= to[o]) continue; // another road is nearer
            to[o] = Math.round((1 - off) * 255);
            to[o + 1] = Math.round(127.5 * (1 + ((x - ax) * dz - (z - az) * dx > 0 ? turn : -turn) * off));
            to[o + 2] = wide;
            to[o + 3] = clear;
          }
        }
      }
    }
    const t = (this.uniforms.uLanes.value ??= picture(px));
    [t.image.data, this.spare] = [to, t.image.data as Uint8Array];
    t.needsUpdate = true;
    at.set(x0 + half, z0 + half, half, range);
  }
  /** Whether a spot is on a road by at least so many metres, going by the picture. */
  on(x: number, z: number, by: number): boolean {
    const { x: mx, y: mz, z: half, w: range } = this.uniforms.uLanesAt.value, { px } = this, u = ((x - mx) / half + 1) * 0.5 * px - 0.5, v = ((z - mz) / half + 1) * 0.5 * px - 0.5, i = Math.floor(u), j = Math.floor(v);
    const d = this.uniforms.uLanes.value?.image.data as Uint8Array | undefined;
    if (!d || i < 0 || j < 0 || i + 1 >= px || j + 1 >= px) return false;
    const at = (k: number) => {
      const o = 4 * (j * px + i) + k, a = d[o] + (d[o + 4] - d[o]) * (u - i), b = d[o + 4 * px] + (d[o + 4 * px + 4] - d[o + 4 * px]) * (u - i);
      return (a + (b - a) * (v - j)) / 255;
    };
    return at(0) > 0 && (1 - at(0)) * range < at(2) * WIDEST - by;
  }
}
function picture(px: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(4 * px * px), px, px);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  return t;
}

/** Needs NOISE_GLSL before it. */
export const SNOW_GLSL = /* glsl */ `
const vec3 SNOW = vec3(0.90, 0.93, 0.98);
/** Noise, and which way it rises. */
vec3 rise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
  float a = hash(i), b = hash(i + vec2(1, 0)), c = hash(i + vec2(0, 1)), d = hash(i + vec2(1, 1));
  return vec3(a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y, du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx));
}
/** A road of packed snow: white from edge to edge, pressed into fine grooves along it by tires and roughened by their treads: by
 * eye. \`across\` is metres from its middle, less than 0 on one side, \`half_\` half its width,
 * \`fresh\` how much has fallen since the plow, \`far\` how far off it is. Gives its colour, how it slopes across the road in \`cut\`, and how it
 * slopes east and south from bumps in \`bumps\`. */
vec3 packedSnow(float across, float half_, float fresh, float far, vec2 at, out float cut, out vec2 bumps) {
  cut = 0.0;
  bumps = vec2(0.0);
  float worn = 0.5, blots = noise(at * 0.21), soft = 1.0 - 0.3 * fresh;
  if (far < 160.0) {
    float seen_ = 1.0 - smoothstep(50.0, 160.0, far), wander = 0.12 * (sin(at.x * 0.057) + sin(at.y * 0.049 + 1.7));
    // Where tires mostly go: the lines the car here drives too (ways.ts), its wheels 1.6 m apart.
    float mid = half_ >= 3.5 ? half_ * 0.5 : 0.0, wheel = abs(abs(across) - mid) - 0.8;
    worn = exp(-wheel * wheel * 3.0);
    // Many tires' edges, each a groove some way along the road.
    vec3 wide = rise(vec2((across + wander) * 5.0, 7.0 + 0.6 * blots)), thin = rise(vec2((across + 1.3 * wander) * 17.0, 31.0 + at.x * 0.02 + 1.5 * blots));
    cut = seen_ * soft * (0.030 * 5.0 * wide.y * (0.5 + 0.7 * worn) + (1.0 - smoothstep(18.0, 70.0, far)) * 0.0065 * 17.0 * thin.y * smoothstep(0.25, 0.7, blots + 0.35 * worn));
    // One or two sharp pairs that last.
    float g = across - (mid + 0.62) * (blots > 0.5 ? 1.0 : 0.97) - 1.6 * wander, h = across + mid - 0.5 + 2.0 * wander;
    g = abs(g) < 0.12 ? g : g - 0.17;
    cut += (1.0 - smoothstep(25.0, 90.0, far)) * soft * (0.75 * clamp(g / 0.045, -1.0, 1.0) * exp(-g * g * 420.0) + 0.55 * clamp(h / 0.05, -1.0, 1.0) * exp(-h * h * 380.0));
    if (far < 60.0) {
      float near_ = 1.0 - smoothstep(22.0, 60.0, far);
      vec3 clods = rise(at * 11.0), bits = rise(at * 27.0 + 5.0);
      bumps = near_ * soft * (0.0125 * 11.0 * clods.yz * (1.3 - 0.7 * worn) + (1.0 - smoothstep(8.0, 30.0, far)) * 0.006 * 27.0 * bits.yz);
      worn += 0.5 * near_ * (clods.x - 0.5);
    }
  }
  return SNOW * (0.99 - 0.05 * worn - 0.05 * blots * soft);
}
/** What's left on a highway plowed down to the asphalt. */
vec3 cleared(float across, vec2 at, vec3 under) {
  return mix(SNOW * 0.72, under * 0.6, 0.72 + 0.24 * smoothstep(0.3, 0.6, noise(at * 0.4) + 0.3 * (noise(at * 2.3) - 0.5)));
}`;

/** Snow turned from the sun goes blue rather than dark, as it scatters light about. Under clouds hardly anything would show, so
 * some of that is kept there (by eye). Goes right before main, after the lights. `lit` is which way it faces, and `land` the slope it lies on. */
export const TONED_GLSL = /* glsl */ `
/** How much of small bumps to keep at a spot. A lamp close to the ground (air.ts) would turn them into black and white specks where it shines. */
float bumpy(vec3 at) {
  if (uBeam[0].w <= 0.0) return 1.0;
  vec3 ray = at - uBeam[0].xyz;
  float far2 = dot(ray, ray), ahead = dot(ray, uBeam[1].xyz) * inversesqrt(far2 + 0.01);
  return 1.0 - 0.75 * min(1.0, uBeam[0].w) * smoothstep(0.55, 0.85, ahead) * (1.0 - smoothstep(3600.0, 25600.0, far2));
}
vec3 toned(vec3 snow, vec3 lit, vec3 land) {
  float turned = 0.0;
  #if NUM_DIR_LIGHTS > 0
  vec3 sun = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz;
  turned = dot(lit.xz, normalize(sun.xz + 1e-4));
  #endif
  snow *= mix(vec3(1.0), turned > 0.0 ? vec3(1.06, 1.07, 1.08) : vec3(0.60, 0.68, 0.80), clamp(abs(turned) * (turned > 0.0 ? 1.4 : 1.15), 0.0, 1.0));
  return snow * mix(vec3(1.0), vec3(0.8, 0.86, 0.94), clamp(1.6 * (1.0 - land.y), 0.0, 1.0)); // a slope sees less sky
}
/** How much of a low sun comes through snow at a spot to whoever looks toward it, before it's known how thin the snow is there: 0 to 1. Snow
 * scatters light onward, so a thin edge against the sun is lighter than its shaded side. With the sun over about 30 degrees none is left. */
float shining(vec3 at) {
  #if NUM_DIR_LIGHTS > 0
  vec3 sun = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz;
  float toward = max(0.0, dot(normalize(at - cameraPosition), sun));
  return (1.0 - smoothstep(0.2, 0.5, sun.y)) * toward * toward * toward;
  #else
  return 0.0;
  #endif
}`;

/** The ground under snow, for the ground's own shader: changes its colour and slope. `seen` is the photo's colour there and `around` the
 * same over some metres. */
export const SNOWED_GLSL = /* glsl */ `${TONED_GLSL}
uniform sampler2D uLanes;
uniform vec4 uLanesAt; // middle, half its side, and how far from a road it tells, m
uniform float uLaden, uBanks; // uBanks: how far off the plowed banks still have a shape, m
void snowed(inout vec3 ground, inout vec3 up, vec2 sl, vec3 seen, vec3 around, float hollow, float far) {
  vec2 at = vAt.xz;
  // Where it holds goes by how steep the land is. From far away up is drawn steeper than that (afar.ts), which is for the light alone.
  vec3 slope = normalize(vec3(sl.x, sqrt(max(0.05, 1.0 - dot(sl, sl))), sl.y)), land = normalize(mix(slope, up, smoothstep(140.0, 350.0, far)));
  // Roads first, as nothing below shows on them.
  vec2 c = (at - uLanesAt.xy) / uLanesAt.z;
  float inside = 1.0 - smoothstep(0.86, 1.0, max(abs(c.x), abs(c.y)));
  float road = 0.0, bank = 0.0;
  vec2 pressed = vec2(0.0);
  vec3 lay = SNOW;
  if (inside > 0.0) {
    vec4 lane = texture2D(uLanes, c * 0.5 + 0.5);
    if (lane.r > 0.004) {
      float off = (1.0 - lane.r) * uLanesAt.w, half_ = lane.b * ${WIDEST}.0, near_ = 1.0 - smoothstep(90.0, 260.0, far), ragged = noise(at * 0.55);
      // Which way is across the road. Where two roads meet that can be neither, so go by the distance alone there.
      float e = 1.0 / float(textureSize(uLanes, 0).x), across = (lane.g * 2.0 - 1.0) * uLanesAt.w;
      vec2 right = vec2(texture2D(uLanes, c * 0.5 + 0.5 + vec2(e, 0.0)).g - texture2D(uLanes, c * 0.5 + 0.5 - vec2(e, 0.0)).g, texture2D(uLanes, c * 0.5 + 0.5 + vec2(0.0, e)).g - texture2D(uLanes, c * 0.5 + 0.5 - vec2(0.0, e)).g);
      right /= max(length(right), 1e-4);
      if (abs(abs(across) - off) > 0.8) across = off;
      vec2 out_ = across < 0.0 ? -right : right;
      float edge = off - half_ + (0.35 + 0.5 * (1.0 - near_)) * (ragged - 0.5);
      road = inside * (1.0 - smoothstep(-0.12, 0.14 + 0.6 * (1.0 - near_), edge));
      float cut = 0.0;
      vec2 bumps = vec2(0.0);
      if (road > 0.0) lay = packedSnow(across, half_, smoothstep(0.3, 1.0, uLaden), far, at, cut, bumps);
      if (lane.a > 0.3) lay = mix(lay, cleared(across, at, ground), smoothstep(0.3, 0.7, lane.a));
      // What the plow pushed aside lies in a bank along the edge. Close by that has a shape of its own (banks.ts).
      float k = (edge - 0.85) / 0.75;
      bank = inside * near_ * smoothstep(uBanks * 0.6, uBanks * 0.95, far) * exp(-k * k);
      pressed = road * bumpy(vAt) * (right * cut + bumps) + out_ * (-2.0 * k * bank * 0.55 * (0.6 + 0.8 * ragged));
    }
  }
  vec2 tilt = pressed;
  vec3 snow = lay;
  float lies = smoothstep(0.5, 0.85, slope.y) * smoothstep(0.25, 0.6, uSnow), crest = 0.0;
  if (road < 0.99) {
    // It doesn't hold on cliffs, melts in patches, from slopes that face the sun first, and the west wind scours what faces it.
    // Under a full cover gentle ground has no bare patches to look for.
    float bare = 0.75 * (uSnow > 0.99 && slope.y > 0.93 ? 0.45 : fbm(at * 0.06)) + 0.35 * sl.y + 0.12, holds = smoothstep(0.5, 0.85, slope.y + 0.3 * (bare - 0.5) - 0.12 * max(0.0, -slope.x));
    lies = mix(holds * smoothstep(-0.12, 0.12, uSnow * 1.25 - bare), lies, road);
    // Drifts: long and low across the wind, and ripples on them close by.
    const mat2 WIND = mat2(0.82, 0.57, -0.57, 0.82);
    vec2 q = WIND * at;
    float some = 1.0 - smoothstep(250.0, 900.0, far), close_ = 1.0 - smoothstep(45.0, 220.0, far);
    vec3 a = rise(q * vec2(0.045, 0.11)), b = vec3(0.5, 0.0, 0.0);
    if (far < 220.0) b = rise(q * vec2(0.24, 0.62) + 3.1);
    tilt += (1.0 - 0.9 * road) * (some * 2.6 * a.yz * vec2(0.045, 0.11) + close_ * 0.33 * b.yz * vec2(0.24, 0.62)) * WIND;
    crest = close_ * smoothstep(0.55, 0.95, b.x);
    float grain = 0.0;
    if (far < 220.0) grain = close_ * (noise(at * 9.0) - 0.5);
    if (far < 40.0) grain += 1.3 * (1.0 - smoothstep(8.0, 40.0, far)) * (noise(at * 31.0) - 0.5);
    // Brush and stones the photo shows as dark spots stick out of it, less where it lies deep.
    float dark = 1.0 - dot(seen, vec3(0.3, 0.6, 0.1)) / (dot(around, vec3(0.3, 0.6, 0.1)) + 0.004), deep = a.x;
    lies *= 1.0 - (1.0 - max(road, bank)) * 0.72 * smoothstep(0.16, 0.55, dark + 0.12 * (0.5 - deep) + 0.25 * grain);
    snow = mix(SNOW * (0.93 + 0.09 * deep + 0.05 * grain) * mix(1.0, hollow, 0.85) * (1.0 + 0.05 * bank), lay, road);
  }
  vec3 lit = normalize(land + vec3(-tilt.x, 0.0, -tilt.y) + 0.12 * (up - land));
  snow = toned(snow, mix(lit, normalize(land + vec3(-tilt.x, 0.0, -tilt.y) * (0.3 + 0.6 * smoothstep(0.3, 1.0, uLaden))), road), land); // small bumps in the road shade each other less, but under snow clouds only this shows them
  // The crests of drifts close by are thin.
  if (far < 220.0 && road < 0.99) snow *= 1.0 + vec3(0.75, 0.5, 0.28) * shining(vAt) * crest * (1.0 - road);
  ground = mix(ground, snow, lies);
  up = normalize(mix(up, lit, lies));
}`;
