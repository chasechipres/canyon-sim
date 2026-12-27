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
 * Drawn while there's snow, and now and then: it reaches further than the car goes in some seconds. */
export class Lanes {
  readonly uniforms: { uLanes: { value: THREE.Texture | null }; uLanesAt: { value: THREE.Vector4 } } = { uLanes: { value: null }, uLanesAt: { value: new THREE.Vector4(1e9, 0, 1, RANGE) } };
  private pen: CanvasRenderingContext2D | null = null;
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
    if (!this.pen) {
      const c = document.createElement("canvas");
      c.width = c.height = px;
      this.pen = c.getContext("2d")!;
      const t = (this.uniforms.uLanes.value = new THREE.CanvasTexture(c));
      t.flipY = false;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
    }
    const { pen } = this, size = (2 * half) / px, x0 = Math.round(eye.x / size) * size - half, z0 = Math.round(eye.z / size) * size - half, range = Math.max(RANGE, 5 * size), steps = Math.max(5, Math.min(9, Math.round(range / size)));
    at.set(x0 + half, z0 + half, half, range);
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalCompositeOperation = "source-over";
    pen.fillStyle = "#000";
    pen.fillRect(0, 0, px, px);
    pen.setTransform(1 / size, 0, 0, 1 / size, -x0 / size, -z0 / size);
    // The nearest road wins: each is drawn again and again, narrower and brighter.
    pen.globalCompositeOperation = "lighten";
    pen.lineCap = pen.lineJoin = "round";
    for (const { line, width, paved } of roads) {
      if (width < PATH) continue;
      let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity;
      for (const [x, z] of line) [west, east, north, south] = [Math.min(west, x), Math.max(east, x), Math.min(north, z), Math.max(south, z)];
      if (west > x0 + 2 * half + range || east < x0 - range || north > z0 + 2 * half + range || south < z0 - range) continue;
      const path = new Path2D();
      line.forEach(([x, z], k) => (k ? path.lineTo(x, z) : path.moveTo(x, z)));
      for (let k = 0; k < steps; k++) {
        const off = range * (1 - (k + 0.5) / steps);
        pen.lineWidth = 2 * off;
        pen.strokeStyle = `rgb(${Math.round(255 * (1 - off / range))},${paved ? 255 : 0},${Math.round((255 * Math.min(WIDEST, width / 2)) / WIDEST)})`;
        pen.stroke(path);
      }
    }
    this.uniforms.uLanes.value!.needsUpdate = true;
  }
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
/** A plowed road. \`off\` is metres from its middle, \`half_\` half its width, \`fresh\` how much has fallen since the plow. Gives its
 * colour, and how worn it is in \`worn\`. */
vec3 plowed(float off, float half_, float paved, float fresh, vec2 at, vec3 under, out float worn) {
  float mid = half_ > 3.0 ? half_ * 0.5 : 0.0, blots = noise(at * 0.13), bits = 0.6 * noise(at * 1.7) + 0.4 * noise(at * 6.1);
  float track = exp(-pow((abs(off - mid + 0.5 * (noise(at * 0.045) - 0.5)) - 0.8) / 0.4, 2.0));
  worn = clamp(track * (0.8 + 0.4 * blots) + 0.3 * (bits - 0.5), 0.0, 1.0) * (1.0 - 0.45 * fresh);
  // Packed and sanded snow is greyer and a little brown, most where wheels go.
  vec3 packed_ = mix(SNOW * (0.82 + 0.12 * bits), vec3(0.55, 0.525, 0.49), (0.06 + 0.26 * blots + 0.5 * worn) * (1.0 - 0.55 * fresh));
  float dirt = 0.55 * smoothstep(0.62, 0.9, worn + 0.35 * (blots - 0.5)), tar = 0.3 + 0.64 * smoothstep(0.28, 0.62, worn + 0.25 * (blots - 0.4));
  return mix(packed_, under * mix(0.8, 0.6, paved) * (0.75 + 0.5 * noise(at * 23.0)), mix(dirt, tar * (1.0 - 0.72 * fresh), paved));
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
  vec3 a = rise(q * vec2(0.045, 0.11)), b = rise(q * vec2(0.24, 0.62) + 3.1);
  vec2 tilt = (some * 2.6 * a.yz * vec2(0.045, 0.11) + close_ * 0.33 * b.yz * vec2(0.24, 0.62)) * WIND;
  float grain = close_ * (noise(at * 9.0) - 0.5) + 1.3 * (1.0 - smoothstep(8.0, 40.0, far)) * (noise(at * 31.0) - 0.5);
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
      vec3 lay = plowed(off, half_, paved, fresh, at, ground, worn);
      // What the plow pushed aside lies in a bank along the edge.
      float k = (edge - 0.85) / 0.75, near_ = 1.0 - smoothstep(90.0, 260.0, far);
      bank = inside * near_ * exp(-k * k);
      float e = 1.0 / float(textureSize(uLanes, 0).x);
      vec2 out_ = vec2(texture2D(uLanes, c * 0.5 + 0.5 - vec2(e, 0.0)).r - texture2D(uLanes, c * 0.5 + 0.5 + vec2(e, 0.0)).r, texture2D(uLanes, c * 0.5 + 0.5 - vec2(0.0, e)).r - texture2D(uLanes, c * 0.5 + 0.5 + vec2(0.0, e)).r);
      out_ /= max(length(out_), 1e-4);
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
