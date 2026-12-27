// Close-up ground, laid over the aerial photo: grass, dirt, gravel, rock, leaf litter, asphalt and stones, photographed
// in Blender (models/ground_surfaces.py). The photo keeps its say: it sets the colour and, with the slope, the map's roads
// and the measured trees, which surface goes where. The surfaces only add light, shade and bumps, and have faded out by
// 140 m, where the photo is sharp enough by itself.
import type * as THREE from "three";
import type { Cover } from "./cover.ts";

const GLSL = /* glsl */ `
uniform highp sampler2DArray uGround;
uniform sampler2D uCover;
uniform vec3 uCoverAt;
/** One surface at a spot in metres: light, and which way it leans. Two copies, turned and shifted, keep it from repeating. */
vec3 lay(int layer, vec2 at, vec2 dx, vec2 dy, float pick) {
  if (layer == 4) { at *= 0.55; dx *= 0.55; dy *= 0.55; } // bedrock comes in bigger pieces
  vec3 a = textureGrad(uGround, vec3(at * 0.5, float(layer)), dx * 0.5, dy * 0.5).rgb;
  #ifdef RICH
  const mat2 turned = mat2(0.8, 0.6, -0.6, 0.8);
  vec3 b = textureGrad(uGround, vec3(turned * at * 0.43 + 0.37, float(layer)), turned * dx * 0.43, turned * dy * 0.43).rgb;
  b.gb = (b.gb - 0.5) * turned + 0.5; // leans turn back with it
  a = mix(a, b, smoothstep(-0.12, 0.12, pick + 0.5 * (b.r - a.r)));
  #endif
  return vec3(a.r * 2.0, a.gb * 2.0 - 1.0);
}
/** Changes the ground's colour and slope close by. \`flat_\` is the photo blurred over a few metres. */
void groundDetail(inout vec3 ground, inout vec3 up, vec3 flat_, vec3 spot, float far, vec3 dx3, vec3 dy3) {
  vec2 at = spot.xz, dx = dx3.xz, dy = dy3.xz;
  float share = 1.0 - smoothstep(70.0, 140.0, far);
  float light = dot(flat_, vec3(0.3, 0.6, 0.1)) + 0.002, top = max(flat_.r, max(flat_.g, flat_.b)), low = min(flat_.r, min(flat_.g, flat_.b));
  float dull = 1.0 - smoothstep(0.16, 0.36, (top - low) / (top + 0.002)), leafy = smoothstep(-0.02, 0.10, (flat_.g - flat_.r) / light);
  vec4 cover = vec4(0.0);
  vec2 c = (at - uCoverAt.xy) / uCoverAt.z;
  float patches = noise(at * 0.31), ragged = noise(at * 1.7);
  float inside = 1.0 - smoothstep(0.85, 1.0, max(abs(c.x), abs(c.y)));
  cover = texture2D(uCover, c * 0.5 + 0.5) * inside;
  float road = smoothstep(0.35, 0.65, cover.r + 0.25 * (ragged - 0.5)), under = smoothstep(0.25, 0.65, cover.b + 0.4 * (ragged - 0.5)) * (1.0 - road);
  // How well each surface suits this spot. The best two are drawn, the higher bits of one showing through the other.
  float w[8];
  w[0] = 0.55 + 0.35 * (patches - 0.5) - 0.7 * leafy;                                          // dry grass
  w[1] = 0.15 + 0.75 * leafy + 0.2 * (patches - 0.5);                                          // green grass
  w[2] = 0.36 + 0.6 * (0.5 - patches) + 0.5 * smoothstep(0.2, 0.42, light) - 0.5 * leafy;      // bare dirt
  w[3] = 0.12 + 0.35 * dull * smoothstep(0.12, 0.3, light) + 1.6 * road * (1.0 - smoothstep(0.3, 0.7, cover.g)); // gravel
  w[4] = 0.05 + 1.5 * smoothstep(0.80, 0.62, up.y) + 0.35 * dull * smoothstep(0.95, 0.85, up.y); // rock
  w[5] = 0.05 + 0.95 * under;                                                                  // fallen leaves
  w[6] = 2.2 * road * max(smoothstep(0.3, 0.7, cover.g), dull * (1.0 - smoothstep(0.16, 0.26, light)));  // asphalt
  w[7] = 0.22 + 0.55 * smoothstep(0.93, 0.78, up.y) + 0.35 * (noise(at * 0.13 + 7.0) - 0.4) - 0.3 * leafy; // stones in soil
  for (int k = 0; k < 6; k++) if (k != 3) w[k] -= 1.2 * road;
  w[7] -= 1.2 * road;
  int first = 0, second = 1;
  for (int k = 1; k < 8; k++) if (w[k] > w[first]) first = k;
  if (first == 0) second = 1; else second = 0;
  for (int k = 0; k < 8; k++) if (k != first && w[k] > w[second]) second = k;
  if (up.y < 0.6) { // on a cliff, seen from the side rather than from above
    bool ew = abs(up.x) > abs(up.z);
    at = ew ? spot.zy : spot.xy; dx = ew ? dx3.zy : dx3.xy; dy = ew ? dy3.zy : dy3.xy;
  }
  float pick = noise(at * 0.45 + 31.0) - 0.5;
  vec3 a = lay(first, at, dx, dy, pick), b = lay(second, at, dx, dy, pick);
  float over = smoothstep(-0.14, 0.14, (w[second] - w[first]) + 0.35 * (b.x - a.x)) * smoothstep(0.35, 0.12, w[first] - w[second]);
  vec3 s = mix(a, b, over);
  // Soil and stone pictures are softer than grass: bring them up to the same strength.
  float loud = first == 2 || first == 3 || first == 6 || first == 7 ? 1.9 : 1.25;
  s.x = max(0.15, 1.0 + loud * (s.x - 1.0));
  // The photo's own colours up close: smooth, and without its red and purple smears where sharpening went wrong.
  vec3 calm = mix(ground, flat_, 0.55);
  calm.b = min(calm.b, calm.g * 0.98);
  calm.r = clamp(calm.r, calm.g * 0.72, calm.g * 1.5);
  calm /= 1.0 + 0.9 * max(0.0, light - 0.22); // pale ground in the photo is brighter than the sun here would make it
  float litter = first == 5 ? 1.0 - over : second == 5 ? over : 0.0;
  calm = mix(calm, vec3(0.115, 0.085, 0.055) * (0.6 + 2.2 * light), 0.7 * litter);
  float sunny = 0.62 + 0.38 * s.x; // the shade between pieces is already dark: don't lose all of it to bright sun
  ground = mix(ground, calm * s.x * sunny, share);
  up = normalize(up + share * 0.6 * loud * vec3(s.y, 0.0, -s.z));
}`;

const HOOK = "float near = 1.0 - smoothstep(60.0, 420.0, far);";

/** The one change made to the ground's own shader (terrain.ts). */
export function groundDetail(surface: THREE.DataArrayTexture, cover: Cover, light: boolean) {
  return (s: THREE.WebGLProgramParametersWithUniforms) => {
    if (!s.fragmentShader.includes(HOOK)) throw new Error("the ground's shader has changed: groundDetail.ts needs another look");
    Object.assign(s.uniforms, cover.uniforms, { uGround: { value: surface } });
    s.fragmentShader = s.fragmentShader
      .replace("void main() {", `${light ? "" : "#define RICH\n"}${GLSL}\nvoid main() {`)
      .replace(HOOK, `float close = 1.0 - smoothstep(70.0, 140.0, far);
vec3 stepX = dFdx(vAt), stepY = dFdy(vAt);
vec2 wideX = 8.0 * dFdx(vTileAt), wideY = 8.0 * dFdy(vTileAt); // three sizes softer
if (close > 0.0 && !buried) groundDetail(ground, up, season(textureGrad(uPhoto, vTileAt, wideX, wideY).rgb), vAt, far, stepX, stepY);
float near = (1.0 - smoothstep(60.0, 420.0, far)) * (1.0 - close);`);
  };
}
