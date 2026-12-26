// Sun, sky and haze for any time of day. The same colours light the ground, tint the distance and shade the smoke.
import * as THREE from "three";

const mix = (stops: [number, number][], deg: number) => {
  // Colours by sun height, degrees.
  let k = 0;
  while (k < stops.length - 2 && deg > stops[k + 1][0]) k++;
  const [a, ca] = stops[k], [b, cb] = stops[k + 1];
  return new THREE.Color(ca).lerp(new THREE.Color(cb), THREE.MathUtils.clamp((deg - a) / (b - a), 0, 1));
};

export class Sky {
  readonly dome: THREE.Mesh;
  /** The dome's own look, for going back to after another. */
  readonly plain: THREE.Material;
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly fill = new THREE.HemisphereLight(0xffffff, 0x554a3c, 1);
  readonly fog = new THREE.FogExp2(0xffffff, 0.00004);
  readonly toSun = new THREE.Vector3(0, 1, 0);
  readonly horizon = new THREE.Color();
  /** What stands in for the sun at night. */
  readonly moon = { color: new THREE.Color(0xc9d6f5), intensity: 0.35 };
  /** How smoke gets the sun: how far its colour is evened out (0 to 1), and the share of it that the simple smoke gets, whose
   * exposure goes up and down with the land's. */
  readonly onSmoke = { grey: 0, share: 1 };
  /** The sun's light as smoke gets it. Light that has bounced around in it isn't as red as a low sun. */
  smokeSun(out = new THREE.Color()): THREE.Color {
    const { color: c, intensity } = this.sun, { grey } = this.onSmoke, even = 0.3 * c.r + 0.6 * c.g + 0.1 * c.b;
    return out.setRGB(even, even, even).lerp(c, 1 - grey).multiplyScalar(intensity);
  }
  readonly uniforms = {
    uTop: { value: new THREE.Color() }, uHorizon: { value: this.horizon }, uSun: { value: new THREE.Color() },
    uToSun: { value: this.toSun }, uNight: { value: 0 },
  };

  constructor(shadowPx: number) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false,
        vertexShader: `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
        fragmentShader: `
          varying vec3 vDir; uniform vec3 uTop, uHorizon, uSun, uToSun; uniform float uNight;
          float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
          void main() {
            vec3 d = normalize(vDir);
            float h = max(d.y, 0.0), s = max(dot(d, uToSun), 0.0);
            vec3 c = mix(uHorizon, uTop, 1.0 - exp(-h * 4.5));
            c += uSun * (0.25 * pow(s, 8.0) * (1.0 - h) + 0.35 * pow(s, 90.0)) + uSun * 12.0 * smoothstep(0.99985, 0.99993, s);
            vec3 g = floor(d * 260.0);
            c += uNight * step(0.9985, hash(g)) * smoothstep(0.02, 0.25, d.y) * hash(g + 1.0) * 0.8;
            gl_FragColor = vec4(c, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.plain = this.dome.material as THREE.Material;
    this.dome.frustumCulled = false;
    this.dome.renderOrder = 100; // last, and only where nothing hides it
    const s = this.sun.shadow;
    this.sun.castShadow = true;
    s.mapSize.set(shadowPx, shadowPx);
    s.camera.near = 100;
    s.camera.far = 24000;
    s.autoUpdate = false; // the sun moves slowly: redraw only when told
    this.shine(0, 0, 0, 3000);
  }

  private readonly lit = new THREE.Vector4(0, 0, 0, 3000);
  /** Draw shadows for a circle on the ground: small and crisp up close, wide from afar. */
  private shine(x: number, y: number, z: number, reach: number) {
    this.lit.set(x, y, z, reach);
    const s = this.sun.shadow, c = s.camera;
    c.left = c.bottom = -reach;
    c.right = c.top = reach;
    c.updateProjectionMatrix();
    const px = (2 * reach) / s.mapSize.x;
    s.bias = -0.00001 - px * 0.00006;
    s.normalBias = Math.min(2.5, 0.05 + px * 0.9);
    this.sun.target.position.set(x, y, z);
    this.sun.position.copy(this.toSun).multiplyScalar(12000).add(this.sun.target.position);
    this.sun.target.updateMatrixWorld();
    s.needsUpdate = true;
  }
  /** Keep the shadows where the camera looks. Moves only when the view has changed enough to matter. */
  follow(eye: THREE.Vector3, aim: THREE.Vector3) {
    const d = eye.distanceTo(aim), reach = THREE.MathUtils.clamp(d * 1.5, 160, 8500), mid = aim.clone().lerp(eye, 0.25);
    const off = Math.hypot(mid.x - this.lit.x, mid.z - this.lit.z);
    if (off < this.lit.w * 0.22 && reach > this.lit.w * 0.7 && reach < this.lit.w * 1.35) return;
    this.shine(mid.x, aim.y, mid.z, reach);
  }

  /** Sun height above the horizon and compass direction, radians; cloud 0..1. */
  set(elevation: number, azimuth: number, cloud = 0) {
    const deg = THREE.MathUtils.radToDeg(elevation), up = Math.max(elevation, 0.05);
    this.toSun.set(Math.sin(azimuth) * Math.cos(up), Math.sin(up), -Math.cos(azimuth) * Math.cos(up));
    const day = THREE.MathUtils.smoothstep(deg, -6, 8), grey = new THREE.Color(0xaeb6bd);
    const top = mix([[-12, 0x050a18], [-3, 0x1d2c52], [4, 0x4a6ea8], [25, 0x3b74c4]], deg);
    const low = mix([[-12, 0x0c1426], [-4, 0x4a3f55], [1, 0xe0935a], [9, 0xe3c9a6], [28, 0xb9cfe4]], deg);
    this.uniforms.uTop.value.copy(top.lerp(grey, cloud * 0.75 * day));
    this.horizon.copy(low.lerp(grey, cloud * 0.7 * day));
    this.uniforms.uNight.value = (1 - THREE.MathUtils.smoothstep(deg, -10, -3)) * (1 - cloud);
    const warm = mix([[-2, 0xff7a35], [5, 0xffb070], [18, 0xffe2bd], [45, 0xfff4e4]], deg);
    this.uniforms.uSun.value.copy(warm).multiplyScalar(day * (1 - cloud));
    // At night the light stands in for the moon: high, blue and dim.
    if (deg < -1) this.toSun.set(0.35, 0.85, 0.4).normalize();
    this.sun.color.copy(deg < -1 ? this.moon.color : warm);
    this.sun.intensity = deg < -1 ? this.moon.intensity : 4.1 * THREE.MathUtils.smoothstep(deg, -1, 14) * (1 - 0.8 * cloud) + 0.05;
    this.shine(this.lit.x, this.lit.y, this.lit.z, this.lit.w);
    this.fill.color.copy(top).lerp(low, 0.35).lerp(new THREE.Color(0xffffff), 0.35 * day);
    this.fill.groundColor.set(0x5d5140);
    this.fill.intensity = 0.3 + 0.75 * day;
    this.fog.color.copy(this.horizon);
    this.sun.shadow.needsUpdate = true;
  }
}
