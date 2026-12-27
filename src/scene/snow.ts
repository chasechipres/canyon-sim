// Snow on the ground and on the roads. It drifts with the wind, thins out where it's steep or blown, and lets dark brush
// through. Roads are plowed: packed snow with two pairs of wheel tracks, and a bank along each edge. The Timberline
// district, also in Summit County, says its unpaved roads "remain snow covered for the duration of winter" (timberlinessdut.gov), and paved ones
// show wet asphalt in the tracks. Where the snow lies is the weather's; its shapes, the tracks and the banks are by eye.
import * as THREE from "three";
import type { RoadLine } from "./cover.ts";

/** Metres from the middle of a road that the picture of them tells apart, close by. */
const RANGE = 9;
/** Widest road it can hold, m from the middle to the edge. */
const WIDEST = 16;
/** Narrower than this is a path, and isn't plowed, m. */
const PATH = 3;

/** How far it is to the middle of the nearest road, how wide that is and whether it's paved, as a picture around the camera.
 * Worked out while there's snow, and now and then: it reaches further than the car goes in some seconds. */
export class Lanes {
  readonly uniforms: { uLanes: { value: THREE.DataTexture | null }; uLanesAt: { value: THREE.Vector4 } } = { uLanes: { value: null }, uLanesAt: { value: new THREE.Vector4(1e9, 0, 1, RANGE) } };
  private stale = true;
  private readonly px: number;
  constructor(px: number) {
    this.px = px;
  }
  /** More roads have loaded. */
  again() {
    this.stale = true;
  }
  /** @param up how high the eye is over the ground, m: from higher up it takes in more */
  update(eye: { x: number; z: number }, up: number, roads: Iterable<RoadLine>) {
    const at = this.uniforms.uLanesAt.value, { px } = this, half = 256 * 2 ** Math.min(5, Math.max(0, Math.ceil(Math.log2(Math.max(up, 1) / 130))));
    if (!this.stale && half === at.z && Math.hypot(eye.x - at.x, eye.z - at.y) < half * 0.2) return;
    this.stale = false;
    const t = (this.uniforms.uLanes.value ??= picture(px)), to = t.image.data as Uint8Array;
    const size = (2 * half) / px, x0 = Math.round(eye.x / size) * size - half, z0 = Math.round(eye.z / size) * size - half, range = Math.max(RANGE, 5 * size);
    at.set(x0 + half, z0 + half, half, range);
    to.fill(0);
    for (const { line, width, paved } of roads) {
      if (width < PATH) continue;
      const wide = Math.round((255 * Math.min(WIDEST, width / 2)) / WIDEST);
      for (let k = 0; k + 1 < line.length; k++) {
        const ax = line[k][0] - x0, az = line[k][1] - z0, dx = line[k + 1][0] - x0 - ax, dz = line[k + 1][1] - z0 - az, long = dx * dx + dz * dz || 1;
        const from = Math.max(0, Math.floor((Math.min(az, az + dz) - range) / size)), last = Math.min(px - 1, Math.ceil((Math.max(az, az + dz) + range) / size));
        for (let j = from; j <= last; j++) {
          // The bit of it that can be near this row, and so which spots to look at.
          const z = (j + 0.5) * size, a = dz ? (z - range - az) / dz : 0, b = dz ? (z + range - az) / dz : 1, t0 = Math.min(1, Math.max(0, Math.min(a, b))), t1 = Math.max(0, Math.min(1, Math.max(a, b)));
          const west = ax + Math.min(t0 * dx, t1 * dx) - range, east = ax + Math.max(t0 * dx, t1 * dx) + range;
          for (let i = Math.max(0, Math.floor(west / size)); i <= Math.min(px - 1, Math.ceil(east / size)); i++) {
            const x = (i + 0.5) * size, on = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / long)), near = 1 - Math.hypot(ax + on * dx - x, az + on * dz - z) / range, o = 4 * (j * px + i);
            if (near * 255 <= to[o]) continue; // another road is nearer
            to[o] = Math.round(near * 255);
            to[o + 1] = paved ? 255 : 0;
            to[o + 2] = wide;
          }
        }
      }
    }
    t.needsUpdate = true;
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
/** A plowed road. \`off\` is metres from its middle, \`half_\` half its width, \`fresh\` how much has fallen since the plow, and \`blur\` how many
 * metres across the road a pixel covers. Gives its colour, and how worn it is in \`worn\`. */
vec3 plowed(float off, float half_, float paved, float fresh, float blur, vec2 at, vec3 under, out float worn) {
  // Cars keep to the same lines the car here drives (ways.ts, car.ts): its wheels are 1.6 m apart, and tires about 25 cm wide.
  float mid = half_ >= 3.5 ? half_ * 0.5 : 0.0, blots = noise(at * 0.13), bits = 0.6 * noise(at * 1.7) + 0.4 * noise(at * 6.1);
  float wheel = abs(abs(off - mid + 0.22 * (noise(at * 0.035) - 0.5)) - 0.8);
  float tire = (1.0 - smoothstep(0.1 - 0.5 * blur, 0.21 + blur, wheel + 0.04 * (bits - 0.5))) * 0.32 / (0.32 + 0.5 * blur);
  float slush = 1.0 - smoothstep(0.12, 0.62 + blur, wheel + 0.2 * (bits - 0.5));
  worn = tire * (1.0 - 0.45 * fresh);
  // Packed and sanded snow is greyer and a little brown, most where wheels go.
  vec3 packed_ = mix(SNOW * (0.82 + 0.12 * bits), vec3(0.55, 0.525, 0.49), (0.06 + 0.24 * blots + 0.3 * slush + 0.25 * tire) * (1.0 - 0.55 * fresh));
  float dirt = 0.5 * tire * smoothstep(0.25, 0.65, blots), tar = 0.1 + 0.16 * slush + 0.66 * tire * (0.75 + 0.25 * blots);
  return mix(packed_, under * mix(0.8, 0.6, paved) * (0.8 + 0.4 * bits), mix(dirt, tar * (1.0 - 0.72 * fresh), paved));
}`;

/** The ground under snow, for the ground's own shader: changes its colour and slope. `seen` is the photo's colour there and `around` the
 * same over some metres. */
export const SNOWED_GLSL = /* glsl */ `
uniform sampler2D uLanes;
uniform vec4 uLanesAt; // middle, half its side, and how far from a road it tells, m
uniform float uLaden;
void snowed(inout vec3 ground, inout vec3 up, vec2 sl, vec3 seen, vec3 around, float hollow, float far) {
  vec2 at = vAt.xz;
  vec3 land = normalize(mix(vec3(sl.x, sqrt(max(0.05, 1.0 - dot(sl, sl))), sl.y), up, smoothstep(140.0, 350.0, far)));
  // It doesn't hold on cliffs, melts in patches, from slopes that face the sun first, and the west wind scours what faces it.
  float bare = 0.75 * fbm(at * 0.06) + 0.35 * sl.y + 0.12, held = smoothstep(0.5, 0.85, land.y + 0.3 * (bare - 0.5) - 0.12 * max(0.0, -land.x));
  float lies = held * smoothstep(-0.12, 0.12, uSnow * 1.25 - bare);
  // Drifts: long and low across the wind, and ripples on them close by.
  const mat2 WIND = mat2(0.82, 0.57, -0.57, 0.82);
  vec2 q = WIND * at;
  float some = 1.0 - smoothstep(250.0, 900.0, far), close_ = 1.0 - smoothstep(45.0, 220.0, far);
  vec2 stepX = dFdx(at), stepY = dFdy(at);
  vec3 a = rise(q * vec2(0.045, 0.11)), b = vec3(0.5, 0.0, 0.0);
  if (far < 220.0) b = rise(q * vec2(0.24, 0.62) + 3.1);
  vec2 tilt = (some * 2.6 * a.yz * vec2(0.045, 0.11) + close_ * 0.33 * b.yz * vec2(0.24, 0.62)) * WIND;
  float grain = 0.0;
  if (far < 220.0) grain = close_ * (noise(at * 9.0) - 0.5);
  if (far < 40.0) grain += 1.3 * (1.0 - smoothstep(8.0, 40.0, far)) * (noise(at * 31.0) - 0.5);
  // Brush and stones the photo shows as dark spots stick out of it, less where it lies deep.
  float dark = 1.0 - dot(seen, vec3(0.3, 0.6, 0.1)) / (dot(around, vec3(0.3, 0.6, 0.1)) + 0.004), deep = a.x;
  float through = smoothstep(0.16, 0.55, dark + 0.12 * (0.5 - deep) + 0.25 * grain) * 0.72;
  vec3 snow = SNOW * (0.93 + 0.09 * deep + 0.05 * grain) * mix(1.0, hollow, 0.85);
  // Roads.
  vec2 c = (at - uLanesAt.xy) / uLanesAt.z;
  float inside = 1.0 - smoothstep(0.86, 1.0, max(abs(c.x), abs(c.y)));
  float road = 0.0, bank = 0.0;
  if (inside > 0.0) {
    vec4 lane = texture2D(uLanes, c * 0.5 + 0.5);
    if (lane.r > 0.004) {
      float off = (1.0 - lane.r) * uLanesAt.w, half_ = lane.b * ${WIDEST}.0, ragged = noise(at * 0.55), edge = off - half_ + 0.9 * (ragged - 0.5) + 0.3 * (b.x - 0.5);
      road = inside * (1.0 - smoothstep(-0.35, 0.3, edge));
      float light = dot(around, vec3(0.3, 0.6, 0.1)), top = max(around.r, max(around.g, around.b)), low = min(around.r, min(around.g, around.b));
      float paved = max(smoothstep(0.3, 0.7, lane.g), (1.0 - smoothstep(0.16, 0.3, (top - low) / (top + 0.002))) * (1.0 - smoothstep(0.17, 0.26, light)));
      float worn, fresh = smoothstep(0.3, 1.0, uLaden);
      // What the plow pushed aside lies in a bank along the edge.
      float k = (edge - 0.85) / 0.75, near_ = 1.0 - smoothstep(90.0, 260.0, far);
      bank = inside * near_ * exp(-k * k);
      float e = 1.0 / float(textureSize(uLanes, 0).x);
      vec2 out_ = vec2(texture2D(uLanes, c * 0.5 + 0.5 - vec2(e, 0.0)).r - texture2D(uLanes, c * 0.5 + 0.5 + vec2(e, 0.0)).r, texture2D(uLanes, c * 0.5 + 0.5 - vec2(0.0, e)).r - texture2D(uLanes, c * 0.5 + 0.5 + vec2(0.0, e)).r);
      out_ /= max(length(out_), 1e-4);
      vec3 lay = plowed(off, half_, paved, fresh, abs(dot(out_, stepX)) + abs(dot(out_, stepY)), at, ground, worn);
      tilt = tilt * (1.0 - 0.85 * road) + out_ * (-2.0 * k * bank * 0.55 * (0.6 + 0.8 * ragged)) - out_ * 0.12 * road * near_ * worn;
      snow = mix(snow * (1.0 + 0.05 * bank), lay * (1.0 + 0.1 * grain), road);
      through *= 1.0 - max(road, bank);
      lies = mix(lies, held * smoothstep(0.25, 0.6, uSnow), road);
    }
  }
  lies *= 1.0 - through;
  // Snow scatters light about, so its slopes differ less in brightness than in colour: the side away from the sun goes blue. Under
  // clouds hardly anything would show, so some of that is kept there (by eye).
  vec3 lit = normalize(land + vec3(-tilt.x, 0.0, -tilt.y) + 0.12 * (up - land));
  float turned = 0.0;
  #if NUM_DIR_LIGHTS > 0
  vec3 sun = (vec4(directionalLights[0].direction, 0.0) * viewMatrix).xyz;
  turned = dot(lit.xz, normalize(sun.xz + 1e-4));
  #endif
  snow *= mix(vec3(1.0), turned > 0.0 ? vec3(1.09, 1.07, 1.04) : vec3(0.60, 0.68, 0.80), clamp(abs(turned) * (turned > 0.0 ? 1.4 : 1.15), 0.0, 1.0));
  snow *= mix(vec3(1.0), vec3(0.8, 0.86, 0.94), clamp(1.6 * (1.0 - land.y), 0.0, 1.0)); // a slope sees less sky
  ground = mix(ground, snow, lies);
  up = normalize(mix(up, lit, lies));
}`;
