// How the car takes the light: paint, metal, glass and lamps, with a made-up reflection of sky, hills and road in them, and the shadow it
// throws on the ground. Only the car draws with these, so it covers few pixels and can have more
// worked out at each. The numbers in the shaders are by eye.
import * as THREE from "three";
import { AMBER, LAMP, TAIL } from "./carShape.ts";

export const carLight = () => ({
  /** The light from above, from the horizon, and from the ground. */
  uSky: { value: new THREE.Color() }, uHaze: { value: new THREE.Color() }, uLand: { value: new THREE.Color() },
  /** The sun, or what stands in for it: which way, and how bright. */
  uToSun: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: new THREE.Color() },
  uBrake: { value: 0 }, uLamps: { value: 0 }, /** Dust on it, 0 to 1. */ uDust: { value: 0 },
  /** Where it is, for hills that go by in the paint. */
  uWhere: { value: new THREE.Vector2() },
});
export type CarLight = ReturnType<typeof carLight>;

/** What the car mirrors. There's no picture of its surroundings: sky above, a line of hills and trees, and the ground. */
const AROUND = /* glsl */ `
uniform vec3 uSky, uHaze, uLand;
uniform vec2 uWhere;
vec3 around(vec3 d, float rough) {
  vec2 a = d.xz / max(length(d.xz), 1e-3), w = uWhere * 0.02;
  float hills = 0.13 + 0.05 * sin(a.x * 4.1 + a.y * 2.3 + w.x) + 0.035 * sin(a.y * 9.7 - a.x * 6.1 + w.y) + 0.018 * sin(a.x * 31.0 + a.y * 23.0 + w.x * 7.0);
  float soft = 0.025 + 0.55 * rough;
  vec3 sky = mix(uHaze, uSky, smoothstep(0.0, 0.65, d.y)), land = mix(uLand * 0.35, uLand, smoothstep(0.05, -0.35, d.y));
  return mix(land, sky, smoothstep(hills - soft, hills + soft, d.y));
}
/** How much of the light from there comes back off something clear, at this angle. */
float glance(float facing) { return 0.04 + 0.96 * pow(1.0 - facing, 5.0); }
`;

/** The close-up road is drawn as if it were a little nearer than it is, so the ground doesn't come through (roadside.ts). The car and its shade
 * go along, or it would cover the feet of the wheels. `by`: how much more than the road, m. */
const closer = (by: number) => `{ float off = length(mvPosition.xyz); vec4 near_ = projectionMatrix * vec4(mvPosition.xyz * (1.0 - (${by.toFixed(3)} + min(0.5, 0.12 + 0.02 * off)) / max(off, 1.0)), 1.0); gl_Position.z = near_.z / near_.w * gl_Position.w; }`;
const nearer = (vertex: string, by: number) => vertex.replace("#include <project_vertex>", `#include <project_vertex>\n${closer(by)}`);

export function carPaint(light: CarLight, ground: { uLaden: { value: number } }): THREE.Material {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
  mat.customProgramCacheKey = () => "car";
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, light, { uLaden: ground.uLaden });
    s.vertexShader = nearer(s.vertexShader, 0.06).replace("#include <common>", "#include <common>\nattribute vec4 aLook;\nflat varying vec3 vMade;\nvarying float vAir;\nvarying vec3 vSpot;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvMade = vec3(aLook.x, aLook.zw / 255.0);\nvAir = aLook.y / 255.0;\nvSpot = position;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nflat varying vec3 vMade;\nvarying float vAir;\nvarying vec3 vSpot;\nuniform float uBrake, uLamps, uDust, uLaden;\n${AROUND}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
bool lamp = vMade.x > ${LAMP - 0.5} && vMade.x < ${AMBER + 0.5};
float specks = sin(vSpot.x * 37.0 + sin(vSpot.z * 29.0) * 2.0) * sin(vSpot.y * 41.0 + sin(vSpot.x * 23.0) * 2.0) * 0.5 + 0.5;
float dust = lamp ? 0.0 : uDust * smoothstep(1.0, 0.45, vSpot.y + 0.12 * specks) * (0.35 + 0.65 * vAir);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.235, 0.16), dust);`)
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(vMade.y, 0.95, dust);")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vMade.z * (1.0 - dust);")
      // Snow lies on what faces up, once it has been falling.
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
vec3 upward = inverseTransformDirection(normal, viewMatrix);
float snow = lamp ? 0.0 : smoothstep(0.0, 0.25, uLaden * smoothstep(0.55, 0.9, upward.y) * smoothstep(0.25, 0.7, vAir) * 1.45 - 0.3 - 0.35 * specks);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.96), snow);
roughnessFactor = mix(roughnessFactor, 0.95, snow);
metalnessFactor *= 1.0 - snow;`)
      .replace("#include <emissivemap_fragment>", `if (vMade.x > ${LAMP - 0.5} && vMade.x < ${LAMP + 0.5}) totalEmissiveRadiance += vec3(1.0, 0.94, 0.82) * (0.12 + 7.0 * uLamps);
else if (vMade.x > ${TAIL - 0.5} && vMade.x < ${TAIL + 0.5}) totalEmissiveRadiance += vec3(1.0, 0.012, 0.008) * (0.04 + 0.5 * uLamps + 1.3 * uBrake);
else if (vMade.x > ${AMBER - 0.5} && vMade.x < ${AMBER + 0.5}) totalEmissiveRadiance += vec3(1.0, 0.3, 0.02) * 0.5 * uLamps;`)
      // It throws no shadow on itself, so where it sees little of its surroundings the sun hardly gets in either.
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
float open_ = smoothstep(0.12, 0.6, vAir);
reflectedLight.directDiffuse *= open_;
reflectedLight.directSpecular = min(reflectedLight.directSpecular * open_, vec3(1.6)); // or the sun on a thin edge would sparkle
reflectedLight.indirectDiffuse *= vAir;
vec3 off = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
float back = glance(saturate(dot(geometryNormal, geometryViewDir)));
reflectedLight.indirectSpecular += around(off, roughnessFactor) * mix(vec3(back), diffuseColor.rgb, metalnessFactor) * (1.0 - 0.9 * smoothstep(0.35, 0.9, roughnessFactor) * (1.0 - metalnessFactor)) * vAir * vAir;`);
  };
  return mat;
}

/** Windows: dark glass to see through, that mirrors the sky at a slant, and the sun. Lamps and shadows hardly show on it, so it leaves them out. */
export function carGlass(light: CarLight): THREE.Material {
  return new THREE.ShaderMaterial({
    uniforms: light, transparent: true, depthWrite: false,
    vertexShader: `varying vec3 vFacing, vTo;
void main() {
  vec4 at = modelMatrix * vec4(position, 1.0), mvPosition = viewMatrix * at;
  vFacing = mat3(modelMatrix) * normal;
  vTo = at.xyz - cameraPosition;
  gl_Position = projectionMatrix * mvPosition;
  ${closer(0.06)}
}`,
    fragmentShader: `uniform vec3 uToSun, uSun;
varying vec3 vFacing, vTo;
${AROUND}
void main() {
  vec3 n = normalize(vFacing), d = normalize(vTo), off = reflect(d, n);
  float back = glance(clamp(-dot(n, d), 0.0, 1.0)), solid = 1.0 - 0.45 * (1.0 - back);
  // What it mirrors isn't thinned by how clear it is: only what's behind is.
  gl_FragColor = vec4((around(off, 0.05) + uSun * 9.0 * smoothstep(0.996, 0.9995, dot(off, uToSun))) * back / solid, solid);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
}

/** The glare round a lamp that's on and looks at the camera. Phones have no other glow. `tall`: the picture's height, dots. */
export function carGlow(light: CarLight, tall: { value: number }): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([2.09, 0.84, 0.66, 2.09, 0.84, -0.66, -2.13, 0.87, 0.77, -2.13, 0.87, -0.77], 3));
  return new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTall: tall, uLamps: light.uLamps, uBrake: light.uBrake },
    vertexShader: `#include <common>
uniform float uTall, uLamps, uBrake;
varying vec3 vGlow;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  bool front = position.x > 0.0;
  float seen = saturate(dot(normalize(-mvPosition.xyz), normalize(normalMatrix * vec3(front ? 1.0 : -1.0, 0.0, 0.0))));
  vGlow = front ? vec3(1.0, 0.9, 0.7) * 0.5 * uLamps * seen * seen : vec3(1.0, 0.03, 0.02) * (0.22 * uLamps + 0.3 * uBrake) * seen;
  gl_Position = projectionMatrix * mvPosition;
  ${closer(0.2)}
  gl_PointSize = projectionMatrix[1][1] * uTall * (front ? 0.75 : 0.45) / max(-mvPosition.z, 1.0);
}`,
    fragmentShader: "varying vec3 vGlow; void main() { float d = min(1.0, length(gl_PointCoord - 0.5) * 2.0); gl_FragColor = vec4(vGlow * pow(1.0 - d, 3.0), 1.0);\n#include <colorspace_fragment>\n}",
  }));
}

/** What the car takes from the light on the ground: its shadow, for the light from the sun or the moon, and the dark under it, for the rest.
 * It multiplies what's drawn there by the share that's left, so in the shade of a tree or a cloud there's no second shadow. The car is three
 * boxes for this: exact enough for a soft edge. */
export function carShade(uLamps: { value: number }): THREE.Material & { sun: THREE.Vector3; turn: THREE.Matrix4 } {
  const sun = new THREE.Vector3(0, 1, 0), turn = new THREE.Matrix4();
  const mat = new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uCarSun: { value: sun }, uCarTurn: { value: turn }, uLamps });
    s.vertexShader = nearer(s.vertexShader, 0.03).replace("#include <common>", "#include <common>\nuniform mat4 uCarTurn;\nvarying vec3 vFrom;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvFrom = (uCarTurn * modelMatrix * vec4(position, 1.0)).xyz;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
uniform vec3 uCarSun;
uniform float uLamps;
varying vec3 vFrom;
/** How far the way to the sun goes through a box: a little is the soft edge of its shadow. */
float through(vec3 mid, vec3 size, float soft) {
  vec3 m = 1.0 / uCarSun, n = m * (vFrom - mid), k = abs(m) * size, near = -n - k, far = -n + k;
  return smoothstep(0.0, soft, min(min(far.x, far.y), far.z) - max(max(max(near.x, near.y), near.z), 0.0));
}
float beside(vec2 at, vec2 size) { vec2 d = abs(vFrom.xz - at) - size; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }`)
      .replace("#include <opaque_fragment>", `
float dark = max(max(through(vec3(-0.02, 0.76, 0.0), vec3(2.12, 0.34, 0.93), 0.35), through(vec3(-0.75, 1.45, 0.0), vec3(1.25, 0.42, 0.74), 0.35)), through(vec3(-0.02, 0.42, 0.0), vec3(1.74, 0.1, 0.8), 0.25)) * (1.0 - 0.4 * uLamps); // its own lamps brighten what the moon doesn't reach
float under = 0.9 * smoothstep(0.85, -0.4, beside(vec2(0.0), vec2(2.0, 0.8)));
for (float x = -1.30; x < 2.0; x += 2.63) under = max(under, 0.97 * smoothstep(0.22, -0.03, min(beside(vec2(x, 0.8), vec2(0.13, 0.12)), beside(vec2(x, -0.8), vec2(0.13, 0.12)))));
vec3 sunny = reflectedLight.directDiffuse, rest = reflectedLight.indirectDiffuse;
outgoingLight = (sunny * (1.0 - dark) * (1.0 - 0.5 * under) + rest * (1.0 - under)) / max(sunny + rest, vec3(1e-5));
#include <opaque_fragment>`);
  };
  return Object.assign(mat, { sun, turn });
}
