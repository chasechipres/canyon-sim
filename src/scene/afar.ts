// How the land and the fire look from far away. Up close, detail does the work; from a few hundred metres up it's light on
// the slopes and the line of the fire, so this makes both of them clear: hollows that see less of the sky are darker,
// ridges and gullies stand out, the fire's edge is one glowing line however far off it is, and ground that has burned
// smoulders evenly where single embers would be smaller than a pixel. It's light only: the photo's colours, the measured
// ground and the simulated fire stay what they are. It loads after the first view, and fades in with distance.
import * as THREE from "three";
import type { Terrain } from "./terrain.ts";
import type { View } from "./view.ts";

/** Laid over the ground after its colour and slope are known, and before anything burns on it. */
const RELIEF = /* glsl */ `
float grain_ = length(fwidth(vAt.xz)); // metres of ground a pixel covers, about
float afar = smoothstep(350.0, 1800.0, far), open_ = 1.0, blurred = smoothstep(0.7, 2.6, grain_);
if (afar > 0.0) {
  // How the slope changes across a share of the view: the same on the screen at any distance.
  float metres = length(dFdx(vAt.xz)) / max(length(dFdx(vTileAt)), 1e-9);
  vec2 all_ = vec2(0.0), at0 = vTileAt;
  float bend = 0.0;
  for (int k = 0; k < RELIEF_SIZES; k++) {
    float wide = far * (k == 0 ? 0.011 : 0.04) / metres, lod = log2(max(1.0, wide * uCorners * 0.9));
    vec2 e = clamp(at0 + vec2(wide, 0.0), 0.0, 1.0), w = clamp(at0 - vec2(wide, 0.0), 0.0, 1.0), s = clamp(at0 + vec2(0.0, wide), 0.0, 1.0), n = clamp(at0 - vec2(0.0, wide), 0.0, 1.0);
    vec2 se = textureLod(uSlope, e, lod).xy * 2.0 - 1.0, sw = textureLod(uSlope, w, lod).xy * 2.0 - 1.0, ss = textureLod(uSlope, s, lod).xy * 2.0 - 1.0, sn = textureLod(uSlope, n, lod).xy * 2.0 - 1.0;
    bend += ((se.x - sw.x) * 2.0 * wide / max(e.x - w.x, 1e-6) + (ss.y - sn.y) * 2.0 * wide / max(s.y - n.y, 1e-6)) * (k == 0 ? 1.0 : 0.8);
    if (k == 0) all_ = (se + sw + ss + sn) * 0.25;
  }
  // Ridges bend one way and hollows the other. Hollows see less sky, and that's most of what shapes the land when a high
  // sun lights every slope alike (by eye).
  float noon = 0.0;
  #if NUM_DIR_LIGHTS > 0
  noon = smoothstep(0.35, 0.8, dot(directionalLights[0].direction, viewMatrix[1].xyz));
  #endif
  bend = clamp(bend * (1.5 + 0.8 * noon), RELIEF_SIZES > 1 ? -0.8 : -0.55, 0.75);
  open_ = 1.0 + afar * 0.62 * bend;
  ground *= 1.0 + afar * (0.26 + 0.12 * noon) * bend;
  // Slopes a little steeper to the light than they are, as on a shaded map, and their edges crisper (by eye).
  vec2 lean = up.xz + afar * ((0.28 + 0.3 * noon) * up.xz + (0.75 + 0.55 * noon) * (up.xz - all_));
  lean *= min(1.0, 0.93 / max(length(lean), 1e-4));
  up = vec3(lean.x, sqrt(1.0 - dot(lean, lean)), lean.y);
}
`;

/** The fire's edge, worked out from the simulation's own cells: strongest where burned ground meets unburned and flames
 * still stand, and never thinner than a pixel or two. */
const EDGE = /* glsl */ `
/** Strength of the glowing line, and how much of it is only embers. */
vec2 frontAt(vec2 uv, float px) {
  vec2 p = uv * uCells, f = fract(p) - 0.5;
  ivec2 c = ivec2(floor(p));
  vec3 wx = vec3(0.5 * (0.5 - f.x) * (0.5 - f.x), 0.75 - f.x * f.x, 0.5 * (0.5 + f.x) * (0.5 + f.x)), wy = vec3(0.5 * (0.5 - f.y) * (0.5 - f.y), 0.75 - f.y * f.y, 0.5 * (0.5 + f.y) * (0.5 + f.y));
  float burned = 0.0, flames = 0.0, embers = 0.0;
  for (int k = 0; k < 9; k++) {
    float w = wx[k % 3] * wy[k / 3];
    vec4 q = fireCell(c + ivec2(k % 3 - 1, k / 3 - 1));
    burned += w * q.z;
    flames += w * q.x * (0.55 + q.y);
    embers += w * q.w;
  }
  float line = max(0.0, 4.0 * burned * (1.0 - burned) * 1.12 - 0.12);
  return pow(line, clamp(0.8 * uSize.x / uCells.x / px, 1.0, 7.0)) * vec2(flames, embers) / max(burned, 0.12);
}
`;

/** Lay it over every tile of the ground. Two sizes of hollow on computers, one on phones. */
export function clear(terrain: Terrain, light: boolean) {
  terrain.detail((s) => {
    const change = (from: string, to: string) => {
      if (!s.fragmentShader.includes(from)) throw new Error("the ground's shader has changed: afar.ts needs another look");
      s.fragmentShader = s.fragmentShader.replace(from, to);
    };
    change("void main() {", `#define RELIEF_SIZES ${light ? 1 : 2}\n${EDGE}\nvoid main() {`);
    change("ground *= 1.0 - 0.3 * uWet;", `${RELIEF}ground *= 1.0 - 0.3 * uWet;`);
      // Patches of ash and single embers are finer than a pixel from here, and would only glitter: their average, in slow
      // patches, with a little of what grew there still showing.
    change("ground = mix(ground, ash, fire.z * 0.93);", `
ash = mix(ash, vec3(0.062, 0.052, 0.043) * (0.45 + 1.1 * noise(vAt.xz * 0.017)) + 0.10 * ground, blurred);
ground = mix(ground, ash, fire.z * 0.95);`);
    change("float seam = smoothstep(0.52, 0.72, fbm(vAt.xz * 0.35 + uTime * 0.03));", `
  float seam = blurred < 1.0 ? smoothstep(0.52, 0.72, fbm(vAt.xz * 0.35 + uTime * 0.03)) : 0.0;
  seam = mix(seam, 0.42 * smoothstep(0.3, 0.85, fbm(vAt.xz * 0.03 + uTime * 0.012)) * fire.w, blurred);`);
    change("if (fire.w > 0.0) {", `
if (afar > 0.0 && fire.z > 0.0 && fire.z < 0.9995) {
  vec2 line = frontAt(mapAt + wobble, max(grain_ * 0.7, 0.5));
  totalEmissiveRadiance += afar * (vec3(1.0, 0.27, 0.035) * min(line.x, 1.4) * mix(4.2 * smoothstep(0.25, 0.75, fbm(vAt.xz * 0.16 + vec2(uTime * 0.9, -uTime * 0.7))), 5.0, smoothstep(2.5, 7.0, grain_)) + vec3(1.0, 0.13, 0.015) * min(line.y, 1.0) * 0.7);
}
if (fire.w > 0.0) {`);
    change("totalEmissiveRadiance += mix(", "totalEmissiveRadiance += (1.0 - 0.8 * afar) * mix(");
    change("#include <aomap_fragment>", "reflectedLight.indirectDiffuse *= open_;");
  }, "afar");
}

/** How close to the map's edge the middle of the view may come, m. */
const RIM = 600;
const fit = THREE.MathUtils.clamp;
/** How far back the view may go, m: far enough to see a day's fire whole, near enough that it and the hills still read. A
 * share of the map's shorter side, by how much the screen shows, and less near the edge, where the blurry hills around the
 * map would fill the picture. */
export function furthest({ edge: e }: Pick<Terrain, "edge">, { fov, aspect }: Pick<THREE.PerspectiveCamera, "fov" | "aspect">, aim: { x: number; z: number }): number {
  const tall = 2 * Math.tan((fov * Math.PI) / 360), most = (0.45 * Math.min(e.east - e.west, e.south - e.north)) / (tall * Math.sqrt(aspect));
  return fit(1.75 * Math.min(aim.x - e.west, e.east - aim.x, aim.z - e.north, e.south - aim.z), 0.66 * most, most);
}
/** Keep what a mouse turns about on the map, and move the camera along with it. */
export function keepOn({ edge: e }: Pick<Terrain, "edge">, aim: THREE.Vector3, eye: THREE.Vector3) {
  const x = fit(aim.x, e.west + RIM, e.east - RIM) - aim.x, z = fit(aim.z, e.north + RIM, e.south - RIM) - aim.z;
  for (const p of [aim, eye]) p.set(p.x + x, p.y, p.z + z);
}
/** Every frame: how far out fingers and the mouse may go from here. */
export function limit(v: View) {
  keepOn(v.terrain, v.controls.target, v.camera.position);
  v.controls.maxDistance = v.touch.furthest = furthest(v.terrain, v.camera, v.controls.target);
}
/** Come close enough to a new fire to see its flames, if the view isn't already. */
export function comeTo(v: View, x: number, z: number) {
  const near = v.camera.aspect < 1 ? 2300 : 1700, { x: ex, z: ez } = v.camera.position;
  if (Math.hypot(ex - x, ez - z) > 1.5 * near) v.lookAt(x, z, near);
}
