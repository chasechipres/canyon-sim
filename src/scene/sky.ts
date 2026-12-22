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
  readonly sun = new THREE.DirectionalLight(0xffffff, 3);
  readonly fill = new THREE.HemisphereLight(0xffffff, 0x554a3c, 1);
  readonly fog = new THREE.FogExp2(0xffffff, 0.00004);
  readonly toSun = new THREE.Vector3(0, 1, 0);
  readonly horizon = new THREE.Color();
  private readonly uniforms = {
    uTop: { value: new THREE.Color() }, uHorizon: { value: this.horizon }, uSun: { value: new THREE.Color() },
    uToSun: { value: this.toSun }, uNight: { value: 0 },
  };

  constructor(mapSize: number, shadowPx: number) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(1, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, depthTest: false,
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
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    const s = this.sun.shadow, half = mapSize * 0.71;
    this.sun.castShadow = true;
    s.mapSize.set(shadowPx, shadowPx);
    s.camera.left = s.camera.bottom = -half;
    s.camera.right = s.camera.top = half;
    s.camera.near = 100;
    s.camera.far = 14000;
    s.bias = -0.0004;
    s.normalBias = 2;
    s.autoUpdate = false; // the sun moves slowly: redraw only when told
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
    this.sun.color.copy(deg < -1 ? new THREE.Color(0x9fb8ff) : warm);
    this.sun.intensity = deg < -1 ? 0.35 : 3.4 * THREE.MathUtils.smoothstep(deg, -1, 14) * (1 - 0.8 * cloud) + 0.05;
    this.sun.position.copy(this.toSun).multiplyScalar(7000);
    this.fill.color.copy(top).lerp(low, 0.35).lerp(new THREE.Color(0xffffff), 0.35 * day);
    this.fill.groundColor.set(0x5d5140);
    this.fill.intensity = 0.3 + 1.25 * day;
    this.fog.color.copy(this.horizon);
    this.sun.shadow.needsUpdate = true;
  }
}
