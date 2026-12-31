// The film look, which can be turned on and off: a computed sky with the weather's clouds, haze that the sun shines
// through, shadows from metres to kilometres away, shade in corners, and the exposure, colours and motion blur of a
// camera. It changes light and air only. Nothing on the map is touched, and the plain look comes back as it was.
// It's one pass of the view's composer, in place of the plain look's passes, and draws the scene into the buffer it's
// given, distances included. So whatever lays more over the finished picture finds both where they were.
import * as THREE from "three";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { reaches, type Patch } from "../map/tiles.ts";
import { CLEARER, MIST_TALL, air } from "./air.ts";
import { Due } from "./due.ts";
import { SkyPicture } from "./filmSky.ts";
import { shadowPicture } from "./spare.ts";
import type { Sky } from "./sky.ts";

/** What can be turned on by itself, to see what each part does. */
export interface FilmParts {
  sky: boolean;
  shadows: boolean;
  haze: boolean;
  corners: boolean;
  grade: boolean;
  blur: boolean;
  /** Graded roads and tall grass beside them, close to the camera (roadside.ts). */
  roadside: boolean;
}
export const ALL_PARTS: FilmParts = { sky: true, shadows: true, haze: true, corners: true, grade: true, blur: true, roadside: true };

// Three shadow pictures of one sun: crisp around the camera, softer to a few hundred metres, and whole hills. three.js
// would count them as three suns, so its lighting code is taught that the second and third only bring shadows. With one
// light, as in the plain look, it stays as it was.
const REACH = [70, 420, 4200], /** Seconds between two drawings of each at the least, unless the camera or the sun has moved on: by eye. */ LEAST = [0.1, 0.3, 0.8], LOOP = "#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )";
const CASCADE = /* glsl */ `
#if NUM_DIR_LIGHTS > 2 && defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 2 && defined( RE_Direct )
  getDirectionalLightInfo( directionalLights[ 0 ], directLight );
  if ( directLight.visible && receiveShadow ) {
    vec2 q0 = abs( vDirectionalShadowCoord[ 0 ].xy * 2.0 - 1.0 ), q1 = abs( vDirectionalShadowCoord[ 1 ].xy * 2.0 - 1.0 );
    float out0 = smoothstep( 0.8, 0.98, max( q0.x, q0.y ) ), out1 = smoothstep( 0.8, 0.98, max( q1.x, q1.y ) ), lit = 1.0;
    #define SUN_SHADE( k ) getShadow( directionalShadowMap[ k ], directionalLightShadows[ k ].shadowMapSize, directionalLightShadows[ k ].shadowIntensity, directionalLightShadows[ k ].shadowBias, directionalLightShadows[ k ].shadowRadius, vDirectionalShadowCoord[ k ] )
    if ( out0 > 0.0 && out1 > 0.0 ) lit = SUN_SHADE( 2 );
    if ( out0 > 0.0 && out1 < 1.0 ) lit = mix( SUN_SHADE( 1 ), lit, out1 );
    if ( out0 < 1.0 ) lit = mix( SUN_SHADE( 0 ), lit, out0 );
    directLight.color *= lit;
  }
  // Leaves, grass and dirt don't mirror a low sun the way smooth things do; without this they'd turn white against it.
  // Only some materials have a roughness.
#ifdef STANDARD
  material.specularF90 *= 1.0 - 0.92 * smoothstep( 0.45, 0.75, material.roughness );
#endif
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
#elif ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )`;
function teach() {
  const c = THREE.ShaderChunk as Record<string, string>;
  if (c.lights_fragment_begin.includes("SUN_SHADE")) return;
  if (!c.lights_fragment_begin.includes(LOOP)) throw new Error("three.js lights its materials differently now: film.ts needs another look");
  c.lights_fragment_begin = c.lights_fragment_begin.replace(LOOP, CASCADE);
}

const VERTEX = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }";
/** World position from the depth picture, and the sky in a direction. */
const COMMON = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
varying vec2 vUv;
uniform highp sampler2D uDepth;
uniform sampler2D uSky;
uniform mat4 uBack;
uniform vec3 uEye, uToSun;
vec3 worldAt(vec2 uv, float d) { vec4 p = uBack * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
vec3 skyAt(vec3 d, float blur) { return textureLod(uSky, vec2(atan(d.x, -d.z) / 6.2831853 + 0.5, sqrt(clamp(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.0, 1.0))), blur).rgb; }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// Haze thins out with height, so hills far off stand in it and peaks rise out of it.
const float TALL = 650.0;
float airUpTo(vec3 from, vec3 dir, float far, float base, float thick) {
  float k = dir.y / TALL, start = thick * exp(-max(from.y - base, -200.0) / TALL);
  return start * (abs(k * far) < 1e-4 ? far : (1.0 - exp(-k * far)) / k);
}`;

/** Half size: shade in corners, and how much of the air on the way to each spot the sun reaches. */
const AIR = /* glsl */ `
${COMMON}
uniform sampler2DShadow uShade0, uShade1, uShade2;
uniform mat4 uShadeAt[3];
uniform vec2 uPx;
uniform float uBase, uThick, uCorners, uShafts, uTick;
/** Where the sun reaches, at a place in each of the three shadow pictures. */
float lit(vec3 a, vec3 b, vec3 c) {
  if (all(lessThan(abs(a.xy - 0.5), vec2(0.49)))) return texture(uShade0, vec3(a.xy, a.z - 0.00001));
  if (all(lessThan(abs(b.xy - 0.5), vec2(0.49)))) return texture(uShade1, vec3(b.xy, b.z - 0.00003));
  if (all(lessThan(abs(c.xy - 0.5), vec2(0.49)))) return texture(uShade2, vec3(c.xy, c.z - 0.0001));
  return 1.0;
}
/** The ground seen in one pixel of the full-size picture. The middle of a half-size pixel lies on the line between two of those, and there it's
 * up to rounding which one a graphics chip reads: on an iPhone whole rows went one way or the other, and showed as dark and light lines. */
vec3 seenAt(vec2 pixel) {
  vec2 at = floor(pixel);
  return worldAt((at + 0.5) * uPx, texelFetch(uDepth, clamp(ivec2(at), ivec2(0), textureSize(uDepth, 0) - 1), 0).r);
}
void main() {
  vec2 here = floor(gl_FragCoord.xy) * 2.0 + 0.5;
  float d = texelFetch(uDepth, ivec2(here), 0).r;
  vec3 p = seenAt(here), ray = p - uEye;
  float far = length(ray), dice = ign(gl_FragCoord.xy);
  ray /= far;
  float open = 1.0;
  if (uCorners > 0.0 && d < 1.0 && far < 1500.0) {
    vec3 px = seenAt(here + vec2(1.0, 0.0)) - p, qx = p - seenAt(here - vec2(1.0, 0.0)), py = seenAt(here + vec2(0.0, 1.0)) - p, qy = p - seenAt(here - vec2(0.0, 1.0));
    vec3 n = normalize(cross(dot(px, px) < dot(qx, qx) ? px : qx, dot(py, py) < dot(qy, qy) ? py : qy));
    if (dot(n, ray) > 0.0) n = -n;
    // Reaches further for things further off: grass at your feet, whole trees across the canyon.
    float reach = clamp(far * 0.03, 0.5, 14.0), size = reach / far * 0.9, shut = 0.0;
    for (int k = 0; k < 10; k++) {
      float r = sqrt((float(k) + 0.5 + 0.5 * dice) / 10.5), a = float(k) * 2.39996 + dice * 6.2832;
      vec3 q = seenAt(here + vec2(cos(a), sin(a)) * r * size / uPx.x) - p;
      float l = length(q);
      shut += max(0.0, dot(n, q) / (l + 0.001) - 0.12) * (1.0 - smoothstep(reach * 0.6, reach * 1.8, l));
    }
    open = pow(clamp(1.0 - shut * 0.21, 0.0, 1.0), 1.4);
    open = mix(open, 1.0, smoothstep(900.0, 1500.0, far));
  }
  float sun = 1.0;
  if (uShafts > 0.0) {
    // More steps close by, where shafts of light between trees are narrow.
    float end = min(far, 5000.0), got = 0.0, all_ = 0.0, was = 0.0;
    // Where the way there begins in each shadow picture, and how it goes on a metre at a time: they're flat, so it stays straight.
    vec3 a = (uShadeAt[0] * vec4(uEye, 1.0)).xyz, b = (uShadeAt[1] * vec4(uEye, 1.0)).xyz, c = (uShadeAt[2] * vec4(uEye, 1.0)).xyz, da = mat3(uShadeAt[0]) * ray, db = mat3(uShadeAt[1]) * ray, dc = mat3(uShadeAt[2]) * ray;
    for (int k = 0; k < 14; k++) {
      float t = pow((float(k) + dice) / 14.0, 2.2) * end, next = pow((float(k) + 1.0) / 14.0, 2.2) * end;
      float w = (next - was) * exp(-max(uEye.y + ray.y * t - uBase, -200.0) / TALL) * exp(-airUpTo(uEye, ray, t, uBase, uThick));
      was = next;
      got += w * lit(a + da * t, b + db * t, c + dc * t);
      all_ += w;
    }
    sun = got / max(all_, 1e-5);
  }
  gl_FragColor = vec4(open, sun, min(far, 60000.0), 1.0);
}`;
/** Smooths the half-size picture without crossing edges. */
const SMOOTH = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uAir;
uniform vec2 uStep;
void main() {
  vec4 c = texture2D(uAir, vUv);
  vec3 s = vec3(c.rg, 1.0);
  for (int k = -3; k <= 3; k++) if (k != 0) {
    vec4 q = texture2D(uAir, vUv + float(k) * uStep);
    float w = exp(-abs(q.b - c.b) / (0.04 * c.b + 0.2)) * (1.0 - abs(float(k)) * 0.17);
    s += vec3(q.rg * w, w);
  }
  gl_FragColor = vec4(s.rg / s.b, c.b, 1.0);
}`;
/** Puts shade and haze on the picture. */
const COMPOSE = /* glsl */ `
${COMMON}
uniform sampler2D uPicture, uAir;
uniform vec2 uPx;
uniform float uBase, uThick, uHaze, uGlare, uDry;
uniform vec4 uMist;
float shaded;
${CLEARER}
/** Mist lies lower and thins out sooner than haze. */
float mistUpTo(vec3 ray, float far) {
  if (uMist.x <= 0.0) return 0.0;
  float k = ray.y / ${MIST_TALL.toFixed(1)}, start = uMist.x * exp(clamp((uMist.y - uEye.y) / ${MIST_TALL.toFixed(1)}, -30.0, 1.5));
  return start * (abs(k * far) < 1e-4 ? far : (1.0 - exp(-clamp(k * far, -30.0, 30.0))) / k);
}
/** What a colour looks like through the air between here and that many metres off. */
vec3 through(vec3 c, vec3 ray, float far, float sun, float glare) {
  vec3 thin = exp(-airUpTo(uEye, ray, far, uBase, uThick) * clearer(far, uDry) / far * vec3(0.78, 1.0, 1.32) - mistUpTo(ray, far));
  vec3 hue = skyAt(normalize(vec3(ray.x, max(ray.y, 0.035), ray.z)), 4.0) * (1.0 + uGlare * glare);
  return c * thin + hue * (1.0 - thin) * mix(shaded, 1.0, sun);
}
void main() {
  vec4 seen = textureLod(uPicture, vUv, 0.0);
  vec3 c = seen.rgb;
  float d = textureLod(uDepth, vUv, 0.0).r;
  vec3 p = worldAt(vUv, d), ray = p - uEye;
  float far = length(ray);
  ray /= far;
  // The half-size picture, from the neighbours at about this distance.
  vec4 sum = vec4(0.0);
  vec2 cell = vUv / (2.0 * uPx) - 0.5, corner = floor(cell), part = cell - corner;
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(k & 1, k >> 1);
    vec4 q = textureLod(uAir, (corner + o + 0.5) * 2.0 * uPx, 0.0);
    float w = mix(1.0 - part.x, part.x, o.x) * mix(1.0 - part.y, part.y, o.y) + 0.01;
    w *= exp(-abs(q.b - min(far, 60000.0)) / (0.05 * far + 0.1)) + 0.0005;
    sum += vec4(q.rg * w, 0.0, w);
  }
  vec2 air = sum.rg / sum.w;
  if (d < 1.0) c *= mix(vec3(1.0), mix(vec3(air.r), vec3(1.0), 0.25 * smoothstep(0.1, 1.2, c)), 1.0); // sunlit spots keep more of their light
  if (uHaze > 0.0) {
    float toward = max(dot(ray, uToSun), 0.0), glare = pow(toward, 6.0);
    shaded = mix(0.55, 0.16, toward * toward); // what still lights the air where the sun doesn't
    if (d < 1.0) c = through(c, ray, far, air.g, glare);
    else {
      float near = 1.0 - exp(-airUpTo(uEye, ray, 5000.0, uBase, uThick));
      c *= 1.0 - near * (1.0 - mix(shaded, 1.0, air.g));
      c = mix(skyAt(normalize(vec3(ray.x, max(ray.y, 0.035), ray.z)), 4.0), c, exp(-mistUpTo(ray, 6000.0)));
    }
  }
  gl_FragColor = vec4(max(c, 0.0), 1.0);
}`;
/** How bright the picture is, middle first, for the exposure. */
const METER = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPicture;
void main() {
  float s = 0.0, n = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec3 c = min(textureLod(uPicture, vUv + (vec2(x, y) - 1.5) / 256.0, 0.0).rgb, 4.0);
    s += log2(dot(c, vec3(0.2126, 0.7152, 0.0722)) + 0.002);
  }
  vec2 q = vUv - vec2(0.5, 0.42);
  float w = exp(-dot(q, q) * 5.0);
  gl_FragColor = vec4(s / 16.0 * w, w, 0.0, 1.0);
}`;
const ADAPT = /* glsl */ `
precision highp float;
uniform sampler2D uMeter, uWas;
uniform float uRate;
void main() {
  vec4 m = textureLod(uMeter, vec2(0.5), 6.0);
  float now = m.r / max(m.g, 1e-4), was = texelFetch(uWas, ivec2(0), 0).r;
  gl_FragColor = vec4(mix(was, now, uRate), 0.0, 0.0, 1.0);
}`;
const BLUR = /* glsl */ `
${COMMON}
uniform sampler2D uPicture;
uniform mat4 uLast;
uniform float uShutter;
uniform mat4 uKeep;
void main() {
  float d = textureLod(uDepth, vUv, 0.0).r;
  vec3 w = worldAt(vUv, min(d, 0.999999));
  vec4 q = uLast * vec4(w, 1.0), box = uKeep * vec4(w, 1.0);
  vec2 v = q.w > 0.0 && !(box.w > 0.0 && all(lessThan(abs(box.xyz), vec3(1.0)))) ? (vUv - (q.xy / q.w * 0.5 + 0.5)) * uShutter : vec2(0.0);
  float l = length(v);
  if (l < 0.0003) { // under half a dot: nothing to smear
    gl_FragColor = vec4(min(textureLod(uPicture, vUv, 0.0).rgb, 30.0), 1.0);
    return;
  }
  v *= min(1.0, 0.035 / max(l, 1e-5));
  vec3 s = vec3(0.0);
  float dice = ign(gl_FragCoord.xy) - 0.5;
  for (int k = 0; k < 9; k++) s += min(textureLod(uPicture, clamp(vUv + v * ((float(k) + dice) / 8.0 - 0.5), 0.001, 0.999), 0.0).rgb, 30.0);
  gl_FragColor = vec4(s / 9.0, 1.0);
}`;
/** Exposure, film curve, colour, and the small faults of a lens. */
const GRADE = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPicture, uLevel;
uniform float uGrade, uTime, uAspect, uDay, uNight, uHigh;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// AgX, by Troy Sobotka; the short form fitted by Benjamin Wrensch (MIT).
vec3 agx(vec3 c) {
  const mat3 into = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 back = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = clamp((log2(max(into * c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  float noon = uHigh * uDay;
  // Punchier than the neutral curve: more contrast and colour, warm lights and cool shade.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = pow(max(c, 0.0), vec3(1.0, 1.03, 1.08) * (1.36 + 0.72 * noon)); // a high sun leaves few shadows to see from above
  l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(l + (1.32 - 0.2 * uHigh + 0.1 * noon) * (c - l), 0.0) * (1.0 + 0.12 * noon); // from high up there's less haze to take the colour back out
  c *= mix(mix(vec3(0.94, 1.0, 1.10), vec3(1.03, 1.0, 0.95), smoothstep(0.05, 0.6, l)), vec3(0.985, 1.0, 1.02), uDay); // but plain white light by midday
  return clamp(back * c, 0.0, 1.0);
}
void main() {
  vec3 c = textureLod(uPicture, vUv, 0.0).rgb;
  vec2 q = (vUv - 0.5) * vec2(uAspect, 1.0);
  float level = texelFetch(uLevel, ivec2(0), 0).r;
  // Meet the scene part of the way, as an eye does: dusk should still look like dusk, and night like night.
  c *= clamp(exp2(-1.25 - 1.35 * uNight + (0.45 + 0.2 * uHigh) * uDay - level * 0.82), 0.6 - 0.45 * uNight, 5.0);
  c *= 1.0 - 0.34 * smoothstep(0.35, 1.15, length(q));
  c = agx(c);
  float l = dot(c, vec3(0.3, 0.6, 0.1)), grain = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  c += grain * 0.028 * (1.0 - l) * uGrade + (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false }));
const target = (over: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, ...over });

export class Film extends Pass {
  parts: FilmParts = { ...ALL_PARTS };
  /** How thick the haze is where it's thickest, morning and evening: 1 is about 35 km of view, more is hazier. */
  haze = 1;
  /** How high the camera is over the ground, m. From high up the air is clearer, as it is over Utah, and shadows reach further. */
  up = 0;
  private get high(): number {
    return THREE.MathUtils.smoothstep(this.up, 40, 700);
  }
  /** Seconds a picture stays open for, over the time between pictures: 0.5 is a film camera's usual. */
  shutter = 0.5;
  private readonly suns: THREE.DirectionalLight[] = [];
  private readonly skyPicture: SkyPicture;
  private readonly half = [target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })];
  private readonly full = [target(), target(), target()];
  private readonly meter = target({ generateMipmaps: true, minFilter: THREE.LinearMipmapNearestFilter });
  private readonly level = [0, 1].map(() => target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
  private readonly bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.1, 0.7, 1.0);
  private readonly shared: Record<string, { value: unknown }>;
  private readonly air: FullScreenQuad;
  private readonly smooth: FullScreenQuad;
  private readonly compose: FullScreenQuad;
  private readonly measure: FullScreenQuad;
  private readonly adapt: FullScreenQuad;
  private readonly blur: FullScreenQuad;
  private readonly grade: FullScreenQuad;
  private readonly back = new THREE.Matrix4();
  private readonly last = new THREE.Matrix4();
  /** Something the camera moves along with, which motion doesn't blur: puts the world into a box around it, -1 to 1 each way. All
   * noughts for nothing. */
  readonly keep = new THREE.Matrix4().multiplyScalar(0);
  private readonly lit = REACH.map(() => new THREE.Vector3(1e9, 0, 0));
  private readonly due = REACH.map(() => new Due());
  private readonly fixed = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
  private fresh = 3;
  /** 0 with the sun low, 1 with it high: the air is clearer then and the light white. */
  private day = 0;
  private time = 0;

  /** `light` is for phones: smaller shadow pictures. */
  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly sky: Sky, light: boolean) {
    super();
    this.needsSwap = false;
    teach();
    this.skyPicture = new SkyPicture(renderer);
    for (const t of this.level) t.setSize(1, 1);
    this.meter.setSize(64, 64);
    for (let k = 0; k < 3; k++) {
      const sun = new THREE.DirectionalLight(0xffffff, 1), s = sun.shadow;
      sun.castShadow = true;
      s.mapSize.setScalar((k === 1 ? 2048 : 4096) / (light ? 2 : 1));
      s.camera.near = 100;
      s.camera.far = 24000;
      s.autoUpdate = false;
      s.radius = k === 0 ? 2.2 : 1.6;
      this.suns.push(sun);
    }
    const s = (this.shared = { uDepth: { value: null as THREE.Texture | null }, uSky: this.skyPicture.now, uBack: { value: this.back }, uEye: { value: camera.position }, uToSun: { value: sky.toSun }, uPx: { value: new THREE.Vector2() }, uBase: { value: 0 }, uThick: { value: 0 } });
    this.air = pass(AIR, { ...s, uShade0: { value: null }, uShade1: { value: null }, uShade2: { value: null }, uShadeAt: { value: this.fixed }, uCorners: { value: 1 }, uShafts: { value: 1 }, uTick: { value: 0 } });
    this.smooth = pass(SMOOTH, { uAir: { value: null }, uStep: { value: new THREE.Vector2() } });
    this.compose = pass(COMPOSE, { ...s, uPicture: { value: null }, uAir: { value: this.half[0].texture }, uHaze: { value: 1 }, uGlare: { value: 0.5 }, uDry: { value: 1 }, uMist: { value: air.mist } });
    this.measure = pass(METER, { uPicture: { value: null } });
    this.adapt = pass(ADAPT, { uMeter: { value: this.meter.texture }, uWas: { value: null }, uRate: { value: 1 } });
    this.blur = pass(BLUR, { ...s, uPicture: { value: null }, uLast: { value: this.last }, uShutter: { value: 0 }, uKeep: { value: this.keep } });
    this.grade = pass(GRADE, { uPicture: { value: null }, uLevel: { value: null }, uGrade: { value: 1 }, uTime: { value: 0 }, uAspect: { value: 1 }, uDay: { value: 0 }, uNight: { value: 0 }, uHigh: { value: 0 } });
  }

  readonly all = ALL_PARTS;
  /** Its own drawing code, to have made ahead of time: what's drawn in between, and what's drawn to the screen. */
  get materials(): { steps: THREE.Material[]; last: THREE.Material[] } {
    const { bloom } = this, own = [this.air, this.smooth, this.compose, this.measure, this.adapt, this.blur].map((q) => q.material as THREE.Material);
    return { steps: [...own, ...this.skyPicture.materials, bloom.materialHighPassFilter, ...bloom.separableBlurMaterials, bloom.compositeMaterial, bloom.blendMaterial], last: [this.grade.material as THREE.Material] };
  }
  /** The scene's lights and air as they are with the film look on, or off, for having code made before it is. */
  setting(on = true): THREE.Scene {
    const like = new THREE.Scene(), { sky, scene, parts, suns } = this, own = on && parts.shadows;
    like.fog = on && parts.haze ? null : sky.fog;
    like.children = scene.children.filter((o) => (o as THREE.Light).isLight && o !== sky.sun && !suns.includes(o as THREE.DirectionalLight)).concat(own ? suns : [sky.sun]); // not add(): they belong to the scene
    return like;
  }
  /** Put the film's lights and sky in the scene, or take them out again. */
  wear(on: boolean) {
    this.fresh = 3;
    const { sky, scene } = this, cascade = on && this.parts.shadows;
    scene.fog = on && this.parts.haze ? null : sky.fog;
    if (cascade) {
      // In this order: the first is the light, the others only its shadows.
      scene.remove(sky.sun);
      for (const s of this.suns) scene.add(s, s.target);
    } else {
      for (const s of this.suns) scene.remove(s, s.target);
      scene.add(sky.sun);
    }
    // The shadows nobody looks at give their memory back; when they're wanted again they're drawn anew.
    for (const s of cascade ? [sky.sun] : this.suns) {
      s.shadow.map?.dispose();
      s.shadow.map = null;
    }
    sky.dome.material = on && this.parts.sky ? this.skyPicture.dome : sky.plain;
    this.again();
  }
  /** Give back the memory of its pictures while it's off. They're made again when it's next drawn. */
  rest() {
    const { bloom } = this;
    for (const t of [...this.full, ...this.half, bloom.renderTargetBright, ...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical]) t.dispose();
  }
  /** Draw every shadow anew, all in the next picture. */
  again() {
    for (const l of this.lit) l.x = 1e9;
    this.sky.sun.shadow.needsUpdate = true;
  }
  /** Something new stands in the sun, in a square or anywhere. Its shadows may wait for what comes right after it, the far ones longest:
   * whoever moves meets something new many times a second. `most` is the last of the three it matters to. */
  grown(where?: Patch, least = 0, most = 2) {
    this.due.forEach((d, k) => {
      const { x, z } = this.lit[k];
      if (k <= most && (!where || reaches(where, x, z, 1.2 * this.suns[k].shadow.camera.right))) d.ask(Math.max(least, LEAST[k]));
    });
    this.sky.grown(where, least);
  }
  /** The hour or the clouds changed: `sky` has the plain look's lights for it. The sun's height and direction in radians. */
  setSun(elevation: number, azimuth: number, cloud: number, gloom: number, moved: boolean) {
    this.day = THREE.MathUtils.smoothstep(elevation, 0.1, 0.6);
    if (this.parts.sky) this.skyPicture.paint(this.sky, elevation, azimuth, cloud, gloom, this.fresh > 0);
    else this.skyPicture.copy(this.sky);
    if (!moved) return;
    if (this.fresh) this.again();
    else this.due.forEach((d) => d.ask()); // it moves a quarter of a degree a minute: they can take turns
  }
  override setSize(w: number, h: number) {
    // Less than full sharpness gives sizes like 1170.3, and the pictures hold whole pixels only.
    [w, h] = [Math.floor(w), Math.floor(h)];
    for (const t of this.full) t.setSize(w, h);
    for (const t of this.half) t.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.bloom.setSize(w, h);
    (this.shared.uPx.value as THREE.Vector2).set(1 / w, 1 / h);
    this.fresh = 3;
  }

  /** Move each shadow picture along with the camera, only when it's needed. */
  private follow(dt: number) {
    const { position: p } = this.camera, ahead = this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    let drawn = 0;
    this.suns.forEach((s, k) => {
      const R = k === 2 ? THREE.MathUtils.clamp(Math.round((4.5 * this.up) / 1400) * 1400, REACH[2], 8400) : REACH[k], x = p.x + ahead.x * R * 0.72, z = p.z + ahead.z * R * 0.72, was = this.lit[k], due = this.due[k], off = Math.hypot(x - was.x, z - was.z);
      due.tick(dt);
      if (!due.ready && s.shadow.camera.right === R && off < R * 0.12 && Math.abs(p.y - was.y) < R * 0.5) return;
      if (drawn && !this.fresh && off < R * 0.3) return; // one a picture is enough: this one's turn comes with the next
      drawn++;
      due.done();
      was.set(x, p.y, z);
      const c = s.shadow.camera, px = (c.userData.dot = (2 * R) / s.shadow.mapSize.x);
      c.left = c.bottom = -R;
      c.right = c.top = R;
      c.updateProjectionMatrix();
      s.shadow.bias = -0.00001 - px * 0.00004;
      s.shadow.normalBias = Math.min(2.5, 0.02 + px * 0.9);
      s.target.position.copy(was);
      s.position.copy(this.sky.toSun).multiplyScalar(12000).add(was);
      s.updateMatrixWorld();
      s.target.updateMatrixWorld();
      s.shadow.map ??= shadowPicture(s.shadow);
      s.shadow.needsUpdate = true;
    });
  }

  private put(quad: FullScreenQuad, to: THREE.WebGLRenderTarget | null, set: Record<string, unknown> = {}) {
    const u = (quad.material as THREE.ShaderMaterial).uniforms;
    for (const k in set) u[k].value = set[k];
    this.renderer.setRenderTarget(to);
    quad.render(this.renderer);
  }

  override render(r: THREE.WebGLRenderer, _: THREE.WebGLRenderTarget, land: THREE.WebGLRenderTarget, dt: number) {
    const { camera: c, parts, shared, half, full } = this, tone = r.toneMapping, clear = r.autoClear;
    this.time += dt;
    if (parts.sky) this.skyPicture.step(this.sky, dt, this.flash);
    for (const s of this.suns) {
      s.color.copy(this.sky.sun.color);
      s.intensity = this.sky.sun.intensity;
    }
    if (parts.shadows) this.follow(dt);
    if (!land.depthTexture) {
      land.depthTexture = new THREE.DepthTexture(land.width, land.height, THREE.UnsignedIntType);
      land.dispose(); // made again, with its distances, when next drawn into
    }
    shared.uDepth.value = land.depthTexture;
    r.setRenderTarget(land);
    r.clear();
    r.render(this.scene, c); // no film curve yet: that comes last
    r.toneMapping = THREE.NoToneMapping;
    const px = shared.uPx.value as THREE.Vector2;
    this.back.multiplyMatrices(c.matrixWorld, c.projectionMatrixInverse);
    shared.uBase.value = this.floor;
    shared.uThick.value = (this.haze * (1 - 0.5 * this.day) * (1 - 0.68 * this.high)) / 9000 + Math.max(0, 2.6 / this.sight - 2.6 / 40000);
    const shades = this.suns.map((s) => s.shadow.map?.depthTexture ?? null), shafts = parts.haze && parts.shadows && shades.every((t) => t);
    this.suns.forEach((s, k) => this.fixed[k].copy(s.shadow.matrix));
    if (parts.corners || shafts) {
      this.put(this.air, half[0], { ...(shafts && { uShade0: shades[0], uShade1: shades[1], uShade2: shades[2] }), uCorners: parts.corners ? 1 : 0, uShafts: shafts ? 1 : 0 });
      const step = (this.smooth.material as THREE.ShaderMaterial).uniforms.uStep.value as THREE.Vector2;
      step.set(2 * px.x, 0);
      this.put(this.smooth, half[1], { uAir: half[0].texture });
      step.set(0, 2 * px.y);
      this.put(this.smooth, half[0], { uAir: half[1].texture });
    } else {
      r.setRenderTarget(half[0]);
      r.setClearColor(0xffffff, 1);
      r.clear();
      r.setClearColor(0, 1);
    }
    this.put(this.compose, full[0], { uPicture: land.texture, uHaze: parts.haze ? 1 : 0, uDry: THREE.MathUtils.smoothstep(this.sight, 20000, 48000) * (1 - this.sky.uniforms.uNight.value) });
    let at = full[0];
    const seen = new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    if (this.fresh) this.last.copy(seen);
    if (parts.blur && dt > 0) {
      this.put(this.blur, full[1], { uPicture: at.texture, uShutter: this.shutter });
      at = full[1];
    }
    this.last.copy(seen);
    this.put(this.measure, this.meter, { uPicture: at.texture });
    this.put(this.adapt, this.level[1], { uWas: this.level[0].texture, uRate: this.fresh ? 1 : 1 - Math.exp(-dt * 1.6) });
    this.level.reverse();
    this.bloom.render(r, full[2], at, dt, false); // adds itself to what it reads
    r.toneMapping = tone;
    if (parts.grade) {
      r.toneMapping = THREE.NoToneMapping;
      this.put(this.grade, null, { uPicture: at.texture, uLevel: this.level[0].texture, uTime: this.time, uAspect: c.aspect, uDay: this.day, uNight: this.sky.uniforms.uNight.value, uHigh: this.high });
      r.toneMapping = tone;
    } else this.put((this.plainEnd ??= pass(PLAIN_END, { uPicture: { value: null } })), null, { uPicture: at.texture });
    if (this.fresh) this.fresh--;
    r.setRenderTarget(null);
    r.autoClear = clear;
  }
  /** How far one can see, m, and a flash of lightning, 0 to 1. */
  sight = 49000;
  flash = 0;
  /** Where haze is thickest, m above the map's lowest point. */
  floor = 200;
  private plainEnd: FullScreenQuad | null = null;
}
/** The plain look's own film curve, for seeing the other parts without the new colours. */
const PLAIN_END = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uPicture;
void main() {
  gl_FragColor = vec4(texture2D(uPicture, vUv).rgb, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
