// The drone's heat picture: the land in greys, and whatever is hot in colour. It isn't a temperature. The colour comes from
// what the simulation has at each spot: how strong the flames are, then how long the coals have been cooling. Smoke doesn't
// hide anything, as with a real heat camera.
import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { Lens } from "../scene/view.ts";
import { FIRE_GLSL, NOISE_GLSL } from "../scene/fireGlsl.ts";

export const HOMES = 24;
/** Heat cameras are coarse, and so it's quicker to draw. */
const SHARP = 0.62;

export class Heat {
  /** Burning buildings: x, z, half their width, and how hot, 0 to 1. */
  readonly homes = Array.from({ length: HOMES }, () => new THREE.Vector4());
  private readonly land = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  private quad: FullScreenQuad | null = null;
  private readonly size = new THREE.Vector2();
  private readonly back = new THREE.Matrix4();
  /** Fast clock for the coals' shimmer. */
  private time = 0;

  /** Draw it in place of the usual picture. */
  readonly draw: Lens = (r, scene, camera, fire, hide, dt) => {
    r.getDrawingBufferSize(this.size).multiplyScalar(SHARP).floor();
    if (this.land.width !== this.size.x || this.land.height !== this.size.y) this.land.setSize(this.size.x, this.size.y);
    this.time += dt;
    this.quad ??= new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { ...fire, uTime: { value: 0 }, tLand: { value: this.land.texture }, tFar: { value: this.land.depthTexture }, uBack: { value: this.back }, uEye: { value: new THREE.Vector3() }, uStep: { value: new THREE.Vector2() }, uHomes: { value: this.homes } },
      depthTest: false, depthWrite: false, vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: FRAGMENT,
    }));
    const u = (this.quad.material as THREE.ShaderMaterial).uniforms, seen = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    r.setRenderTarget(this.land);
    r.clear();
    r.render(scene, camera);
    hide.forEach((o, k) => (o.visible = seen[k]));
    this.back.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
    u.uEye.value.copy(camera.position);
    u.uTime.value = this.time;
    u.uStep.value.set(1 / this.size.x, 1 / this.size.y);
    r.setRenderTarget(null);
    this.quad.render(r);
  };
  end() {
    this.land.dispose();
    this.land.depthTexture?.dispose();
    (this.quad?.material as THREE.Material | undefined)?.dispose();
    this.quad?.dispose();
  }
}

const FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tLand;
uniform highp sampler2D tFar;
uniform mat4 uBack;
uniform vec3 uEye;
uniform vec2 uStep;
uniform vec4 uHomes[${HOMES}];
${FIRE_GLSL}
${NOISE_GLSL}
vec3 spot(vec2 uv) {
  vec4 p = uBack * vec4(vec3(uv, texture2D(tFar, uv).r) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
/** 0 cold to 1 hottest. */
float heat(vec3 p) {
  vec4 f = fireAt(fireUv(p.xz)); // flame, strength, char, coals
  float waver = noise(p.xz * 0.35 + uTime * vec2(0.9, -0.6)), grain = noise(p.xz * 0.16);
  float h = max(f.z * 0.16, f.w * (0.3 + 0.34 * grain * grain));
  h = max(h, f.x * (0.5 + 0.55 * f.y) * (0.82 + 0.26 * waver));
  for (int k = 0; k < ${HOMES}; k++) {
    vec4 b = uHomes[k];
    if (b.w > 0.0) h = max(h, b.w * (1.0 - smoothstep(b.z, b.z * 1.5 + 2.0, distance(p.xz, b.xy))) * (0.85 + 0.2 * waver));
  }
  return h;
}
/** Embers dull red, flames orange, the strongest nearly white. */
vec3 hot(float h) {
  vec3 c = mix(vec3(0.16, 0.05, 0.09), vec3(0.62, 0.11, 0.1), smoothstep(0.1, 0.32, h));
  c = mix(c, vec3(0.96, 0.42, 0.1), smoothstep(0.3, 0.58, h));
  c = mix(c, vec3(1.0, 0.78, 0.3), smoothstep(0.55, 0.78, h));
  return mix(c, vec3(1.0, 0.98, 0.9), smoothstep(0.76, 1.0, h));
}
void main() {
  float far = texture2D(tFar, vUv).r;
  vec3 c = vec3(0.045, 0.05, 0.06);
  if (far < 1.0) {
    vec3 p = spot(vUv), r = spot(vUv + vec2(uStep.x, 0.0)), u = spot(vUv + vec2(0.0, uStep.y)), n = normalize(cross(r - p, u - p));
    float l = dot(texture2D(tLand, vUv).rgb, vec3(0.3, 0.6, 0.1)), away = distance(p, uEye);
    // Shape from the slope, so it reads as well at night, and a little of the daylight picture for trees and roads.
    float grey = 0.13 + 0.15 * clamp(0.5 + 0.5 * dot(n, normalize(vec3(-0.5, 0.6, -0.6))), 0.0, 1.0) + 0.16 * smoothstep(0.0, 0.5, sqrt(max(l, 0.0)));
    grey = mix(grey, 0.16, smoothstep(2500.0, 16000.0, away));
    c = grey * vec3(0.92, 0.98, 1.06);
    float h = heat(p);
    c = mix(c, hot(h) * (0.88 + 0.5 * (grey - 0.2)), smoothstep(0.08, 0.34, h));
  }
  c += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.018;
  gl_FragColor = vec4(c, 1.0);
}`;
