// Sun, sky, clouds and haze for any time of day and any weather. The same colours light the ground and tint the distance.
import * as THREE from "three";
import type { Patch } from "../map/tiles.ts";
import { reaches } from "../map/tiles.ts";
import { MIST_TALL, air } from "./air.ts";
import { Due } from "./due.ts";
import { shadowPicture } from "./spare.ts";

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
  /** What stands in for the sun at night: a full moon, always up, and the sky it lights. Real moonlight is a 400,000th of the sun's. This is
   * as bright as it takes to make out an animal and the road, by eye. Clouds take less of it than of the sun, so a rainy night still shows them. */
  readonly moon = { color: new THREE.Color(0xb0c6f7), sky: new THREE.Color(0.17, 0.205, 0.28), intensity: 0 };
  /** How much one needs a lamp, 0 to 1: from about sunset, before the stars are out. */
  dark = 0;
  readonly uniforms = {
    uTop: { value: new THREE.Color() }, uHorizon: { value: this.horizon }, uSun: { value: new THREE.Color() },
    uToSun: { value: this.toSun }, /** Dark enough for lights in windows, and for stars, which clouds hide. */
    uNight: { value: 0 }, uStars: { value: 0 },
    /** The clouds: how far they've gone and how many, how light their tops are and how dark their undersides. */
    uClouds: { value: air.clouds }, uMist: { value: air.mist }, uTops: { value: new THREE.Color() }, uUnder: { value: new THREE.Color() }, uFlash: { value: 0 },
  };

  constructor(shadowPx: number) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false,
        vertexShader: `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
        fragmentShader: `
          varying vec3 vDir; uniform vec3 uTop, uHorizon, uSun, uToSun, uTops, uUnder; uniform float uStars, uFlash; uniform vec4 uClouds, uMist;
          float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
          float dice(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
          float noise(vec2 p) {
            vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
            return mix(mix(dice(i), dice(i + vec2(1, 0)), u.x), mix(dice(i + vec2(0, 1)), dice(i + vec2(1, 1)), u.x), u.y);
          }
          float heaps(vec2 p) { return 0.52 * noise(p) + 0.27 * noise(p * 2.1 + 9.0) + 0.14 * noise(p * 4.3 + 31.0) + 0.07 * noise(p * 8.9 + 57.0); }
          void main() {
            vec3 d = normalize(vDir);
            float h = max(d.y, 0.0), s = max(dot(d, uToSun), 0.0);
            vec3 c = mix(uHorizon, uTop, 1.0 - exp(-h * 4.5));
            c += uSun * (0.25 * pow(s, 8.0) * (1.0 - h) + 0.35 * pow(s, 90.0)) + uSun * 12.0 * smoothstep(0.99985, 0.99993, s);
            vec3 g = floor(d * 260.0);
            c += uStars * step(0.9985, hash(g)) * smoothstep(0.02, 0.25, d.y) * hash(g + 1.0) * 0.8;
            if (uClouds.z > 0.03 && d.y > 0.01) {
              // A layer 2,000 m up, seen from below: thicker toward the horizon, where one looks along it. Its edge toward the sun is light.
              float away = 2000.0 / (d.y + 0.06), low = mix(0.80, 0.16, uClouds.z);
              vec2 p = (d.xz / max(length(d.xz), 1e-4) * sqrt(max(0.0, 1.0 - d.y * d.y)) * away - uClouds.xy) / 1900.0;
              float n = heaps(p + 200.0), thick = smoothstep(low - 0.05, low + 0.2, n);
              float lee = noise((p + uToSun.xz * 0.22) * 2.1 + 9.0) * 0.45 + n * 0.55;
              vec3 cloud = mix(uTops, uUnder, clamp(0.15 + 1.5 * (lee - low), 0.0, 1.0)) + uSun * 0.5 * pow(s, 12.0) * (1.0 - thick);
              cloud = mix(cloud * (0.86 + 0.28 * n), uHorizon, exp(-d.y * 16.0));
              c = mix(c, cloud + uFlash * vec3(0.5, 0.55, 0.7) * (0.4 + n), thick * smoothstep(0.0, 0.05, d.y));
            }
            float mist = uMist.x * exp(clamp((uMist.y - cameraPosition.y) / ${MIST_TALL.toFixed(1)}, -30.0, 1.5)) * ${MIST_TALL.toFixed(1)} / max(h, 0.02);
            c = mix(mix(uHorizon, vec3(dot(uHorizon, vec3(0.3, 0.6, 0.1))), 0.75), c, exp(-mist));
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
    const px = (c.userData.dot = (2 * reach) / s.mapSize.x);
    s.bias = -0.00001 - px * 0.00006;
    s.normalBias = Math.min(2.5, 0.05 + px * 0.9);
    this.sun.target.position.set(x, y, z);
    this.sun.position.copy(this.toSun).multiplyScalar(12000).add(this.sun.target.position);
    this.sun.target.updateMatrixWorld();
    s.needsUpdate = true;
    this.due.done();
  }
  private readonly due = new Due();
  /** Something new stands in its light, in a square or anywhere: draw the shadows again, not more often than every `least` seconds. */
  grown(where?: Patch, least = 0) {
    if (!where || reaches(where, this.lit.x, this.lit.z, 1.5 * this.lit.w)) this.due.ask(least);
  }
  /** Keep the shadows where the camera looks. Moves only when the view has changed enough to matter. */
  follow(eye: THREE.Vector3, aim: THREE.Vector3, dt: number) {
    this.due.tick(dt);
    this.sun.shadow.map ??= shadowPicture(this.sun.shadow);
    if (this.due.ready) {
      this.sun.shadow.needsUpdate = true;
      this.due.done();
    }
    const d = eye.distanceTo(aim), reach = THREE.MathUtils.clamp(d * 1.5, 160, 8500), mid = aim.clone().lerp(eye, 0.25);
    const off = Math.hypot(mid.x - this.lit.x, mid.z - this.lit.z);
    if (off < this.lit.w * 0.22 && reach > this.lit.w * 0.7 && reach < this.lit.w * 1.35) return;
    this.shine(mid.x, aim.y, mid.z, reach);
  }

  /** How bright the light from the sky is when nothing flashes. */
  private steady = 1;
  /** Sun height above the horizon and compass direction, radians; how much of the sky is covered and how dark the clouds are, 0..1. */
  set(elevation: number, azimuth: number, cloud = 0, gloom = 0) {
    const deg = THREE.MathUtils.radToDeg(elevation), up = Math.max(elevation, 0.05), was = this.lit.clone().set(this.toSun.x, this.toSun.y, this.toSun.z, 0);
    // Clouds here and there leave the sun as it is and bring shadows (air.ts). A whole deck takes most of it away.
    const deck = THREE.MathUtils.smoothstep(cloud, 0.55, 1), dim = (1 - 0.86 * deck) * (1 - 0.6 * gloom);
    this.toSun.set(Math.sin(azimuth) * Math.cos(up), Math.sin(up), -Math.cos(azimuth) * Math.cos(up));
    const day = THREE.MathUtils.smoothstep(deg, -6, 8), grey = new THREE.Color(0xaeb6bd).multiplyScalar(1 - 0.5 * gloom);
    const top = mix([[-12, 0x0a1530], [-3, 0x1d2c52], [4, 0x4a6ea8], [25, 0x3b74c4]], deg);
    const low = mix([[-12, 0x18253f], [-4, 0x4a3f55], [1, 0xe0935a], [9, 0xe3c9a6], [28, 0xb9cfe4]], deg);
    this.uniforms.uTop.value.copy(top.lerp(grey, deck * 0.75 * day));
    this.horizon.copy(low.lerp(grey, deck * 0.8 * day));
    this.uniforms.uNight.value = 1 - THREE.MathUtils.smoothstep(deg, -10, -3);
    this.uniforms.uStars.value = this.uniforms.uNight.value * (1 - cloud);
    const warm = mix([[-2, 0xff7a35], [5, 0xffb070], [18, 0xffe2bd], [45, 0xfff4e4]], deg);
    this.uniforms.uSun.value.copy(warm).multiplyScalar(day * (1 - deck));
    this.uniforms.uTops.value.copy(warm).lerp(new THREE.Color(0xffffff), 0.35).multiplyScalar(0.95 * day * (1 - 0.45 * deck) * (1 - 0.5 * gloom)).lerp(top, 0.12).add(new THREE.Color(0x0a0e18));
    this.uniforms.uUnder.value.copy(low).lerp(top, 0.45).lerp(grey, 0.5 * day).multiplyScalar((0.72 - 0.2 * deck) * (1 - 0.45 * gloom));
    this.dark = 1 - THREE.MathUtils.smoothstep(deg, -3, 4);
    this.moon.intensity = 0.05 + 1.45 * (1 - THREE.MathUtils.smoothstep(deg, -5, -1)) * (1 - 0.7 * deck);
    // At night the light stands in for the moon: high, blue and dim.
    if (deg < -1) this.toSun.set(0.35, 0.85, 0.4).normalize();
    this.sun.color.copy(deg < -1 ? this.moon.color : warm);
    this.sun.intensity = deg < -1 ? this.moon.intensity : 4.1 * THREE.MathUtils.smoothstep(deg, -1, 14) * dim + 0.05;
    this.fill.color.copy(top).lerp(low, 0.35).lerp(new THREE.Color(0xffffff), 0.35 * day);
    this.fill.groundColor.set(0x5d5140);
    this.fill.intensity = this.steady = (0.3 + 0.75 * day) * (1 + 1.2 * deck) * (1 - 0.15 * gloom);
    // Clouds spread what the moon gives them: less of it falls straight down, and more comes from all of the sky.
    const glow = (much: number) => this.moon.sky.clone().multiplyScalar(this.dark * much);
    this.fill.color.add(glow((1 + 0.2 * deck) / this.steady));
    this.horizon.add(glow(0.13 * deck * this.uniforms.uNight.value));
    for (const c of [this.uniforms.uTops, this.uniforms.uUnder]) c.value.add(glow(0.2 * this.uniforms.uNight.value));
    this.fog.color.copy(this.horizon);
    if (Math.hypot(was.x - this.toSun.x, was.y - this.toSun.y, was.z - this.toSun.z) > 1e-4) this.shine(this.lit.x, this.lit.y, this.lit.z, this.lit.w); // a cloud moves no shadow of a tree
  }
  /** Someone else has set the light from the sky: that's what a flash adds to. */
  keep() {
    this.steady = this.fill.intensity;
  }
  /** Every picture: lightning, 0 to 1. */
  /** @param bounce how much brighter it is for the light that goes to and fro between snow on the ground and clouds: 1 is none */
  drift(flash: number, bounce: number) {
    this.uniforms.uFlash.value = flash;
    this.fill.intensity = this.steady * bounce * (1 + 2.5 * flash) + 0.5 * flash;
  }
}
