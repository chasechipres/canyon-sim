// Puts a material's shader together the way three.js does for WebGL (WebGLProgram.js, WebGLPrograms.js and WebGLMaterials.js, three.js r188,
// MIT), so that whatever the app changes in it lands in the same places. Only the parts of three.js that this app uses are here.
import * as THREE from "three-itself";

/** What a shader depends on besides its material. */
export interface Around {
  /** Suns, those of them with shadows, and skies. */
  suns: number;
  shadows: number;
  skies: number;
  fog: boolean;
  /** Drawn to the screen, and not into a picture for later. */
  screen: boolean;
  toneMapping: THREE.ToneMapping;
  instanced: boolean;
  tinted: boolean;
  /** Names of what the shape has at each corner. */
  has: (name: string) => boolean;
}
export type Uniforms = Record<string, { value: unknown }>;
export interface Source { vertex: string; fragment: string; uniforms: Uniforms }

const LIBRARY: Record<string, string> = { MeshStandardMaterial: "physical", MeshPhysicalMaterial: "physical", MeshLambertMaterial: "lambert", MeshPhongMaterial: "phong", MeshBasicMaterial: "basic", MeshDepthMaterial: "depth", LineBasicMaterial: "basic", PointsMaterial: "points", SpriteMaterial: "sprite" };
type Any = THREE.MeshStandardMaterial & THREE.ShaderMaterial & THREE.MeshDepthMaterial & THREE.PointsMaterial & THREE.SpriteMaterial;
const PICTURES = ["map", "alphaMap", "normalMap", "emissiveMap", "roughnessMap", "metalnessMap", "aoMap", "bumpMap"] as const;

const includes = (s: string): string => s.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_, name: string) => {
  const chunk = (THREE.ShaderChunk as Record<string, string>)[name];
  if (chunk === undefined) throw new Error(`three.js has no piece of shader called ${name}`);
  return includes(chunk);
});
const LOOP = /#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g;
const unroll = (s: string) => s.replace(LOOP, (_, from: string, to: string, body: string) => Array.from({ length: Math.max(0, +to - +from) }, (_, k) => body.replace(/\[\s*i\s*\]/g, `[ ${+from + k} ]`).replace(/UNROLLED_LOOP_INDEX/g, String(+from + k))).join(""));

/** Everything about a material and what's around it that makes three.js write another shader. */
export function keyOf(m: THREE.Material, a: Around): string {
  const x = m as Any, given = m.customProgramCacheKey();
  return [LIBRARY[m.type] ?? `${x.vertexShader}${x.fragmentShader}`, given, JSON.stringify(m.defines ?? null), defines(x, a).join()].join("|");
}

function defines(m: Any, a: Around): string[] {
  const has = (on: unknown, ...names: string[]) => (on ? names : []), lit = m.lights !== false && LIBRARY[m.type] !== undefined;
  const colours = m.vertexColors && a.has("color");
  return [
    ...has(a.instanced, "USE_INSTANCING"), ...has(a.instanced && a.tinted, "USE_INSTANCING_COLOR"),
    ...has(m.fog && a.fog, "USE_FOG", "FOG_EXP2"),
    ...PICTURES.flatMap((p) => { const t = m[p] as THREE.Texture | null | undefined, name = p.toUpperCase(); return t ? [`USE_${name}`, `${name}_UV uv${t.channel || ""}`] : []; }),
    ...has(m.normalMap, "USE_NORMALMAP_TANGENTSPACE"),
    ...has(a.has("normal"), "HAS_NORMAL"), ...has(colours || a.tinted, "USE_COLOR"),
    ...has(a.has("uv1"), "USE_UV1"), ...has(a.has("tangent") && m.normalMap, "USE_TANGENT"),
    ...has(m.flatShading, "FLAT_SHADED"), ...has(m.side === THREE.DoubleSide, "DOUBLE_SIDED"), ...has(m.side === THREE.BackSide, "FLIP_SIDED"),
    ...has(lit && a.shadows, "USE_SHADOWMAP", "SHADOWMAP_TYPE_PCF"), ...has(m.sizeAttenuation, "USE_SIZEATTENUATION"),
    ...has(m.alphaToCoverage, "ALPHA_TO_COVERAGE"), ...has((m.alphaTest ?? 0) > 0, "USE_ALPHATEST"), ...has(m.premultipliedAlpha, "PREMULTIPLIED_ALPHA"),
    ...has(!m.transparent && m.blending === THREE.NormalBlending && !m.alphaToCoverage, "OPAQUE"),
    ...has(m.depthPacking, `DEPTH_PACKING ${m.depthPacking}`),
    ...has(a.screen && m.toneMapped && a.toneMapping !== THREE.NoToneMapping, "TONE_MAPPING"),
    `NUM_DIR_LIGHTS ${lit ? a.suns : 0}`, `NUM_DIR_LIGHT_SHADOWS ${lit ? a.shadows : 0}`, `NUM_HEMI_LIGHTS ${lit ? a.skies : 0}`, `SCREEN_ ${+a.screen}`,
  ];
}
const CURVES: Partial<Record<THREE.ToneMapping, string>> = { [THREE.LinearToneMapping]: "Linear", [THREE.ReinhardToneMapping]: "Reinhard", [THREE.CineonToneMapping]: "Cineon", [THREE.ACESFilmicToneMapping]: "ACESFilmic", [THREE.AgXToneMapping]: "AgX", [THREE.NeutralToneMapping]: "Neutral" };
/** Kinds of light the app has none of. */
const NONE = ["SUN_LIGHTS", "SPOT_LIGHTS", "SPOT_LIGHT_MAPS", "SPOT_LIGHT_COORDS", "RECT_AREA_LIGHTS", "POINT_LIGHTS", "SUN_LIGHT_SHADOWS", "SPOT_LIGHT_SHADOWS_WITH_MAPS", "SPOT_LIGHT_SHADOWS", "POINT_LIGHT_SHADOWS", "LIGHT_PROBE_GRIDS"];

export function assemble(material: THREE.Material, a: Around): Source {
  const m = material as Any, from = LIBRARY[m.type], lib = from ? THREE.ShaderLib[from as "basic"] : m;
  if (!from && !m.isShaderMaterial) throw new Error(`the WebGPU version can't draw a ${m.type} yet`);
  const s = { uniforms: (from ? THREE.UniformsUtils.clone(lib.uniforms) : m.uniforms) as Uniforms, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  m.onBeforeCompile(s as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  const list = defines(m, a), count = Object.fromEntries([...NONE.map((n) => [`NUM_${n}`, "0"]), ...list.filter((d) => d.startsWith("NUM_")).map((d) => d.split(" "))]) as Record<string, string>;
  const own = Object.entries(m.defines ?? {}).filter(([, v]) => v !== false).map(([k, v]) => `#define ${k} ${v}`), shared = [...own, ...list.filter((d) => !d.startsWith("NUM_")).map((d) => `#define ${d}`)];
  const ready = (code: string) => unroll(includes(code).replace(/\bNUM_[A-Z_]+\b/g, (n) => count[n] ?? n));
  const tone = list.includes("TONE_MAPPING"), instance = list.includes("USE_INSTANCING"), chunk = THREE.ShaderChunk as Record<string, string>;
  const vertex = [...shared, "#define texture2D texture", "uniform mat4 modelMatrix;\nuniform mat4 modelViewMatrix;\nuniform mat4 projectionMatrix;\nuniform mat4 viewMatrix;\nuniform mat3 normalMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;",
    instance ? "attribute mat4 instanceMatrix;" : "", list.includes("USE_INSTANCING_COLOR") ? "attribute vec3 instanceColor;" : "", "attribute vec3 position;\nattribute vec3 normal;\nattribute vec2 uv;",
    list.includes("USE_UV1") ? "attribute vec2 uv1;" : "", list.includes("USE_TANGENT") ? "attribute vec4 tangent;" : "", list.includes("USE_COLOR") && a.has("color") ? "attribute vec3 color;" : "", ready(s.vertexShader)].join("\n");
  const fragment = [...shared, "#define texture2D texture", "uniform mat4 viewMatrix;\nuniform vec3 cameraPosition;\nuniform bool isOrthographic;", ...(tone ? [chunk.tonemapping_pars_fragment, `vec3 toneMapping( vec3 color ) { return ${CURVES[a.toneMapping]}ToneMapping( color ); }`] : []),
    chunk.colorspace_pars_fragment, `vec4 linearToOutputTexel( vec4 value ) { return ${a.screen ? "sRGBTransferOETF( value )" : "value"}; }`, "float luminance( const in vec3 rgb ) { return dot( vec3( 0.2126, 0.7152, 0.0722 ), rgb ); }", ready(s.fragmentShader)].join("\n");
  return { vertex, fragment, uniforms: s.uniforms };
}

/** Pass a material's own settings on to its shader. */
export function refresh(material: THREE.Material, u: Uniforms) {
  const m = material as Any;
  if (m.isShaderMaterial) return;
  u.opacity.value = m.opacity;
  if (m.color) (u.diffuse.value as THREE.Color).copy(m.color);
  if (m.emissive) (u.emissive.value as THREE.Color).copy(m.emissive).multiplyScalar(m.emissiveIntensity);
  for (const p of PICTURES) {
    const t = m[p] as THREE.Texture | null | undefined;
    if (!t) continue;
    u[p].value = t;
    if (t.matrixAutoUpdate) t.updateMatrix();
    (u[`${p}Transform`]?.value as THREE.Matrix3 | undefined)?.copy(t.matrix);
  }
  if (m.normalMap) {
    (u.normalScale.value as THREE.Vector2).copy(m.normalScale);
    if (m.side === THREE.BackSide) (u.normalScale.value as THREE.Vector2).negate();
  }
  if (m.alphaTest > 0) u.alphaTest.value = m.alphaTest;
  if (u.metalness && m.metalness !== undefined) u.metalness.value = m.metalness;
  if (u.roughness && m.roughness !== undefined) u.roughness.value = m.roughness;
}
