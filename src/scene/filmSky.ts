// The film look's sky: sunlight scattered by air, dust and ozone, worked out for the hour, with clouds that the same sun
// lights. It's painted once when the hour changes and then only looked up, so it costs next to nothing to draw. The sun's
// colour, the light from above and the colour of far hills all come from it, which is what ties a picture together.
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { Sky } from "./sky.ts";

// Per metre at sea level: Rayleigh and Mie scattering and ozone, with their usual heights (Bruneton and Neyret 2008,
// Hillaire 2020). The canyon is about 2,100 m up.
const RAY = [5.802e-6, 13.558e-6, 33.1e-6], DUST = 6e-6, OZONE = [0.65e-6, 1.881e-6, 0.085e-6], R0 = 6371e3, TOP = 6451e3, HERE = R0 + 2100;
/** Sunlight above the air, in the units of the scene's lights. */
const SUN = 6.5;
const W = 2048, H = 640;

/** Share of sunlight left, red, green and blue, after coming through the air at a height above the horizon. */
export function sunThrough(elevation: number): [number, number, number] {
  const sy = Math.sin(Math.max(elevation, -0.02)), b = HERE * sy, far = -b + Math.sqrt(b * b + TOP * TOP - HERE * HERE), n = 64;
  let ray = 0, dust = 0, ozone = 0;
  for (let k = 0; k < n; k++) {
    const t = ((k + 0.5) / n) ** 2 * far, dt = (((k + 1) / n) ** 2 - (k / n) ** 2) * far, h = Math.sqrt(HERE * HERE + t * t + 2 * HERE * t * sy) - R0;
    ray += Math.exp(-h / 8000) * dt;
    dust += Math.exp(-h / 1200) * dt;
    ozone += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * dt;
  }
  return [0, 1, 2].map((c) => Math.exp(-(RAY[c] * ray + DUST * 1.11 * dust + OZONE[c] * ozone))) as [number, number, number];
}

const PAINT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec3 uToSun;
uniform float uCloud, uClouds;
const vec3 RAY = vec3(${RAY.map((v) => v.toExponential(4)).join(", ")}), OZONE = vec3(${OZONE.map((v) => v.toExponential(4)).join(", ")});
const float DUST = ${DUST.toExponential(2)}, R0 = 6371e3, TOP = 6451e3, HERE = 6373100.0, PI = 3.14159265;
float hash(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p, int n) { float a = 0.5, s = 0.0; for (int k = 0; k < n; k++) { s += a * noise(p); p = p * 2.07 + 11.3; a *= 0.5; } return s; }
float leave(vec3 o, vec3 d, float r) { float b = dot(o, d); return -b + sqrt(max(b * b - dot(o, o) + r * r, 0.0)); }
vec3 thin(vec3 o, vec3 d) { // light left on the way out of the air
  float b = dot(o, d), near = dot(o, o) - b * b;
  if (b < 0.0 && near < R0 * R0) return vec3(0.0);
  float far = leave(o, d, TOP);
  vec3 s = vec3(0.0);
  for (int k = 0; k < 10; k++) {
    float a = float(k) / 10.0, c = float(k + 1) / 10.0, dt = (c * c - a * a) * far, h = length(o + d * (0.5 * (a * a + c * c) * far)) - R0;
    s += vec3(exp(-h / 8000.0), exp(-h / 1200.0), max(0.0, 1.0 - abs(h - 25000.0) / 15000.0)) * dt;
  }
  return exp(-(RAY * s.x + DUST * 1.11 * s.y + OZONE * s.z));
}
float lean(float c, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
vec3 air(vec3 d, out vec3 left) {
  vec3 o = vec3(0.0, HERE, 0.0), sum = vec3(0.0), deep = vec3(0.0);
  float far = leave(o, d, TOP), c = dot(d, uToSun), pr = 3.0 / (16.0 * PI) * (1.0 + c * c), pm = lean(c, 0.78);
  vec3 s = vec3(0.0);
  for (int k = 0; k < 28; k++) {
    float a = float(k) / 28.0, b = float(k + 1) / 28.0, dt = (b * b - a * a) * far;
    vec3 p = o + d * (0.5 * (a * a + b * b) * far);
    float h = length(p) - R0, r = exp(-h / 8000.0), m = exp(-h / 1200.0);
    vec3 half_ = vec3(r, m, max(0.0, 1.0 - abs(h - 25000.0) / 15000.0)) * dt;
    s += half_ * 0.5;
    vec3 t = exp(-(RAY * s.x + DUST * 1.11 * s.y + OZONE * s.z)), sun = thin(p, uToSun);
    s += half_ * 0.5;
    sum += t * sun * (RAY * r * pr + DUST * m * pm) * dt;
    deep += t * (RAY * r + DUST * m) * dt * mix(sun, vec3(0.25, 0.3, 0.42) * smoothstep(-0.12, 0.2, uToSun.y), 0.4) / (4.0 * PI) * 0.6; // light scattered more than once, roughly
  }
  left = exp(-(RAY * s.x + DUST * 1.11 * s.y + OZONE * s.z));
  return (sum + deep) * ${SUN.toFixed(1)};
}
// Fair weather heaps between 1,700 and 3,200 m above the canyon, and thin streaks far above them.
const float LOW = 1700.0, HIGH = 3200.0;
float heap(vec3 p, int n) {
  float h = (p.y - LOW) / (HIGH - LOW), where = fbm(vec3(p.xz * 0.00016, 3.7), 3);
  float shape = smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.25, h);
  return clamp((where + 0.75 * (fbm(p * 0.0017, n) - 0.5) - mix(0.74, 0.34, uCloud)) * 5.0 * shape, 0.0, 1.0);
}
void main() {
  float az = (vUv.x - 0.5) * 2.0 * PI, el = vUv.y * vUv.y * PI * 0.5;
  vec3 d = vec3(sin(az) * cos(el), sin(el), -cos(az) * cos(el)), left;
  vec3 c = air(d, left);
  if (uClouds > 0.0 && el > 0.02) {
    vec3 up = air(vec3(0.0, 1.0, 0.0), left), side = air(normalize(vec3(-uToSun.x, 0.35, -uToSun.z)), left);
    float toward = dot(d, uToSun), glow = min(0.6 * lean(toward, 0.6) + 0.4 * lean(toward, -0.15), 0.3);
    vec3 sun = thin(vec3(0.0, HERE + 2500.0, 0.0), uToSun) * ${SUN.toFixed(1)};
    // Streaks.
    float t = 7500.0 / d.y;
    vec3 q = d * t;
    float streak = smoothstep(0.50, 0.85, fbm(vec3(q.x * 0.00006 + q.z * 0.00002, q.z * 0.00022, 9.0) + 0.7 * fbm(vec3(q.xz * 0.00005, 2.0), 3), 5) + 0.25 * uCloud) * exp(-t / 60000.0);
    c = mix(c, c * 0.75 + sun * (0.08 + glow * 0.9) * 0.5 + up * 0.4, 0.4 * streak);
    // Heaps, marched through.
    float a = LOW / d.y, b = HIGH / d.y, dt = (b - a) / 30.0, open = 1.0, seen = 0.0;
    vec3 got = vec3(0.0);
    if (a < 60000.0) for (int k = 0; k < 30; k++) {
      vec3 p = d * (a + (float(k) + hash(vec3(gl_FragCoord.xy, 1.0))) * dt);
      float n = heap(p, 5);
      if (n > 0.0) {
        float over = 0.0;
        for (int j = 1; j <= 5; j++) over += heap(p + uToSun * 55.0 * float(j * j) * 0.6, 3) * 55.0 * float(2 * j - 1) * 0.6;
        float thick = n * 0.006 * min(dt, 400.0), gone = 1.0 - exp(-thick);
        vec3 lit = sun * (exp(-over * 0.006) * glow * 1.5 + exp(-over * 0.0014) * 0.10) + mix(side, up, clamp((p.y - LOW) / (HIGH - LOW), 0.0, 1.0)) * 0.7;
        got += open * gone * lit;
        open *= 1.0 - gone;
        seen = 1.0;
      }
      if (open < 0.02) break;
    }
    float far = exp(-a / 26000.0); // clouds low on the horizon sink into the haze
    c = mix(c, got + c * open, far * smoothstep(0.02, 0.07, el));
  }
  // One bounce through the air leaves the horizon away from the sun greener than it looks. Warm it.
  c = mix(c, dot(c, vec3(0.25, 0.6, 0.15)) * vec3(1.10, 0.975, 0.96), 0.7 * (1.0 - smoothstep(0.0, 0.25, el)));
  gl_FragColor = vec4(c, 1.0);
}`;

export class SkyPicture {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, wrapS: THREE.RepeatWrapping });
  readonly texture = this.target.texture;
  /** Drawn on the sky's dome. */
  readonly dome: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly uniforms = { uToSun: { value: new THREE.Vector3() }, uCloud: { value: 0 }, uClouds: { value: 1 } };
  private readonly plain: FullScreenQuad;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    const make = (fragmentShader: string, uniforms: Record<string, { value: unknown }>) => new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }", fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false }));
    this.quad = make(PAINT, this.uniforms);
    this.plain = make("varying vec2 vUv; uniform vec3 uHue; void main() { gl_FragColor = vec4(uHue, 1.0); }", { uHue: { value: new THREE.Color() } });
    this.dome = new THREE.ShaderMaterial({
      uniforms: { uSky: { value: this.texture }, uToSun: this.uniforms.uToSun, uDisc: { value: new THREE.Color() } }, side: THREE.BackSide, depthWrite: false, depthTest: false,
      vertexShader: `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: `
        varying vec3 vDir; uniform sampler2D uSky; uniform vec3 uToSun, uDisc;
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = textureLod(uSky, vec2(atan(d.x, -d.z) / 6.2831853 + 0.5, sqrt(max(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.0004))), 0.0).rgb;
          gl_FragColor = vec4(c + uDisc * smoothstep(0.99996, 0.999985, dot(d, uToSun)), 1.0);
        }`,
    });
  }

  /** Paint it for where the sun is, and give the scene's lights their colours. */
  paint(sky: Sky, cloud: number) {
    const el = Math.asin(sky.toSun.y), left = sunThrough(el), dim = 1 - 0.8 * cloud;
    this.uniforms.uToSun.value.copy(sky.toSun);
    this.uniforms.uCloud.value = cloud;
    this.draw(this.quad);
    sky.sun.color.setRGB(left[0], left[1], left[2]);
    sky.sun.intensity = SUN * dim;
    (this.dome.uniforms.uDisc.value as THREE.Color).setRGB(left[0], left[1], left[2]).multiplyScalar(60 * dim);
    // Light from above and from the sides, averaged from the picture itself.
    const px = 32, small = new THREE.WebGLRenderTarget(px, px / 2, { type: THREE.FloatType, depthBuffer: false }), out = new Float32Array(2 * px * px);
    const copy = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { t: { value: this.texture } }, vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }", fragmentShader: "varying vec2 vUv; uniform sampler2D t; void main() { gl_FragColor = vec4(min(textureLod(t, vUv, 5.0).rgb, 20.0), 1.0); }", toneMapped: false }));
    this.renderer.setRenderTarget(small);
    copy.render(this.renderer);
    this.renderer.readRenderTargetPixels(small, 0, 0, px, px / 2, out);
    this.renderer.setRenderTarget(null);
    copy.material.dispose();
    copy.dispose();
    small.dispose();
    const up = [0, 0, 0];
    for (let r = 0; r < px / 2; r++) {
      const v = (r + 0.5) / (px / 2), e = v * v * Math.PI * 0.5, w = Math.sin(e) * Math.cos(e) * v * Math.PI * (1 / (px / 2)) * ((2 * Math.PI) / px);
      for (let c = 0; c < px; c++) for (let k = 0; k < 3; k++) up[k] += out[4 * (r * px + c) + k] * w;
    }
    // Eyes and cameras make up for some of the blue of open shade.
    const grey = 0.25 * up[0] + 0.6 * up[1] + 0.15 * up[2];
    for (let k = 0; k < 3; k++) up[k] += 0.4 * (grey - up[k]);
    sky.fill.color.setRGB(up[0], up[1], up[2]);
    // Sunlit ground lights what stands on it from below, a little.
    const s = SUN * dim * sky.toSun.y;
    sky.fill.groundColor.setRGB(0.20 * (up[0] + s * left[0]), 0.16 * (up[1] + s * left[1]), 0.11 * (up[2] + s * left[2]));
    sky.fill.intensity = 1;
  }
  /** Without its own sky, the haze still needs the plain one's horizon. */
  copy(sky: Sky) {
    (this.plain.material as THREE.ShaderMaterial).uniforms.uHue.value.copy(sky.horizon);
    this.draw(this.plain);
  }
  private draw(q: FullScreenQuad) {
    const was = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    q.render(this.renderer);
    this.renderer.setRenderTarget(was);
  }
}
