// The headlights' beams, as they show in the air at night when something hangs or falls in it: snow, rain or fog. In clear air there's nothing
// to see, and nothing is drawn. Each beam is added up along the way from the eye through a flat cone in front of the car, in a few steps and
// without looking at what else is in the picture, so it costs a phone little. It ends at the road, taken as flat under the car.
import * as THREE from "three";
import { MIST_TALL, air, type Airs } from "./air.ts";

/** How far ahead the beams show, m, how fast the shape around them widens and rises, and how far each lamp is from the middle, m. */
const LONG = 24, WIDE = 0.8, RISE = 0.36, APART = 0.66;
/** Height of the lamps over the road, m: carLook.ts puts them there. */
const HIGH = 0.8;
/** How much light the air throws back, by what's in it: by eye. In heavy snow it shows best, and rain is clearer than either snow or fog. */
const SNOWY = 0.62, RAINY = 0.13, FOGGY = 60;

/** Share of its full strength a beam shows with, for what falls (mm an hour) and how thick the mist is there (per metre). */
export const shows = (rain: number, snow: number, mist: number) => Math.min(1, SNOWY * Math.sqrt(snow / 2.4) + RAINY * Math.sqrt(rain / 7) + Math.min(0.7, FOGGY * mist));

export class Beam {
  readonly mesh: THREE.Mesh;
  private readonly much = { value: 0 };

  constructor() {
    // A box that widens away from the car. Corners as metres ahead, up and to the right.
    const g = new THREE.BufferGeometry(), at: number[] = [];
    for (const a of [-0.1, LONG]) for (const up of [-1, 1]) for (const right of [-1, 1]) at.push(a, up * (0.3 + RISE * a), right * (APART + 0.3 + WIDE * a));
    g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
    g.setIndex([0, 1, 2, 2, 1, 3, 4, 6, 5, 5, 6, 7, 0, 4, 1, 1, 4, 5, 2, 3, 6, 6, 3, 7, 0, 2, 4, 4, 2, 6, 1, 5, 3, 3, 5, 7]);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uBeam: { value: air.lamps }, uMuch: this.much }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `
uniform vec4 uBeam[2];
varying vec3 vWay;
varying float vWithin;
void main() {
  vec3 ahead = uBeam[1].xyz, right = normalize(vec3(-ahead.z, 0.0, ahead.x)), up = cross(right, ahead), eye = cameraPosition - uBeam[0].xyz;
  vWay = uBeam[0].xyz + ahead * position.x + up * position.y + right * position.z - cameraPosition;
  // With the eye among the light, its far side is drawn, over everything. From outside it's the near side, where nothing stands before it.
  float a = dot(eye, ahead);
  vWithin = a > -0.6 && a < ${(LONG + 0.5).toFixed(1)} && abs(dot(eye, up)) < 0.8 + ${RISE.toFixed(2)} * a && abs(dot(eye, right)) < ${(APART + 0.8).toFixed(2)} + ${WIDE.toFixed(2)} * a ? 1.0 : 0.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + vWay, 1.0);
  if (vWithin > 0.5) gl_Position.z = -0.999 * gl_Position.w;
}`,
      fragmentShader: `
uniform vec4 uBeam[2];
uniform float uMuch;
varying vec3 vWay;
varying float vWithin;
void main() {
  if (vWithin < 0.5 && !gl_FrontFacing) discard;
  vec3 ray = normalize(vWay), ahead = uBeam[1].xyz, right = normalize(vec3(-ahead.z, 0.0, ahead.x)), up = cross(right, ahead), eye = cameraPosition - uBeam[0].xyz;
  float down = dot(ray, up), end = down < -0.001 ? min(200.0, (dot(eye, up) + ${HIGH.toFixed(1)}) / -down) : 200.0, sum = 0.0;
  for (int side = -1; side < 2; side += 2) {
    vec3 from = eye - right * (${APART.toFixed(2)} * float(side));
    // Steps are close together where the way passes near the lamp, and add up to light that thins out as 1 / (16 + distance squared).
    float mid = -dot(from, ray), near = sqrt(max(0.0, dot(from, from) - mid * mid) + 16.0), a = atan(-mid / near), b = atan((end - mid) / near);
    for (int k = 0; k < 5; k++) {
      vec3 p = from + ray * (mid + near * tan(mix(a, b, (float(k) + 0.5) / 5.0)));
      float far = dot(p, ahead);
      if (far <= 0.05) continue;
      float rise = p.y / far - ahead.y, off2 = dot(p, p) / (far * far) - 1.0;
      sum += (b - a) / near * exp(-7.0 * off2 - 14.0 * rise * rise) * smoothstep(0.0, 0.5, far) * (1.0 - smoothstep(${(0.45 * LONG).toFixed(1)}, ${LONG.toFixed(1)}, far));
    }
  }
  vec3 light = vec3(1.0, 0.93, 0.8) * uMuch * uBeam[0].w * sum;
  light *= 0.4 / (1.0 + light);
  #ifndef TONE_MAPPING
  light *= 3.75; // the film look's night is exposed for less, and its haze takes some of this back out
  #endif
  gl_FragColor = vec4(light, 0.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef TONE_MAPPING
  gl_FragColor.a = gl_FragColor.g; // without the film's curve to come, light laid on a white road would leave nothing of the road
  #endif
}`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5.5; // after flakes and drops far behind it, and before the glare of the lamps
    this.mesh.visible = false;
  }
  /** A car's lamps are lit. A flashlight's flatness is 0: from behind it, a beam would hide what it's pointed at. */
  get on(): boolean {
    return air.lamps[3] > 0 && air.lamps[7] > 0;
  }
  set({ rain, snow }: Pick<Airs, "rain" | "snow">) {
    const [amount, floor] = air.mist, much = this.on ? shows(rain, snow, amount * Math.exp(Math.min(1.5, (floor - air.lamps[1]) / MIST_TALL))) : 0;
    this.much.value = 0.028 * much;
    this.mesh.visible = much > 0.02;
  }
}
