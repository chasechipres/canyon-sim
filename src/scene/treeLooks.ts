// How trees are drawn. Two looks: a simple one that's ready at once, made of cards of drawn leaves, and a detailed one
// from the Blender models, with a full tree close by, a lighter one further out, and bark, twigs and leaves that glow
// when the sun is behind them. Past those, both use flat pictures of the same trees, lit like the real thing.
import * as THREE from "three";
import { SEASON_GLSL } from "./groundGlsl.ts";
import type { Plants, TreeKind } from "./models.ts";
import { BUMP, FRAME, LEAF_PX, SHAPES, TILTS, leafTexture, photograph, treeShapes } from "./treeModels.ts";

/** One level of detail: up to `reach` metres away, or fewer if there are more triangles than `most`. */
export interface Level {
  reach: number;
  most: number;
  /** One for each of SHAPES, as are the materials. */
  shapes: THREE.BufferGeometry[];
  mats: THREE.Material[];
  shades: THREE.Material[];
}
export interface TreeLook {
  /** Nearest first. */
  levels: Level[];
  far: THREE.Material;
  farShade: THREE.Material;
}
const KINDS: TreeKind[] = ["conifer", "oak", "aspen", "maple"];
/** Adds what every tree material needs: season, snow and where the camera is. */
type Dress = <M extends THREE.Material>(mat: M, key: string, change: (s: THREE.WebGLProgramParametersWithUniforms) => void) => M;

const INSTANCE = /* glsl */ `
attribute vec4 aAt, aTint;
attribute vec2 aShape;
uniform float uSnow;
varying vec3 vLeaf, vBark;
varying float vUp, vBare;
varying vec2 vPic, vTone;`;
const COLOUR = /* glsl */ `
vec3 leaf = pow(aTint.rgb, vec3(2.2));
float own = aTint.a;
// Many crowns are in shade in the photo, or show ground through the leaves. All were green in it, so lean on what's known
// of their kind for the colour, and on the photo for how light and how yellow each one is.
{
  float light = clamp(dot(leaf, vec3(0.3, 0.6, 0.1)), 0.035, 0.16);
  vec3 kind = aShape.y < 1.5 ? vec3(0.5, 0.88, 0.46) * mix(0.055, light, 0.45) : (aShape.y < 3.5 ? vec3(0.82, 1.15, 0.38) : aShape.y < 5.5 ? vec3(0.72, 1.18, 0.42) : vec3(0.74, 1.2, 0.34)) * mix(0.085, light, 0.7);
  leaf = mix(kind, leaf * light / max(0.01, dot(leaf, vec3(0.3, 0.6, 0.1))), 0.35);
}
bool aspen = aShape.y > 3.5 && aShape.y < 5.5;
if (aShape.y > 1.5) leaf = leaves(leaf, aspen ? 0.6 + 0.4 * own : aShape.y > 5.5 ? 0.35 * own : 0.25 + 0.4 * own); // maples turn reddest
vBark = aspen ? vec3(0.46, 0.45, 0.4) : vec3(0.16, 0.13, 0.1); // aspens are pale
// From November to May only twigs stand where the leaves were, and a few dry leaves on the oaks.
vBare = aShape.y > 1.5 ? uBare * (aShape.y < 3.5 ? 0.88 : 1.0) : 0.0;
leaf = mix(leaf, vec3(0.15, 0.115, 0.14) * (0.85 + 0.3 * own), 0.85 * vBare);
leaf = mix(leaf, vec3(0.3, 0.285, 0.3), 0.6 * uSnow * vBare); // snow on the twigs
vLeaf = leaf * (0.8 + 0.45 * own) * mix(vec3(1.0), vec3(0.8, 0.64, 0.66), smoothstep(300.0, 2200.0, distance(cameraPosition, aAt.xyz))); // from afar, as dark as woods in the photo (by eye)`;
const SHADE = (leafy = "mix(vBark, vLeaf * (0.4 + 1.9 * tone.x), tone.y)") => /* glsl */ `
vec3 leafy = ${leafy};
leafy = mix(leafy, vec3(0.9, 0.93, 0.97), uSnow * smoothstep(0.35, 0.8, tone.x) * 0.75);
diffuseColor.rgb = leafy;`;
/** What's left of a crown once its leaves are down: gaps the size of a sprig, the same ones from anywhere. */
const TWIGS = /* glsl */ `
if (vBare > 0.01 && fract(sin(dot(floor(vPic * 40.0), vec2(12.99, 78.23))) * 43758.5) < 0.62 * vBare) discard;`;
/** Leaves thin out in small versions of the texture; this keeps crowns full. */
const ALPHA = (map: string, px: string) => /* glsl */ `
vec2 dx = dFdx(vPic * ${px}), dy = dFdy(vPic * ${px});
float small = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
vec4 pic = texture2D(${map}, vPic);
if (pic.a * (1.0 + 0.3 * small) < 0.42) discard;`;

/** Turn a flat card toward whoever looks: the camera, or the sun when shadows are drawn. */
const CARD = (light: boolean) => /* glsl */ `
vec3 mid = aAt.xyz + vec3(0.0, aAt.w * 0.5, 0.0);
vec3 toEye = ${light ? "vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2])" : "normalize(uEye - mid)"};
float gone = distance(aAt.xz, uNearAt.xz) < uNearAt.w ? 0.0 : 1.0 - smoothstep(uFar * 0.75, uFar, distance(aAt.xz, uEye.xz));
toEye.y = max(toEye.y, 0.02);
toEye = normalize(toEye);
vec3 across = normalize(vec3(toEye.z, 0.0, -toEye.x)), upward = cross(toEye, across);
float tilt = degrees(asin(toEye.y)), row = clamp(floor((tilt - 4.0) / 26.0 + 0.5 + 0.35 * (aTint.a - 0.5)), 0.0, ${TILTS.length - 1}.0);
float R = aShape.x * gone, H = aAt.w * gone;
vec2 half2 = vec2(${FRAME} * R, 0.5 * (H * sqrt(1.0 - toEye.y * toEye.y) + ${2 * FRAME} * R * toEye.y));
float mirror = fract(aTint.a * 7.31) < 0.5 ? -1.0 : 1.0;
transformed = aAt.xyz + vec3(0.0, H * 0.5, 0.0) + across * position.x * half2.x + upward * position.y * half2.y;
vPic = (vec2(aShape.y, row) + vec2(0.5 + 0.496 * position.x * mirror, 0.5 + 0.496 * position.y)) / vec2(${SHAPES.length}.0, ${TILTS.length}.0);
vUp = 0.5 + 0.5 * position.y;`;
const NEAR_TURN = /* glsl */ `float ang = aTint.a * 43.98; mat2 turn = mat2(cos(ang), sin(ang), -sin(ang), cos(ang));`;
const NEAR_NORMAL = /* glsl */ `
${NEAR_TURN}
vec3 objectNormal = normal;
objectNormal.xz = turn * objectNormal.xz;`;
const NEAR_PLACE = /* glsl */ `
{
  ${NEAR_TURN}
  transformed.xz = turn * transformed.xz * aShape.x;
  transformed.y *= aAt.w;
  transformed += aAt.xyz;
}
vPic = uv;
vTone = aTone;
vUp = position.y;`;
const FRAGMENT = /* glsl */ `
uniform float uSnow;
varying vec3 vLeaf, vBark;
varying float vUp, vBare;
varying vec2 vPic, vTone;`;

const NEAR_VERTEX = (s: THREE.WebGLProgramParametersWithUniforms) => {
  s.vertexShader = s.vertexShader
    .replace("#include <common>", `#include <common>\nattribute vec2 aTone;${INSTANCE}${SEASON_GLSL}`)
    .replace("#include <beginnormal_vertex>", NEAR_NORMAL)
    .replace("#include <begin_vertex>", `#include <begin_vertex>\n${COLOUR}\n${NEAR_PLACE}`);
};
/** Crowns lean and rock in the wind, the tips most: by eye. Their shadows stand still. */
const SWAY = (s: THREE.WebGLProgramParametersWithUniforms) => {
  s.vertexShader = s.vertexShader.replace("void main() {", "uniform vec4 uGale;\nvoid main() {").replace("#include <project_vertex>", `{
  float blow = length(uGale.xy), high = transformed.y - aAt.y, own_ = aTint.a * 31.0;
  if (blow > 0.3) transformed.xz += uGale.xy / blow * min(blow, 22.0) * high * high * 0.00022 * (1.0 + 0.9 * sin(uGale.z * 1.9 + own_ + dot(aAt.xz, uGale.xy / blow) * -0.06) + 0.35 * sin(uGale.z * 5.3 + own_ * 3.0 + high));
}
#include <project_vertex>`);
};
const nearShade = (dress: Dress, key: string, leaf: THREE.Texture) => dress(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), key, (s) => {
  s.uniforms.uLeaf = { value: leaf };
  NEAR_VERTEX(s);
  s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uLeaf;\nvarying vec2 vPic;").replace("#include <map_fragment>", "if (texture2D(uLeaf, vPic).a < 0.3) discard;");
});

/** The flat pictures. `glow` is how much sun comes through the leaves from behind, for the detailed look. */
function distant(dress: Dress, pics: { tone: THREE.Texture; facing: THREE.Texture }, cell: number, key: string, fine: boolean): Pick<TreeLook, "far" | "farShade"> {
  const vertex = (light: boolean, extra = "") => (s: THREE.WebGLProgramParametersWithUniforms) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>${INSTANCE}\nuniform vec4 uNearAt;\nuniform vec3 uEye;\nuniform float uFar;${light ? "" : "\nvarying vec3 vAcross, vUpward, vToEye;\nvarying float vMirror;"}${SEASON_GLSL}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${COLOUR}\n${CARD(light)}${extra}`);
  };
  const far = dress(new THREE.MeshStandardMaterial({ roughness: 1 }), `${key} far`, (s) => {
    Object.assign(s.uniforms, { uTone: { value: pics.tone }, uFacing: { value: pics.facing } });
    vertex(false, "\nvAcross = across;\nvUpward = upward;\nvToEye = toEye;\nvMirror = mirror;")(s);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform sampler2D uTone, uFacing;\nvarying vec3 vAcross, vUpward, vToEye;\nvarying float vMirror;${FRAGMENT}`)
      .replace("#include <map_fragment>", `${ALPHA("uTone", `vec2(${SHAPES.length}.0, ${TILTS.length}.0) * ${cell}.0`)}\n// Bare crowns let what's behind them through. Single twigs would only glitter from here, and further off so would these gaps: there it's a paler crown.\nfloat tiny = smoothstep(0.8, 2.2, small);
if (vBare > 0.01 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < vBare * 0.42 * (1.0 - tiny)) discard;\nvec2 tone = pic.rg / pic.a; // the background is black: take it back out\n${SHADE(fine ? "mix(vBark * 1.3 * tone.x, vLeaf * vec3(0.87, 0.98, 0.56) * (0.25 + 2.3 * tone.x), tone.y)" : undefined)}\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.6, 0.62, 0.66), 0.4 * vBare * tiny * uSnow);`)
      .replace("#include <normal_fragment_maps>", `
vec4 turned = texture2D(uFacing, vPic);
vec3 facing = turned.xyz / max(turned.a, 0.01) * 2.0 - 1.0;
normal = normalize((viewMatrix * vec4(vAcross * facing.x * vMirror + vUpward * facing.y + vToEye * facing.z, 0.0)).xyz);`);
    if (fine) s.fragmentShader = s.fragmentShader.replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>
float behind = pow(saturate(0.35 - 0.65 * dot(normal, directLight.direction)), 1.3) * tone.y;
reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(0.17, 0.2, 0.12) * behind * RECIPROCAL_PI;
reflectedLight.indirectDiffuse *= 1.05;`);
  });
  const farShade = dress(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), `${key} far shade`, (s) => {
    s.uniforms.uTone = { value: pics.tone };
    vertex(true)(s);
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D uTone;\nvarying vec2 vPic;").replace("#include <map_fragment>", "if (texture2D(uTone, vPic).a < 0.3) discard;");
  });
  return { far, farShade };
}

export function plainLook(renderer: THREE.WebGLRenderer, dress: Dress, light: boolean): TreeLook {
  const leaf = leafTexture(), shapes = treeShapes(!light), cell = light ? 192 : 256;
  const pics = photograph(renderer, (light ? treeShapes(true) : shapes).map((shape) => ({ shape, leaf })), cell);
  const mat = dress(new THREE.MeshStandardMaterial({ roughness: 1, side: THREE.DoubleSide }), "tree near", (s) => {
    s.uniforms.uLeaf = { value: leaf };
    NEAR_VERTEX(s);
    SWAY(s);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform sampler2D uLeaf;${FRAGMENT}`)
      .replace("#include <map_fragment>", `${ALPHA("uLeaf", `vec2(${LEAF_PX.join(".0, ")}.0)`)}${TWIGS}\nvec2 tone = vec2(pic.r * vTone.x, vTone.y);${SHADE()}`)
      .replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;"); // light the crown as one mass, both sides of a leaf alike
  });
  const shade = nearShade(dress, "tree near shade", leaf);
  return { levels: [{ reach: light ? 85 : 150, most: Infinity, shapes, mats: shapes.map(() => mat), shades: shapes.map(() => shade) }], ...distant(dress, pics, cell, "tree", false) };
}

/** For each kind: how the picture's grey turns into light and shade (a power, then a gain), the colour of the sun coming
 * through its leaves, and how solid a sprig looks once it's too far off to see single leaves. */
const LEAFY: Record<TreeKind, { deep: [number, number]; glow: [number, number, number]; solid: number }> = {
  conifer: { deep: [1.5, 3.6], glow: [0.4, 0.45, 0.25], solid: 0.85 },
  aspen: { deep: [2, 1.75], glow: [0.42, 0.56, 0.3], solid: 0.62 },
  oak: { deep: [1.8, 1.75], glow: [0.36, 0.46, 0.24], solid: 0.62 },
  maple: { deep: [1.8, 1.8], glow: [0.44, 0.56, 0.28], solid: 0.62 },
};

function fineMaterial(dress: Dress, kind: TreeKind, { leaf, bumps }: Plants): THREE.Material {
  const { deep, glow, solid } = LEAFY[kind];
  return dress(new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide, alphaToCoverage: true }), `fine ${kind}`, (s) => {
    Object.assign(s.uniforms, { uLeaf: { value: leaf }, uBumps: { value: bumps } });
    NEAR_VERTEX(s);
    SWAY(s);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform sampler2D uLeaf, uBumps;${FRAGMENT}${BUMP}`)
      .replace("#include <map_fragment>", `
vec2 across = vec2(textureSize(uLeaf, 0)), dx = dFdx(vPic * across), dy = dFdy(vPic * across);
float small = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
vec4 pic = texture2D(uLeaf, vPic);
// Keep crowns full as the picture shrinks with distance, and let the edge of a leaf be partly clear.
float edge = pic.a * (1.0 + 0.25 * small);
edge = mix(clamp((edge - 0.45) / max(fwidth(edge), 0.0001) + 0.5, 0.0, 1.0), smoothstep(0.12, ${solid}, edge), clamp(small, 0.0, 1.0));
if (edge < 0.05) discard;
diffuseColor.a = edge;
bool wood = vTone.y < 0.5;
float shaded = clamp(vTone.x, 0.0, 1.25); // on slivers thinner than a pixel the card's shade can run far past its ends
vec3 flat_ = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
if (!wood && !(abs(dot(flat_, normalize(vViewPosition))) > 0.16 + 0.12 * pic.b)) discard; // a card seen edge-on is only a streak
if (!wood && (vBare > 0.6 || (pic.g > 0.12 && pic.b * 0.5 < vBare))) discard; // the leaves are down, the branches stay
if (!wood) pic.r = pow(pic.r, ${deep[0].toFixed(2)}) * ${deep[1].toFixed(2)};
vec2 tone = vec2(pic.r * shaded, vTone.y);
// Bark has its own colour; twigs among the leaves are brown; each leaf is a little different.
vec3 ownLeaf = vLeaf * mix(vec3(0.72, 0.92, 0.55), vec3(1.02, 1.06, 0.55), pic.b);
${SHADE("wood ? pow(pic.rgb, vec3(2.2)) * shaded * 1.3 : mix(vec3(0.16, 0.12, 0.085) * (0.3 + tone.x), ownLeaf * (0.05 + 2.4 * tone.x), smoothstep(0.2, 0.6, pic.g))")}`)
      .replace("#include <normal_fragment_begin>", `vec3 normal = normalize(vNormal);
vec3 nonPerturbedNormal = normal;
normal = bumped(uBumps, vPic, vViewPosition, normal, wood ? 1.0 : 1.25);`)
      .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>
// Sun through the leaves: thin leaves glow yellow-green when lit from behind, and pass light on to their neighbours.
if (!wood) {
  reflectedLight.indirectDiffuse *= 1.35;
  float behind = pow(saturate(0.35 - 0.65 * dot(normal, directLight.direction)), 1.3);
  reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(${glow}) * behind * RECIPROCAL_PI;
}`);
  });
}

/** The Blender trees. On phones the full trees stay closer and there are fewer of them, however thick the woods. */
export function fineLook(renderer: THREE.WebGLRenderer, dress: Dress, light: boolean, trees: Record<TreeKind, Plants>): TreeLook {
  const mats = Object.fromEntries(KINDS.map((k) => [k, fineMaterial(dress, k, trees[k])])), shades = Object.fromEntries(KINDS.map((k) => [k, nearShade(dress, "tree near shade", trees[k].leaf)]));
  const level = (name: "near" | "mid", reach: number, most: number): Level => ({
    reach, most, mats: SHAPES.map((k) => mats[k]), shades: SHAPES.map((k) => shades[k]),
    shapes: SHAPES.map((k, i) => {
      const g = trees[k].shapes.get(`${k}${i % 2}-${name}`);
      if (!g) throw new Error(`${k}${i % 2}-${name} isn't in the model file`);
      return g;
    }),
  });
  const levels = [level("near", light ? 22 : 45, light ? 150e3 : 1.2e6), level("mid", light ? 85 : 150, light ? 150e3 : 900e3)], cell = light ? 192 : 256;
  const pics = photograph(renderer, SHAPES.map((k, i) => {
    const [power, gain] = LEAFY[k].deep;
    // The same sum as up close, turned round so the far shader ends up at the same brightness.
    return { shape: levels[0].shapes[i], leaf: trees[k].leaf, bumps: trees[k].bumps, tone: `vec4(vTone.y < 0.5 ? dot(t.rgb, vec3(0.33)) * vTone.x : (0.05 + ${(2.76 * gain).toFixed(2)} * pow(t.r, ${power.toFixed(2)}) * vTone.x * vTone.x - 0.4) / 1.9, vTone.y * smoothstep(0.2, 0.6, t.g), 0.0, 1.0)` };
  }), cell, 0.25);
  return { levels, ...distant(dress, pics, cell, "fine", true) };
}
