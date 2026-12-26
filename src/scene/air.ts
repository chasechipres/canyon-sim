// What the weather does to everything that's drawn, whatever it's made of: the shadows of clouds going over, mist lying in the
// valleys, and the wind for whatever bends in it. Clouds and mist are worked out at each corner and not at each pixel, so they cost
// next to nothing on a phone. Materials don't need to know: this teaches three.js's own lighting and haze once, before anything is made.
import * as THREE from "three";

/** The weather as the picture takes it. */
export interface Airs {
  /** Share of the sky covered, and how dark the clouds are: each 0 to 1. */
  cloud: number;
  gloom: number;
  /** How far one can see, m. */
  sight: number;
  /** Fog lying in the valleys: how much of it there is, per metre, at the canyon's floor. */
  mist: number;
  /** Wind, m/s toward the east and the south. */
  east: number;
  south: number;
  /** Falling now, mm of water an hour. */
  rain: number;
  snow: number;
  /** How wet the ground is, how much of it is under snow, and how much snow the branches hold: each 0 to 1. */
  wet: number;
  cover: number;
  laden: number;
}

/** How fast mist thins out with height, m: for each so many it's down to a third. */
export const MIST_TALL = 38;
/** Shared by every material. They're plain numbers because three.js copies anything else for each material it makes. */
export const air = {
  /** How far the clouds have gone east and south, m, and how much sky they cover. */
  clouds: new Float32Array(4),
  /** Mist: how much, and the height of the canyon's floor, m. */
  mist: new Float32Array(4),
  /** Wind toward the east and the south, m/s, and the time things have swayed for. */
  gale: new Float32Array(4),
};

const CORNER = /* glsl */ `
uniform vec4 uClouds, uMist;
varying float vSunny, vMist;
float puff(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float puffs(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(puff(i), puff(i + vec2(1, 0)), u.x), mix(puff(i + vec2(0, 1)), puff(i + vec2(1, 1)), u.x), u.y);
}
/** How much sun comes through the clouds over a spot. Under a whole deck there are no shadows to see: the sun itself is dimmer. */
float sunnyAt(vec3 at) {
  if (uClouds.z < 0.04 || uClouds.z > 0.97) return 1.0;
  vec2 p = (at.xz - uClouds.xy) / 1100.0;
  float n = 0.68 * puffs(p + 200.0) + 0.32 * puffs(p * 2.3 + 71.0);
  return 1.0 - 0.72 * smoothstep(-0.07, 0.09, mix(0.18, 0.86, uClouds.z) - n) * (1.0 - smoothstep(0.8, 0.97, uClouds.z));
}
/** How much mist there is between the camera and a spot. It thins out with height. */
float mistTo(vec3 at) {
  if (uMist.x <= 0.0) return 0.0;
  vec3 way = at - cameraPosition;
  float far = length(way), k = way.y / ${MIST_TALL.toFixed(1)}, start = uMist.x * exp(clamp((uMist.y - cameraPosition.y) / ${MIST_TALL.toFixed(1)}, -30.0, 1.5));
  return start * far * (abs(k) < 1e-3 ? 1.0 : (1.0 - exp(-clamp(k, -30.0, 30.0))) / k);
}
`;
let taught = false;
/** Call before the first material is made. */
export function underAir() {
  if (taught) return;
  taught = true;
  const c = THREE.ShaderChunk as Record<string, string>, change = (chunk: string, from: string, to: string) => {
    if (!c[chunk]?.includes(from)) throw new Error("three.js draws light or haze differently now: air.ts needs another look");
    c[chunk] = c[chunk].replace(from, to);
  };
  c.shadowmap_pars_vertex = CORNER + c.shadowmap_pars_vertex;
  // Back from what the camera sees to a place in the world.
  c.shadowmap_vertex += `\n{ vec3 at_ = cameraPosition + mvPosition.xyz * mat3(viewMatrix); vSunny = sunnyAt(at_); vMist = mistTo(at_); }`;
  c.lights_pars_begin = `varying float vSunny;\n${c.lights_pars_begin}`;
  change("lights_pars_begin", "light.color = directionalLight.color;", "light.color = directionalLight.color * vSunny;");
  const lit = "#if defined(LAMBERT) || defined(PHONG) || defined(STANDARD) || defined(TOON)"; // the only ones with the corners' part
  c.fog_pars_fragment = `${lit}\nvarying float vMist;\n#else\nconst float vMist = 0.0;\n#endif\n${c.fog_pars_fragment}`;
  change("fog_fragment", "float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );", "float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth - vMist );");
  // Fog is water: greyer than the haze behind it.
  change("fog_fragment", "fogColor, fogFactor", "mix(fogColor, vec3(dot(fogColor, vec3(0.3, 0.6, 0.1))), 0.75 * (1.0 - exp(-vMist))), fogFactor");
  for (const kind of ["lambert", "phong", "toon", "standard", "physical"] as const) Object.assign(THREE.ShaderLib[kind].uniforms, { uClouds: { value: air.clouds }, uMist: { value: air.mist }, uGale: { value: air.gale } });
}
