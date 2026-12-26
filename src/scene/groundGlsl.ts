// Shader pieces shared by everything that stands on the ground: noise, and the look of the season.
export const NOISE_GLSL = /* glsl */ `
float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

/** The photo was taken on 9 July. Everything else is a tint on top of it: an estimate, for looks only. */
export interface Season {
  /** Green grass of May and June, turned leaves of late September, bare branches: each 0..1. */
  uSpring: { value: number };
  uFall: { value: number };
  uBare: { value: number };
}
export const makeSeason = (): Season => ({ uSpring: { value: 0 }, uFall: { value: 0 }, uBare: { value: 0 } });

/** season(colour) tints the ground; leaves(colour, 0..1) tints one tree, each a little different. */
export const SEASON_GLSL = /* glsl */ `
uniform float uSpring, uFall, uBare;
vec3 leaves(vec3 c, float own) {
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  vec3 turned = mix(vec3(1.75, 0.62, 0.2), vec3(1.7, 1.15, 0.25), own) * l * 1.25; // maple and oak red to aspen gold
  c = mix(c, turned, uFall * smoothstep(0.0, 0.35, uFall + own * 0.5 - 0.25));
  return mix(c, l * vec3(1.25, 1.02, 0.86), uBare * 0.85);
}
vec3 season(vec3 c) {
  float l = dot(c, vec3(0.3, 0.6, 0.1)), green = smoothstep(-0.01, 0.05, (c.g - c.r) + 0.3 * (c.g - c.b)), leafy = green * smoothstep(0.012, 0.05, l);
  c = mix(c, leaves(c, 0.45), leafy);
  float dry = smoothstep(0.02, 0.16, c.r - c.b) * (1.0 - green);
  return mix(c, l * vec3(0.72, 1.12, 0.45), dry * uSpring * 0.7);
}
`;
