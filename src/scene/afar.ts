// How the land looks from far away. Up close, detail does the work; from a few hundred metres up it's light on the slopes, so
// this makes that clear: hollows that see less of the sky are darker, and ridges and gullies stand out. It's light only: the
// photo's colours and the measured ground stay what they are. It loads after the first view, and fades in with distance.
import * as THREE from "three";
import { FROM, RELIEF } from "../map/tiles.ts";
import type { Terrain } from "./terrain.ts";
import type { View } from "./view.ts";

/** Laid over the ground after its colour and slope are known. */
const SHAPE = /* glsl */ `
float afar = smoothstep(350.0, 1800.0, far), open_ = 1.0;
if (afar > 0.0) {
  // How the land bends across a share of the view: the same on the screen at any distance. Worked out for each tile as it
  // loads (tileRelief), at the nearest and the furthest it's drawn from.
  vec4 bent = textureLod(uRelief, (vTileAt * RELIEF_STEPS + 0.5) / (RELIEF_STEPS + 1.0), 0.0);
  vec2 pair = RELIEF_SIZES > 1 ? bent.ba : bent.rg;
  float bend = mix(pair.x, pair.y, clamp(log2(far / (uSide * RELIEF_FROM)), 0.0, 1.0)) * 2.0 - 1.0;
  // And the slope averaged over about as much.
  vec2 all_ = textureLod(uSlope, vTileAt, log2(max(1.0, far * 0.022 / uSide * uCorners))).xy * 2.0 - 1.0;
  // Ridges bend one way and hollows the other. Hollows see less sky, and that's most of what shapes the land when a high
  // sun lights every slope alike (by eye).
  float noon = 0.0;
  #if NUM_DIR_LIGHTS > 0
  noon = smoothstep(0.35, 0.8, dot(directionalLights[0].direction, viewMatrix[1].xyz));
  #endif
  bend = clamp(bend * (1.5 + 0.8 * noon), RELIEF_SIZES > 1 ? -0.8 : -0.55, 0.75);
  open_ = 1.0 + afar * 0.62 * bend;
  hollow = 1.0 + afar * (0.26 + 0.12 * noon) * bend;
  ground *= hollow;
  // Slopes a little steeper to the light than they are, as on a shaded map, and their edges crisper (by eye).
  vec2 lean = up.xz + afar * ((0.28 + 0.3 * noon) * up.xz + (0.75 + 0.55 * noon) * (up.xz - all_));
  lean *= min(1.0, 0.93 / max(length(lean), 1e-4));
  up = vec3(lean.x, sqrt(1.0 - dot(lean, lean)), lean.y);
}
`;

/** Lay it over every tile of the ground. Two sizes of hollow on computers, one on phones. */
export function clear(terrain: Terrain, light: boolean) {
  terrain.detail((s) => {
    const change = (from: string, to: string) => {
      if (!s.fragmentShader.includes(from)) throw new Error("the ground's shader has changed: afar.ts needs another look");
      s.fragmentShader = s.fragmentShader.replace(from, to);
    };
    change("void main() {", `#define RELIEF_SIZES ${light ? 1 : 2}\n#define RELIEF_STEPS ${RELIEF - 1}.0\n#define RELIEF_FROM ${FROM.toFixed(1)}\nuniform sampler2D uRelief;\nuniform float uSide;\nvoid main() {`);
    change("ground *= 1.0 - 0.3 * uWet;", `${SHAPE}ground *= 1.0 - 0.3 * uWet;`);
    change("#include <aomap_fragment>", "reflectedLight.indirectDiffuse *= open_;");
  }, "afar");
}

/** How close to the map's edge the middle of the view may come, m. */
const RIM = 600;
const fit = THREE.MathUtils.clamp;
/** How far back the view may go, m: far enough to see the canyon whole, near enough that the hills still read. A
 * share of the map's shorter side, by how much the screen shows, and less near the edge, where the blurry hills around the
 * map would fill the picture. */
export function furthest({ edge: e }: Pick<Terrain, "edge">, { fov, aspect }: Pick<THREE.PerspectiveCamera, "fov" | "aspect">, aim: { x: number; z: number }): number {
  const tall = 2 * Math.tan((fov * Math.PI) / 360), most = (0.45 * Math.min(e.east - e.west, e.south - e.north)) / (tall * Math.sqrt(aspect));
  return fit(1.75 * Math.min(aim.x - e.west, e.east - aim.x, aim.z - e.north, e.south - aim.z), 0.66 * most, most);
}
/** Keep the middle of the view on the map, and move the camera along with it. */
export function keepOn({ edge: e }: Pick<Terrain, "edge">, aim: THREE.Vector3, eye: THREE.Vector3) {
  const x = fit(aim.x, e.west + RIM, e.east - RIM) - aim.x, z = fit(aim.z, e.north + RIM, e.south - RIM) - aim.z;
  for (const p of [aim, eye]) p.set(p.x + x, p.y, p.z + z);
}
/** Every frame: how far out it may go from here. */
export function limit(v: View) {
  keepOn(v.terrain, v.controls.target, v.camera.position);
  v.controls.furthest = furthest(v.terrain, v.camera, v.controls.target);
}
