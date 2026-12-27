// The car as it's drawn: body, four wheels that turn and ride up and down, lamps, the dust it leaves on dirt. The shape is models/car.py's.
import * as THREE from "three";
import { air } from "../scene/air.ts";
import type { Pictures } from "../scene/models.ts";
import { shapesIn } from "../scene/models.ts";
import type { Sky } from "../scene/sky.ts";
import { softShade } from "./beasts.ts";
import { BASE, TRACK, wrap, type Car } from "./car.ts";

const BEAM = 26, RADIUS = 0.39, PUFFS = 60, FRONT = 1.33, REAR = FRONT - BASE;
const WHEELS: [number, number][] = [[FRONT, -1], [FRONT, 1], [REAR, -1], [REAR, 1]]; // z grows to the right

const at = new THREE.Vector3(), size = new THREE.Vector3(), still = new THREE.Quaternion();

/** Something on a spring that follows a moving target without trailing behind it. */
class Spring {
  v = 0;
  private rate = 0;
  private last = NaN;
  constructor(private readonly stiff: number, private readonly damp: number, public at = 0) {}
  jump(to: number) {
    this.at = this.last = to;
    this.v = this.rate = 0;
  }
  step(to: number, dt: number): number {
    if (Number.isNaN(this.last)) this.jump(to);
    this.rate += ((to - this.last) / dt - this.rate) * Math.min(1, 10 * dt);
    const from = this.last, n = Math.ceil(dt * 120);
    for (let k = 1; k <= n; k++) {
      const h = dt / n, aim = from + ((to - from) * k) / n;
      this.v += (this.stiff ** 2 * (aim - this.at) + 2 * this.damp * this.stiff * (this.rate - this.v)) * h;
      this.at += this.v * h;
    }
    this.last = to;
    return this.at;
  }
}

export class CarLook {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly wheels: THREE.Object3D[] = [];
  private readonly shade: THREE.Mesh;
  private readonly dust: THREE.Points;
  private readonly puffs = Array.from({ length: PUFFS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vz: 0, age: 9, life: 1 }));
  private next = 0;
  private owed = 0;
  private readonly up = new Spring(13, 0.8);
  private readonly pitch = new Spring(12, 0.7);
  private readonly roll = new Spring(11, 0.6);
  private readonly rides = WHEELS.map(() => 0);
  private readonly uniforms = { uSky: { value: new THREE.Color() }, uLand: { value: new THREE.Color() }, uBrake: { value: 0 }, uLamps: { value: 0 } };
  private readonly tall = { value: 800 };
  private readonly air = { value: new THREE.Color() };
  private slip = 0;

  static async load(from: Pictures, sky: Sky): Promise<CarLook> {
    return new CarLook(await shapesIn(await from.model("car.glb")), sky);
  }
  private constructor(shapes: Map<string, THREE.BufferGeometry>, private readonly sky: Sky) {
    const mat = this.paint(), mesh = (name: string) => {
      const g = shapes.get(name);
      if (!g) throw new Error(`${name} isn't in the model file`);
      const o = new THREE.Mesh(g, mat);
      o.receiveShadow = true;
      return o;
    };
    this.body.add(mesh("car"));
    this.group.add(this.body);
    this.body.rotation.order = "YZX";
    for (const [, side] of WHEELS) {
      const o = mesh("wheel");
      o.rotation.order = "YXZ";
      o.userData.side = side;
      this.wheels.push(o);
      this.body.add(o);
    }
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 3.1).rotateX(-Math.PI / 2), softShade(0.62));
    // Its own coordinates run to 1 at the edge, whatever its size.
    (this.shade.material as THREE.ShaderMaterial).vertexShader = "varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; vAt = sign(vAt) * pow(abs(vAt), vec2(1.7)); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }";
    this.shade.renderOrder = 1;
    this.group.add(this.shade);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * PUFFS), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aPuff", new THREE.BufferAttribute(new Float32Array(2 * PUFFS), 2).setUsage(THREE.DynamicDrawUsage));
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTall: this.tall, uAir: this.air },
      vertexShader: "uniform float uTall; attribute vec2 aPuff; varying float vThick; void main() { vThick = aPuff.y; vec4 p = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = clamp(projectionMatrix[1][1] * uTall * aPuff.x / max(-p.z, 0.1), 0.0, 400.0); }",
      fragmentShader: "uniform vec3 uAir; varying float vThick; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(uAir, vThick * (1.0 - smoothstep(0.0, 1.0, d)));\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}",
    }));
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 6;
    this.group.add(this.dust);
  }

  private paint(): THREE.Material {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    mat.customProgramCacheKey = () => "car";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.uniforms);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aKind;\nflat varying float vKind;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvKind = aKind;");
      // Kinds: 0 plain, 1 paint, 2 glass, 3 metal, 4 front lamp, 5 tail lamp.
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nflat varying float vKind;\nuniform vec3 uSky, uLand;\nuniform float uBrake, uLamps;")
        .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vKind < 0.5 ? 0.85 : vKind < 1.5 ? 0.34 : vKind < 2.5 ? 0.1 : vKind < 3.5 ? 0.4 : 0.2;")
        .replace("#include <emissivemap_fragment>", "if (vKind > 4.5) totalEmissiveRadiance += vec3(1.0, 0.03, 0.02) * (0.25 * uLamps + 2.2 * uBrake);\nelse if (vKind > 3.5) totalEmissiveRadiance += vec3(1.0, 0.93, 0.78) * (0.15 + 5.0 * uLamps);")
        // There's no picture of the surroundings to reflect: sky above, land below, more of it at a glancing angle.
        .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
if (vKind > 0.5 && vKind < 3.5) {
  vec3 mirror = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  float glance = pow(1.0 - saturate(dot(geometryViewDir, geometryNormal)), 5.0), shine = vKind < 1.5 ? 0.05 + 0.55 * glance : vKind < 2.5 ? 0.09 + 0.85 * glance : 0.45;
  reflectedLight.indirectSpecular += mix(uLand, uSky, smoothstep(-0.12, 0.2, mirror.y)) * shine;
}`);
    };
    return mat;
  }

  /** Put it straight where it is, without rocking there. */
  settle(car: Car, height: (x: number, z: number) => number) {
    const s = this.stand(car, height);
    this.up.jump(s.up);
    this.pitch.jump(s.pitch);
    this.roll.jump(s.roll);
    for (const p of this.puffs) p.age = 9;
  }
  private readonly feet = [0, 0, 0, 0];
  private stand(car: Car, height: (x: number, z: number) => number) {
    const [hx, hz] = car.heading, f = this.feet;
    WHEELS.forEach(([along, side], k) => (f[k] = height(car.x + hx * along - hz * side * (TRACK / 2), car.z + hz * along + hx * side * (TRACK / 2))));
    const front = (f[0] + f[1]) / 2, back = (f[2] + f[3]) / 2, pitch = Math.atan2(front - back, BASE), tilt = Math.atan2((f[1] + f[3] - f[0] - f[2]) / 2, TRACK);
    // The plain look's ground is too coarse for a narrow road's level bed and tilts it, up to 18 degrees where the map has 3. Past 5 degrees the springs take up most of it.
    const most = 0.087, roll = Math.sign(tilt) * (Math.min(most, Math.abs(tilt)) + 0.35 * Math.max(0, Math.abs(tilt) - most));
    // The car's middle isn't halfway between the axles.
    return { up: back + ((front - back) * -REAR) / BASE, pitch, roll };
  }

  /** Puts the world into a box around the car, -1 to 1 each way, that stops short of the road. */
  box(out: THREE.Matrix4) {
    this.body.updateMatrixWorld(true);
    out.compose(at.set(0, 1.02, 0), still, size.set(2.45, 0.92, 1.25)).premultiply(this.body.matrixWorld).invert();
  }
  /** Where it is now: the middle of the car, about where a driver's eyes are. */
  readonly seat = new THREE.Vector3();
  draw(car: Car, dt: number, height: (x: number, z: number) => number, screen: number) {
    const s = this.stand(car, height), fast = Math.min(1, Math.abs(car.speed) / 9), shake = car.on?.way.feel === "paved" && !car.rough ? 0 : car.rough ? 0.05 : 0.018, g = car.gone;
    const y = this.up.step(s.up + shake * fast * (Math.sin(g * 1.7) + Math.sin(g * 2.9 + 1)) * 0.5, dt), pitch = this.pitch.step(s.pitch, dt), roll = this.roll.step(s.roll, dt);
    this.slip += (wrap(Math.min(0.14, Math.max(-0.14, car.side * (car.on?.way.feel === "dirt" ? 0.02 : 0.006)))) - this.slip) * Math.min(1, 5 * dt);
    const nose = pitch + Math.max(-0.045, Math.min(0.03, car.push * 0.006)) + shake * fast * Math.sin(g * 1.3) * 0.25, lean = -roll + Math.max(-0.05, Math.min(0.05, car.side * 0.006)); // a left turn presses the right side down
    this.body.position.set(car.x, y, car.z);
    this.body.rotation.set(lean, car.yaw + this.slip, nose);
    this.wheels.forEach((o, k) => {
      const [along, side] = WHEELS[k], flat = y + along * Math.sin(nose) + side * (TRACK / 2) * Math.sin(lean) * -1;
      this.rides[k] += (Math.max(-0.12, Math.min(0.13, this.feet[k] - flat)) - this.rides[k]) * Math.min(1, 25 * dt);
      o.position.set(along, RADIUS + this.rides[k], side * (TRACK / 2));
      const steer = k < 2 ? car.wheel * 0.5 / (1 + Math.abs(car.speed) * 0.06) : 0;
      o.rotation.set(0, steer + (side > 0 ? Math.PI : 0), ((side > 0 ? 1 : -1) * car.gone) / RADIUS);
    });
    this.shade.position.set(car.x, y + 0.05, car.z);
    this.shade.rotation.order = "YZX";
    this.shade.rotation.set(-roll, car.yaw + this.slip, pitch);
    this.seat.set(car.x, y + 1.25, car.z);
    const { fill, sun } = this.sky, u = this.uniforms;
    u.uSky.value.copy(fill.color).multiplyScalar(fill.intensity * 0.9);
    u.uLand.value.copy(fill.groundColor).multiplyScalar(0.25 * (fill.intensity + sun.intensity * 0.4));
    u.uLamps.value = sun.intensity < 1.3 ? 1 : 0;
    u.uBrake.value += ((car.braking ? 1 : 0) - u.uBrake.value) * Math.min(1, 18 * dt);
    // Headlights: from the front bumper, along the car, and only as strong as it's dark, so a rainy noon pays nothing for them.
    const l = air.lamps, [hx, hz] = car.heading, level = Math.cos(nose);
    l.set([car.x + 1.95 * hx, y + 0.8 + 1.95 * Math.sin(nose), car.z + 1.95 * hz, BEAM * this.sky.uniforms.uNight.value, hx * level, Math.sin(nose), hz * level, 16]);
    this.tall.value = screen;
    this.blow(car, dt, y);
  }

  /** Lamps off: nobody's in it. */
  off() {
    air.lamps[3] = this.uniforms.uLamps.value = 0;
  }

  /** Dust off the back wheels, where the road isn't paved. */
  private blow(car: Car, dt: number, y: number) {
    const { sun, fill } = this.sky, spots = this.dust.geometry.getAttribute("position") as THREE.BufferAttribute, puff = this.dust.geometry.getAttribute("aPuff") as THREE.BufferAttribute, v = Math.abs(car.speed);
    const loose = car.rough ? 0.7 : car.on?.way.feel === "dirt" ? 1 : car.on?.way.feel === "lane" ? 0.15 : 0;
    // By the light there is, or dust would glow at night.
    this.air.value.setRGB(0.4, 0.33, 0.24).multiplyScalar(0.28 * sun.intensity * Math.max(0.3, this.sky.toSun.y) + 0.5 * fill.intensity * Math.min(1, 6 * fill.color.g));
    this.owed += v > 3 ? loose * dt * Math.min(26, 2.2 * v) : 0;
    const [hx, hz] = car.heading;
    for (; this.owed >= 1; this.owed--) {
      const p = this.puffs[(this.next = (this.next + 1) % PUFFS)], side = (this.next % 2 ? 1 : -1) * 0.75, wild = Math.sin(this.next * 12.9 + car.gone);
      Object.assign(p, { x: car.x + hx * (REAR - 0.3) - hz * side, y: y + 0.15, z: car.z + hz * (REAR - 0.3) + hx * side, vx: hx * car.speed * 0.25 + wild, vz: hz * car.speed * 0.25 - wild, age: 0, life: 1.5 + 0.6 * Math.abs(wild) });
    }
    let any = false;
    this.puffs.forEach((p, k) => {
      p.age += dt;
      const t = p.age / p.life;
      if (t < 1) {
        any = true;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y += 0.7 * dt;
        p.vx *= 1 - 1.5 * dt;
        p.vz *= 1 - 1.5 * dt;
      }
      spots.setXYZ(k, p.x, p.y, p.z);
      puff.setXY(k, 0.5 + 2.6 * Math.sqrt(Math.min(1, t)), t < 1 ? 0.18 * Math.min(1, t * 8) * (1 - t) ** 1.5 * loosen(v) : 0);
    });
    this.dust.visible = any;
    if (any) spots.needsUpdate = puff.needsUpdate = true;
  }
}
const loosen = (v: number) => Math.min(1, 0.4 + v / 14);
