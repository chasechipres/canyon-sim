// Falling rain and snow: drops as streaks and flakes as soft dots, in a box that stands before the camera. The box repeats, so
// each one stays put in the world while the camera moves or turns. The harder it falls, the more of them are drawn.
import * as THREE from "three";
import type { Airs } from "./air.ts";
import type { Sky } from "./sky.ts";

const RAIN = 32, SNOW = 12;
/** Points spread evenly without luck: multiples of the golden ratio's cousins. */
const spread = (k: number) => [(k * 0.8191725) % 1, (k * 0.6710436) % 1, (k * 0.5497005) % 1];
/** Where one is from the camera, how far off, and how it fades toward the sides of the box. */
const PLACE = (box: number) => `
  vec3 mid = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) * ${(box * 0.42).toFixed(1)}, in_ = mod(at - cameraPosition - mid, ${box.toFixed(1)}) - ${(box / 2).toFixed(1)}, off = mid + in_;
  vec3 side = abs(in_) / ${(box / 2).toFixed(1)};
  float far = length(off), inside = 1.0 - smoothstep(0.7, 1.0, max(side.x, max(side.y, side.z)));`;
const END = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>`;

export class Falling {
  readonly group = new THREE.Group();
  private readonly drops: THREE.LineSegments;
  private readonly flakes: THREE.Points;
  private readonly most: { drops: number; flakes: number };
  private readonly shared = { uWind: { value: new THREE.Vector2() }, uGone: { value: new THREE.Vector2() }, uLight: { value: new THREE.Color() }, uTall: { value: 800 } };

  /** `light` is for phones: fewer of both. */
  constructor(time: { value: number }, light: boolean) {
    const most = (this.most = light ? { drops: 4000, flakes: 6000 } : { drops: 9000, flakes: 14000 }), uniforms = { ...this.shared, uTime: time };
    const seed = new Float32Array(most.drops * 8), spots = new Float32Array(most.flakes * 3);
    for (let k = 0; k < most.drops; k++) seed.set([...spread(k + 1), 0, ...spread(k + 1), 1], 8 * k);
    for (let k = 0; k < most.flakes; k++) spots.set(spread(k + 1), 3 * k);
    const lines = new THREE.BufferGeometry(), dots = new THREE.BufferGeometry();
    lines.setAttribute("position", new THREE.BufferAttribute(new Float32Array(most.drops * 6), 3));
    lines.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    dots.setAttribute("position", new THREE.BufferAttribute(spots, 3));
    this.drops = new THREE.LineSegments(lines, new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false,
      vertexShader: `
attribute vec4 aSeed;
uniform float uTime;
uniform vec2 uWind, uGone;
varying float vFade;
void main() {
  // Big drops fall at about 8 m/s (Gunn and Kinzer 1949).
  vec3 fall = vec3(uWind.x, -8.0, uWind.y), at = aSeed.xyz * ${RAIN.toFixed(1)} + vec3(uGone.x, -8.0 * uTime, uGone.y);${PLACE(RAIN)}
  vFade = inside * smoothstep(0.8, 3.0, far);
  gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + off + fall * 0.06 * aSeed.w, 1.0);
}`,
      fragmentShader: `
uniform vec3 uLight;
varying float vFade;
void main() {
  if (vFade < 0.01) discard;
  gl_FragColor = vec4(uLight, vFade * 0.4);${END}
}`,
    }));
    this.flakes = new THREE.Points(dots, new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false,
      vertexShader: `
uniform float uTime, uTall;
uniform vec2 uGone;
varying float vFade;
void main() {
  // Flakes come down at about 1 m/s (Locatelli and Hobbs 1974), a little faster or slower, and wander as they go.
  float own = fract(position.x * 7.0 + position.y * 13.0);
  vec3 at = position * ${SNOW.toFixed(1)} + vec3(uGone.x, -(0.85 + 0.5 * own) * uTime, uGone.y) + 0.25 * vec3(sin(uTime * 1.3 + own * 40.0), 0.0, cos(uTime * 1.1 + own * 57.0));${PLACE(SNOW)}
  float size = uTall * (0.014 + 0.016 * own) / max(far, 0.5);
  vFade = inside * smoothstep(0.6, 2.5, far) * min(1.0, size / 1.6);
  gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + off, 1.0);
  gl_PointSize = clamp(size, 1.6, 14.0);
}`,
      fragmentShader: `
uniform vec3 uLight;
varying float vFade;
void main() {
  float soft = 1.0 - smoothstep(0.25, 1.0, 2.0 * length(gl_PointCoord - 0.5));
  if (vFade * soft < 0.01) discard;
  gl_FragColor = vec4(uLight * 2.6, vFade * soft * 0.95);${END}
}`,
    }));
    for (const o of [this.drops, this.flakes]) {
      o.frustumCulled = false;
      o.renderOrder = 5;
      o.visible = false;
      this.group.add(o);
    }
  }
  /** How tall the picture is, in pixels, and how much the lens takes in, top to bottom, in degrees. */
  resize(px: number, angle: number) {
    this.shared.uTall.value = px / (2 * Math.tan((angle * Math.PI) / 360));
  }
  set({ rain, snow, east, south }: Airs) {
    // A cloudburst of 30 mm an hour fills the box, and so does 4 mm of snow, about 4 cm an hour on the ground.
    const share = { drops: Math.min(1, (rain / 30) ** 0.5), flakes: Math.min(1, (snow / 4) ** 0.6) };
    this.drops.visible = rain > 0.05;
    this.flakes.visible = snow > 0.02;
    this.drops.geometry.setDrawRange(0, 2 * Math.ceil(this.most.drops * share.drops));
    this.flakes.geometry.setDrawRange(0, Math.ceil(this.most.flakes * share.flakes));
    this.shared.uWind.value.set(east, south);
  }
  /** Blow along, as bright as the light from the sky. */
  step(dt: number, sky: Sky, flash: number) {
    // Kept to whole boxes, so the numbers stay small enough for the graphics card.
    const { uGone: { value: gone }, uWind: { value: wind }, uLight } = this.shared, round = RAIN * SNOW;
    gone.set((gone.x + wind.x * dt) % round, (gone.y + wind.y * dt) % round);
    uLight.value.copy(sky.fill.color).multiplyScalar(0.55 * sky.fill.intensity * (1 + 2 * flash));
  }
}
