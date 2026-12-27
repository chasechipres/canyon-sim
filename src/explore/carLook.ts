// The car as it's drawn: body, four wheels that turn and ride up and down, lamps, the dust it leaves on dirt and the snow it throws. The shape is models/car.py's.
import * as THREE from "three";
import { air } from "../scene/air.ts";
import type { Pictures } from "../scene/models.ts";
import type { Sky } from "../scene/sky.ts";
import { onRoad } from "../scene/snow.ts";
import { BASE, TRACK, wrap, type Car } from "./car.ts";
import { carGlass, carGlow, carLight, carPaint, carShade } from "./carPaint.ts";
import { carShapes } from "./carShape.ts";

const BEAM = 26, RADIUS = 0.42, PUFFS = 200, FRONT = 1.33, REAR = FRONT - BASE;
const WHEELS: [number, number][] = [[FRONT, -1], [FRONT, 1], [REAR, -1], [REAR, 1]]; // z grows to the right

/** Besides clouds, what wheels throw on snow. */
const POWDER = 1, CLOD = 2;
type Ground = Record<"uSnow" | "uLaden", { value: number }>;

/** Its shade is laid over the ground in a net of this many squares each way, this far across, m. */
const NET = 12, SHADE = 9.6;
/** Where the spare hangs, and how it's turned: its good side to the back. */
const SPARE = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-2.32, 0.93, 0);

const tint = new THREE.Color(), shade = new THREE.Color(), at = new THREE.Vector3(), size = new THREE.Vector3(), still = new THREE.Quaternion();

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
  private readonly shade: THREE.Mesh<THREE.PlaneGeometry, ReturnType<typeof carShade>>;
  private readonly dust: THREE.Points;
  private readonly glow: THREE.Points;
  private readonly puffs = Array.from({ length: PUFFS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 9, life: 1, kind: 0 }));
  private next = 0;
  private owed = 0;
  private readonly up = new Spring(13, 0.8);
  private readonly pitch = new Spring(12, 0.7);
  private readonly roll = new Spring(11, 0.6);
  private readonly rides = WHEELS.map(() => 0);
  private readonly light = carLight();
  private readonly tall = { value: 800 };
  private readonly air = { value: new THREE.Color() };
  /** What of the sun comes through what the wheels throw, for whoever looks toward it. */
  private readonly through = { value: new THREE.Color() };
  private readonly snowy = { value: 0 };
  private slip = 0;

  static async load(from: Pictures, sky: Sky, ground: Ground): Promise<CarLook> {
    return new CarLook(await carShapes(await from.model("car.glb")), sky, ground);
  }
  private constructor(shapes: Awaited<ReturnType<typeof carShapes>>, private readonly sky: Sky, private readonly ground: Ground) {
    const paint = carPaint(this.light, ground), glass = new THREE.Mesh(shapes.glass, carGlass(this.light)), spare = new THREE.Mesh(shapes.wheel, paint);
    spare.applyMatrix4(SPARE);
    glass.renderOrder = 2; // over its own shade on the ground
    this.glow = carGlow(this.light, this.tall);
    this.glow.renderOrder = 7;
    this.body.add(new THREE.Mesh(shapes.body, paint), glass, spare, this.glow);
    this.group.add(this.body);
    this.body.rotation.order = "YZX";
    for (const [, side] of WHEELS) {
      const o = new THREE.Mesh(shapes.wheel, paint);
      o.rotation.order = "YXZ";
      o.userData.side = side;
      this.wheels.push(o);
      this.body.add(o);
    }
    for (const o of this.body.children) o.receiveShadow = true;
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(SHADE, SHADE, NET, NET).rotateX(-Math.PI / 2), carShade(this.light.uLamps));
    this.shade.receiveShadow = true;
    this.shade.frustumCulled = false;
    this.shade.renderOrder = 1;
    this.group.add(this.shade);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * PUFFS), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aPuff", new THREE.BufferAttribute(new Float32Array(2 * PUFFS), 2).setUsage(THREE.DynamicDrawUsage));
    this.dust = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uTall: this.tall, uAir: this.air, uThrough: this.through, uToSun: this.light.uToSun, uSnowy: this.snowy },
      vertexShader: `uniform float uTall, uSnowy;
uniform vec3 uToSun;
attribute vec2 aPuff;
varying float vThick, vEdge, vToward;
void main() {
  vec4 p = viewMatrix * vec4(position, 1.0);
  float size = projectionMatrix[1][1] * uTall * aPuff.x / max(-p.z, 0.1), toward = max(0.0, dot(normalize(position - cameraPosition), uToSun));
  vToward = toward * toward * toward * toward;
  vEdge = aPuff.x < 0.2 ? 0.45 : 0.0; // small bits have an edge, clouds have none
  vThick = aPuff.y * min(1.0, size) * (vEdge > 0.0 ? smoothstep(1.5, 4.0, -p.z) : 1.0); // right before the eye they'd be balls
  gl_Position = projectionMatrix * p;
  // Drawn as if it were nearer by three times its size, or the road would cut white clouds off along a line.
  vec4 closer = projectionMatrix * vec4(p.xyz * (1.0 - min(0.6, 3.0 * uSnowy * aPuff.x / max(length(p.xyz), 0.1))), 1.0);
  gl_Position.z = closer.z / closer.w * gl_Position.w;
  gl_PointSize = clamp(size, 1.0, 400.0);
}`,
      fragmentShader: `uniform float uSnowy;
uniform vec3 uAir, uThrough;
varying float vThick, vEdge, vToward;
void main() {
  float thick = vThick * (1.0 - smoothstep(vEdge, 1.0, length(gl_PointCoord - 0.5) * 2.0));
  #ifndef TONE_MAPPING
  thick *= 1.0 - 0.45 * uSnowy * (1.0 - step(0.1, vEdge)); // laid on before the film's curve, and not after as on a phone, white hides more
  #endif
  gl_FragColor = vec4(uAir + uThrough * vToward, thick);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    }));
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 6;
    this.group.add(this.dust);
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
    out.compose(at.set(-0.35, 1.13, 0), still, size.set(2.75, 1.03, 1.25)).premultiply(this.body.matrixWorld).invert();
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
    this.lay(car, y, height);
    this.seat.set(car.x, y + 1.25, car.z);
    const { fill, sun, horizon } = this.sky, u = this.light, snowy = onRoad(this.ground.uSnow.value, !car.rough && car.on?.way.feel === "paved", car.on?.way.width ?? 0), dirty = (car.rough ? 1 : car.on?.way.feel === "paved" ? 0.25 : 0.7) * (1 - snowy);
    u.uSky.value.copy(fill.color).multiplyScalar(fill.intensity * 0.9);
    u.uHaze.value.copy(horizon).multiplyScalar(0.6).add(u.uSky.value);
    u.uLand.value.copy(fill.groundColor).multiplyScalar(0.25 * (fill.intensity + sun.intensity * 0.4));
    u.uLamps.value = Math.max(this.sky.dark, sun.intensity < 1.3 ? 1 : 0); // a clear night's moon is as bright as that
    u.uBrake.value += ((car.braking ? 1 : 0) - u.uBrake.value) * Math.min(1, 18 * dt);
    this.glow.visible = u.uLamps.value + u.uBrake.value > 0.01;
    u.uDust.value += (dirty - u.uDust.value) * Math.min(1, dt * fast * 0.03);
    u.uWhere.value.set(car.x, car.z);
    u.uToSun.value.copy(this.sky.toSun);
    u.uSun.value.copy(sun.color).multiplyScalar(sun.intensity);
    // Headlights: from the front bumper, along the car, and only as strong as it's dark, so a rainy noon pays nothing for them.
    const l = air.lamps, [hx, hz] = car.heading, level = Math.cos(nose);
    l.set([car.x + 1.95 * hx, y + 0.8 + 1.95 * Math.sin(nose), car.z + 1.95 * hz, BEAM * this.sky.dark, hx * level, Math.sin(nose), hz * level, 16]);
    this.tall.value = screen;
    this.blow(car, dt, y, snowy, snowy ? 1 - this.hill(car, dt, y, height) : 1);
  }

  private readonly laid = { x: NaN, z: 0, yaw: 0, y: 0, sun: 0 };
  /** Lay its shade over the ground, from under it to where its shadow falls. */
  private lay(car: Car, y: number, height: (x: number, z: number) => number) {
    const { shade, laid, sky: { toSun } } = this, { sun, turn } = shade.material;
    this.body.updateMatrixWorld(true);
    turn.copy(this.body.matrixWorld).invert();
    sun.copy(toSun).setY(Math.max(toSun.y, 0.28)).transformDirection(turn); // a low sun's shadow would go on for a hundred metres
    if (Math.abs(car.x - laid.x) + Math.abs(car.z - laid.z) + Math.abs(car.yaw - laid.yaw) + Math.abs(y - laid.y) + Math.abs(toSun.x - laid.sun) < 0.002) return;
    Object.assign(laid, { x: car.x, z: car.z, yaw: car.yaw, y, sun: toSun.x });
    const off = Math.min(2.6, 0.8 / Math.max(toSun.y, 0.28)) / Math.max(Math.hypot(toSun.x, toSun.z), 1e-3), x = car.x - toSun.x * off, z = car.z - toSun.z * off, net = shade.geometry.getAttribute("position") as THREE.BufferAttribute;
    shade.position.set(x, y, z);
    for (let k = 0; k < net.count; k++) net.setY(k, height(x + net.getX(k), z + net.getZ(k)) - y + 0.03);
    net.needsUpdate = true;
  }

  /** Lamps off: nobody's in it. */
  off() {
    air.lamps[3] = this.light.uLamps.value = this.light.uBrake.value = 0;
    this.glow.visible = false;
  }

  private readonly shaded = { by: 0, now: 0, next: 0 };
  /** How much a hill keeps the sun off the car, 0 to 1. White snow in the air would glow there otherwise. Looked up a few times a second. */
  private hill(car: Car, dt: number, y: number, height: (x: number, z: number) => number): number {
    const { shaded: s, sky: { toSun } } = this;
    if ((s.next -= dt) < 0) {
      s.next = 0.25;
      const flat = Math.max(1e-3, Math.hypot(toSun.x, toSun.z)), rise = toSun.y / flat;
      s.by = 0;
      for (let d = 10; d < 1500 && !s.by; d *= 1.5) if (height(car.x + (toSun.x / flat) * d, car.z + (toSun.z / flat) * d) > y + 1 + rise * d) s.by = 1;
    }
    return (s.now += (s.by - s.now) * Math.min(1, 4 * dt));
  }

  /** What the back wheels throw: dust where the road isn't paved, and on snow a white spray with clods of it that fall back. */
  private blow(car: Car, dt: number, y: number, snowy: number, sunny: number) {
    const { sun, fill, toSun } = this.sky, spots = this.dust.geometry.getAttribute("position") as THREE.BufferAttribute, puff = this.dust.geometry.getAttribute("aPuff") as THREE.BufferAttribute, v = Math.abs(car.speed);
    const loose = car.rough ? 0.7 : car.on?.way.feel === "dirt" ? 1 : car.on?.way.feel === "lane" ? 0.15 : 0, straight = 0.28 * sun.intensity * Math.max(0.3, toSun.y);
    // Fresh snow is looser than packed, and a wheel throws more of it as it slips.
    const snow = snowy * (0.6 + 0.4 * this.ground.uLaden.value + (car.rough ? 0.3 : 0) + 0.05 * Math.min(8, Math.abs(car.side) + Math.abs(car.push)));
    this.snowy.value = snowy;
    // By the light there is, or it would glow at night.
    this.air.value.setRGB(0.4, 0.33, 0.24).multiplyScalar(straight + 0.5 * fill.intensity * Math.min(1, 6 * fill.color.g));
    if (snowy > 0) this.air.value.lerp(tint.copy(sun.color).multiplyScalar(0.25 * sunny * sun.intensity * Math.max(0.5, toSun.y)).add(shade.copy(fill.color).multiplyScalar(0.75 * fill.intensity)), snowy);
    this.through.value.copy(sun.color).multiplyScalar(snowy * sunny * 0.2 * sun.intensity);
    this.owed += v > 3 ? dt * Math.min(26, 2.2 * v) * (loose * (1 - snowy) + 4 * snow) : 0;
    const [hx, hz] = car.heading;
    for (; this.owed >= 1; this.owed--) {
      const n = (this.next = (this.next + 1) % PUFFS), p = this.puffs[n], side = (n % 2 ? 1 : -1) * 0.75, wild = Math.sin(n * 12.9 + car.gone), odd = Math.sin(n * 78.2 + 3 * car.gone), hop = Math.min(1.3, 0.4 + v / 12), kind = snowy > 0.5 ? n % 6 >> 1 : 0;
      Object.assign(p, { x: car.x + hx * (REAR - 0.3) - hz * side, y: y + 0.15, z: car.z + hz * (REAR - 0.3) + hx * side, vx: hx * car.speed * 0.25 + wild, vy: 0.7, vz: hz * car.speed * 0.25 - wild, age: 0, life: 1.5 + 0.6 * Math.abs(wild), kind });
      // Powder and clods leave the wheel upward and are left behind.
      if (kind) Object.assign(p, { vx: hx * car.speed * (0.35 + 0.25 * odd) + 0.7 * wild, vy: (kind === POWDER ? 1.7 + 0.9 * odd : 1.9 + 1.3 * odd) * hop, vz: hz * car.speed * (0.35 + 0.25 * odd) - 0.7 * wild, life: 0.75 });
      else if (snowy > 0.5) Object.assign(p, { vy: 1.1 + 0.5 * odd, vx: p.vx * 1.4, vz: p.vz * 1.4, life: 0.75 * p.life });
    }
    let any = false;
    this.puffs.forEach((p, k) => {
      p.age += dt;
      const t = p.age / p.life;
      if (t < 1) {
        any = true;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        p.y += p.vy * dt;
        if (p.kind) p.vy -= (p.kind === CLOD ? 9.8 : 4) * dt; // the air holds powder up
        p.vx *= 1 - 1.5 * dt;
        p.vz *= 1 - 1.5 * dt;
      }
      spots.setXYZ(k, p.x, p.y, p.z);
      if (p.kind === CLOD) puff.setXY(k, 0.012 + 0.035 * ((k * 0.618) % 1) ** 2, t < 1 ? 0.9 * Math.min(1, 4 - 4 * t) : 0);
      else if (p.kind) puff.setXY(k, 0.22 + 0.7 * Math.min(1, t), t < 1 ? 0.42 * Math.min(1, t * 10) * (1 - t) : 0);
      else puff.setXY(k, 0.5 + 2.6 * Math.sqrt(Math.min(1, t)), t < 1 ? (0.18 + 0.2 * snowy) * Math.min(1, t * 8) * (1 - t) ** 1.5 * loosen(v) : 0);
    });
    this.dust.visible = any;
    if (any) spots.needsUpdate = puff.needsUpdate = true;
  }
}
const loosen = (v: number) => Math.min(1, 0.4 + v / 14);
