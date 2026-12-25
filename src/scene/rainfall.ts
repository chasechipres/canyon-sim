// Falling rain: streaks in a box that goes along with the camera, more of them the harder it rains.
import * as THREE from "three";

const COUNT = 16000, BOX = 50;
export class Rainfall {
  readonly mesh: THREE.LineSegments;
  private readonly uniforms = { uTime: { value: 0 }, uShare: { value: 0 }, uWind: { value: new THREE.Vector2() }, uLight: { value: 1 } };

  constructor(time: { value: number }) {
    this.uniforms.uTime = time;
    const seed = new Float32Array(COUNT * 8);
    // The golden ratio's cousins spread points evenly without luck.
    for (let k = 0; k < COUNT; k++) {
      const p = [(k * 0.8191725) % 1, (k * 0.6710436) % 1, (k * 0.5497005) % 1];
      seed.set([...p, 0, ...p, 1], 8 * k);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(COUNT * 6), 3));
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: `
attribute vec4 aSeed;
uniform float uTime, uShare;
uniform vec2 uWind;
varying float vFade;
void main() {
  // Big drops fall at about 8 m/s (Gunn and Kinzer 1949). The box repeats, so drops stay put in the world as the camera moves.
  vec3 fall = vec3(uWind.x, -8.0, uWind.y), at = aSeed.xyz * ${BOX.toFixed(1)} + fall * uTime;
  vec3 off = mod(at - cameraPosition, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
  vec4 eye = viewMatrix * vec4(cameraPosition + off + fall * 0.05 * aSeed.w, 1.0);
  float far = length(off);
  vFade = step(fract(aSeed.x * 7.0 + aSeed.y * 13.0), uShare) * (1.0 - smoothstep(10.0, ${(BOX / 2).toFixed(1)}, far)) * smoothstep(0.8, 3.0, far);
  gl_Position = projectionMatrix * eye;
}`,
      fragmentShader: `
uniform float uLight;
varying float vFade;
void main() {
  if (vFade < 0.01) discard;
  gl_FragColor = vec4(vec3(0.72, 0.77, 0.82) * uLight, vFade * 0.42);
}`,
    });
    this.mesh = new THREE.LineSegments(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }
  /** Rain, mm an hour; wind, m/s east and south; and how bright the day is, 0 to 1. A cloudburst of 100 mm an hour fills the box. */
  set(rate: number, wind: [number, number] = [0, 0], light = 1) {
    this.mesh.visible = rate > 0.2;
    this.uniforms.uShare.value = Math.min(1, (rate / 100) ** 0.6);
    this.uniforms.uWind.value.set(...wind);
    this.uniforms.uLight.value = light;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
