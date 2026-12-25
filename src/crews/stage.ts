// Draws the firefighters on the canyon: the machines and people, the line they've built, and what falls from the aircraft.
import * as THREE from "three";
import { NOISE_GLSL } from "../scene/fireGlsl.ts";
import type { Terrain } from "../scene/terrain.ts";
import { LINE, ROTOR, bucket, dozer, engine, helicopter, person, rotor, tanker } from "./shapes.ts";
import { flies, latest, stands, type Bit, type Craft, type Roster, type Unit } from "./roster.ts";

/** Where a unit is drawn: its feet or belly, the way it faces, and how fast it goes over the ground, m/s. */
export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Turn about the vertical, radians: 0 faces east, and growing turns it north. */
  yaw: number;
  speed: number;
  /** Metres above the ground. */
  up: number;
}

const PEOPLE = 20, MOST = { engine: 40, crew: 20 * PEOPLE, dozer: 10, air: 20 }, DROPS = 900, FALL = 5;
/** Width on the ground, m, and colour. Water leaves the ground dark, a bulldozer leaves it bare, and retardant is red. */
const LOOK: Record<Craft, [number, number]> = { engine: [4.5, 0x574b3d], crew: [2.2, 0x94836a], dozer: [6, 0x9c8b72], helicopter: [13, 0x4a4339], tanker: [20, 0x9c3a2c] };

const up = new THREE.Vector3(0, 1, 0), m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();

export class Stage {
  readonly group = new THREE.Group();
  private readonly paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05, flatShading: true });
  private readonly kinds: Record<"engine" | "crew" | "dozer" | "helicopter" | "tanker" | "rotor" | "bucket", THREE.InstancedMesh>;
  private readonly shade: THREE.InstancedMesh;
  private readonly falling: THREE.Points;
  private line: THREE.InstancedMesh | null = null;
  private laid = 0;
  private settle = 0;
  private readonly now = { value: 0 };
  /** Height of the picture, px. */
  readonly tall = { value: 800 };

  constructor(private readonly terrain: Terrain) {
    const make = (g: THREE.BufferGeometry, most: number, mat: THREE.Material = this.paint) => {
      const mesh = new THREE.InstancedMesh(g, mat, most);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    };
    this.kinds = { engine: make(engine(), MOST.engine), crew: make(person(), MOST.crew), dozer: make(dozer(), MOST.dozer), helicopter: make(helicopter(), MOST.air), tanker: make(tanker(), MOST.air), rotor: make(rotor(), MOST.air), bucket: make(bucket(), MOST.air) };
    // The sun's shadows are only drawn anew when the land changes, so what moves gets a soft dark patch under it.
    const soft = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
      vertexShader: "varying vec2 vAt; void main() { vAt = position.xz * 2.0; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0); }",
      fragmentShader: "varying vec2 vAt; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, 0.5 * (1.0 - smoothstep(0.35, 1.0, length(vAt)))); }",
    });
    this.shade = make(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), MOST.engine + MOST.dozer + MOST.air + MOST.crew, soft);
    this.shade.renderOrder = 1;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * DROPS), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(4 * DROPS), 4).setUsage(THREE.DynamicDrawUsage));
    this.falling = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTall: this.tall }, vertexShader: "uniform float uTall; attribute vec4 color; varying vec4 vColor; void main() { vColor = color; vec4 p = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_PointSize = clamp(projectionMatrix[1][1] * uTall * 1.1 / -p.z, 1.5, 80.0); }",
      fragmentShader: "varying vec4 vColor; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vColor.rgb, vColor.a * (1.0 - smoothstep(0.1, 1.0, d)));\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}",
    }));
    this.falling.frustumCulled = false;
    this.falling.renderOrder = 6;
    this.group.add(this.falling);
  }

  /** Lay the pieces of line that are new since last time. */
  private lay(bits: readonly Bit[]) {
    if (!this.line || bits.length > this.line.instanceMatrix.count) {
      const most = Math.max(1024, 2 * bits.length), was = this.line, g = new THREE.PlaneGeometry(1, 1, 2, 1).rotateX(-Math.PI / 2);
      g.setAttribute("aFrom", new THREE.InstancedBufferAttribute(new Float32Array(most), 1));
      const mat = new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.86, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -14 });
      mat.onBeforeCompile = (s) => {
        s.uniforms.uNow = this.now;
        // Narrow line would vanish from far off, so it's never drawn thinner than about two pixels.
        s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float aFrom;\nuniform float uNow;\nvarying vec3 vLay;\nvarying vec2 vOn;\nvarying float vThin;").replace("#include <begin_vertex>", `#include <begin_vertex>
transformed.z *= vThin = max(1.0, 0.0026 * distance(cameraPosition, instanceMatrix[3].xyz) / length(instanceMatrix[2].xyz));
vOn = position.xz * 2.0;
vLay = (instanceMatrix * vec4(transformed, 1.0)).xyz;
if (aFrom > uNow) transformed *= 0.0;`);
        // Ragged edges and bare patches, as on real ground.
        s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vLay;\nvarying vec2 vOn;\nvarying float vThin;${NOISE_GLSL}`).replace("#include <map_fragment>", `
float rough = fbm(vLay.xz * 0.55), fine = noise(vLay.xz * 3.1);
diffuseColor.rgb *= 0.72 + 0.4 * rough + 0.22 * fine + 0.7 * smoothstep(1.0, 3.0, vThin); // and lighter from far off, to tell it from the black
diffuseColor.a *= (1.0 - smoothstep(0.55, 1.0, abs(vOn.y) + 0.7 * (rough - 0.45))) * (1.0 - smoothstep(0.86, 1.0, abs(vOn.x))) * (0.72 + 0.28 * smoothstep(0.2, 0.5, rough));`);
      };
      this.line = new THREE.InstancedMesh(g, mat, most);
      this.line.frustumCulled = false;
      this.line.receiveShadow = true;
      this.line.renderOrder = 1;
      this.group.add(this.line);
      if (was) this.clearLine(was);
      this.laid = 0;
    }
    const from = this.line.geometry.getAttribute("aFrom") as THREE.InstancedBufferAttribute, c = new THREE.Color();
    if (this.laid < bits.length) {
      for (let k = this.laid; k < bits.length; k++) {
        this.rest(k, bits[k]);
        from.setX(k, bits[k].t);
        const own = 0.9 + 0.2 * Math.abs(Math.sin(k * 12.9898));
        this.line.setColorAt(k, c.set(LOOK[bits[k].by][1]).multiplyScalar(own));
      }
      from.needsUpdate = this.line.instanceColor!.needsUpdate = this.line.instanceMatrix.needsUpdate = true;
      this.laid = bits.length;
    } else if (bits.length) {
      // The ground sharpens as the camera comes near: lay some of it again each frame, all of it in turn.
      for (let k = 0; k < Math.min(120, bits.length); k++) {
        this.settle = (this.settle + 1) % bits.length;
        this.rest(this.settle, bits[this.settle]);
      }
      this.line.instanceMatrix.needsUpdate = true;
    }
    this.line.count = bits.length;
  }
  private clearLine(line: THREE.InstancedMesh) {
    line.removeFromParent();
    line.geometry.dispose();
    (line.material as THREE.Material).dispose();
    line.dispose();
  }
  private rest(k: number, { a, b, by }: Bit) {
    const { terrain } = this, wide = LOOK[by][0], dx = b[0] - a[0], dz = b[1] - a[1], d = Math.hypot(dx, dz) || 1, x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, sx = (-dz / d) * 3, sz = (dx / d) * 3;
    ax.set(dx, terrain.heightAt(...b) - terrain.heightAt(...a), dz).multiplyScalar(1.3);
    az.set(2 * sx, terrain.heightAt(x + sx, z + sz) - terrain.heightAt(x - sx, z - sz), 2 * sz).setLength(wide);
    ay.crossVectors(az, ax).normalize();
    m.makeBasis(ax, ay, az).setPosition(x, terrain.heightAt(x, z) + 0.4, z);
    this.line!.setMatrixAt(k, m);
  }

  /** Forget the line, for another fire. */
  clear() {
    if (this.line) this.clearLine(this.line);
    this.line = null;
    this.laid = 0;
  }

  /** Draw everyone as they are at t. `spin` is seconds of watching, for rotors. Fills in `poses`; those who aren't here have none. */
  draw(roster: Roster, t: number, spin: number, poses: Map<Unit, Pose>, place: (u: Unit) => Pose | null) {
    const { kinds, terrain } = this, count = { engine: 0, crew: 0, dozer: 0, helicopter: 0, tanker: 0, rotor: 0, bucket: 0 };
    let shades = 0;
    this.now.value = t;
    this.lay(roster.bits);
    poses.clear();
    const put = (what: keyof typeof kinds) => {
      if (count[what] < kinds[what].instanceMatrix.count) kinds[what].setMatrixAt(count[what]++, m);
    };
    const shadow = (x: number, z: number, long: number, wide: number, yaw: number) => {
      if (shades >= this.shade.instanceMatrix.count) return;
      this.stand(x, z, yaw, 0.25);
      m.multiply(new THREE.Matrix4().makeScale(long, 1, wide));
      this.shade.setMatrixAt(shades++, m);
    };
    for (const u of roster.units) {
      const at = place(u);
      if (!at) continue;
      poses.set(u, at);
      if (flies(u.craft)) {
        const a = u.flight!.at(t + 0.4), b = u.flight!.at(t - 0.4), craft = u.craft as "helicopter" | "tanker";
        // It leans into a turn and tips its nose down to go faster.
        const turn = a && b ? Math.atan2(b.vx * a.vz - b.vz * a.vx, b.vx * a.vx + b.vz * a.vz) / 0.8 : 0, lean = Math.max(-0.7, Math.min(0.7, Math.atan((turn * at.speed) / 9.81)));
        const nose = craft === "helicopter" ? -0.0035 * at.speed : a && b ? Math.atan2(a.vu, Math.max(20, at.speed)) : 0;
        q.setFromEuler(new THREE.Euler(lean, at.yaw, nose, "YZX"));
        m.compose(p.set(at.x, at.y, at.z), q, one);
        put(craft);
        const body = m.clone();
        if (craft === "helicopter") {
          m.multiply(new THREE.Matrix4().makeRotationY(spin * 31)).setPosition(p.set(...ROTOR).applyMatrix4(body));
          put("rotor");
          m.compose(p.set(at.x, at.y + 0.6, at.z), q.setFromEuler(new THREE.Euler(0, at.yaw, -0.006 * at.speed, "YZX")), one);
          put("bucket");
          shadow(at.x, at.z, 15, 6, at.yaw);
        } else shadow(at.x, at.z, 27, 22, at.yaw);
        continue;
      }
      if (u.craft === "crew") {
        for (let k = 0; k < PEOPLE; k++) {
          const s = stands(u, t, 2.6 * k), idle = Math.sin(k * 7.3) * 0.8, yaw = Math.atan2(-s.dz, s.dx) + (s.pace > 0.3 ? 0 : idle);
          const x = s.x - s.dz * 0.5 * Math.sin(k * 3.1), z = s.z + s.dx * 0.5 * Math.sin(k * 3.1), y = terrain.heightAt(x, z);
          m.compose(p.set(x, y + (s.pace > 0.3 ? 0.05 * Math.abs(Math.sin(spin * 5 + k)) : 0), z), q.setFromAxisAngle(up, yaw), one);
          put("crew");
          shadow(x, z, 1.1, 1.1, 0);
        }
        continue;
      }
      this.stand(at.x, at.z, at.yaw, 0);
      put(u.craft);
      shadow(at.x, at.z, u.craft === "engine" ? 10 : 7, u.craft === "engine" ? 4.6 : 5, at.yaw);
    }
    for (const k of Object.keys(kinds) as (keyof typeof kinds)[]) {
      kinds[k].count = count[k];
      kinds[k].instanceMatrix.needsUpdate = true;
    }
    this.shade.count = shades;
    this.shade.instanceMatrix.needsUpdate = true;
    this.fall(roster, t);
  }

  /** Something standing on the slope at x, z. */
  private stand(x: number, z: number, yaw: number, lift: number) {
    const { terrain } = this, dx = Math.cos(yaw), dz = -Math.sin(yaw), h = (a: number, b: number) => terrain.heightAt(x + a, z + b);
    ax.set(5 * dx, h(2.5 * dx, 2.5 * dz) - h(-2.5 * dx, -2.5 * dz), 5 * dz).normalize();
    az.set(-3 * dz, h(-1.5 * dz, 1.5 * dx) - h(1.5 * dz, -1.5 * dx), 3 * dx).normalize();
    ay.crossVectors(az, ax).normalize();
    az.crossVectors(ax, ay);
    m.makeBasis(ax, ay, az).setPosition(x, terrain.heightAt(x, z) + lift, z);
  }

  /** Water and retardant in the air. Worked out from the clock alone, so pausing holds it there. */
  private fall(roster: Roster, t: number) {
    const now = roster.falls.filter((f) => t >= f.t && t < f.end + FALL).slice(0, 3), at = this.falling.geometry.getAttribute("position") as THREE.BufferAttribute, color = this.falling.geometry.getAttribute("color") as THREE.BufferAttribute;
    let n = 0;
    for (const f of now) for (let k = 0; k < DROPS / 3; k++) {
      const r = (s: number) => (Math.abs(Math.sin((k + 1) * s)) * 43758.5) % 1, out = f.t + (f.end - f.t) * r(1.37), s = t - out, share = s / (2.6 + 2 * r(3.1));
      if (s < 0 || share > 1) continue;
      const wide = f.craft === "tanker" ? 13 : 5, along = r(1.37), x = f.a[0] + (f.b[0] - f.a[0]) * along + (r(5.7) - 0.5) * wide * (0.4 + share), z = f.a[1] + (f.b[1] - f.a[1]) * along + (r(7.9) - 0.5) * wide * (0.4 + share), y = this.terrain.heightAt(x, z);
      at.setXYZ(n, x, y + (f.craft === "tanker" ? 60 : 42 - LINE) * (1 - share ** 1.6), z);
      if (f.craft === "tanker") color.setXYZW(n, 0.42, 0.06, 0.03, 0.42 * (1 - share ** 3));
      else color.setXYZW(n, 0.62, 0.7, 0.75, 0.26 * (1 - share ** 3));
      n++;
    }
    this.falling.geometry.setDrawRange(0, n);
    at.needsUpdate = color.needsUpdate = true;
  }

  end() {
    this.clear();
    this.group.removeFromParent();
  }
}
/** What a unit has built by t, m. */
export const builtBy = (u: Unit, t: number) => latest(u.built, t)?.m ?? 0;
