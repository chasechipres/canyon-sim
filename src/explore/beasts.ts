// Draws the animals: one shape a kind for close by and one for further off, each drawn many times in one go. The graphics card moves the legs,
// necks and heads, so a herd costs the processor nothing but where each one stands. The shapes are models/animals.py's.
import * as THREE from "three";
import { NOISE_GLSL } from "../scene/fireGlsl.ts";
import { shapesIn, type Pictures } from "../scene/models.ts";
import type { Animal, Herd } from "./herd.ts";
import { FLYERS, type Flyer, type Kind } from "./kinds.ts";
import type { Soarer } from "./soar.ts";

type Four = [number, number, number, number];
/** Where each kind bends, in the shape's own metres (models/animals.py prints them): hip x and y then knee x and y, front and back; the
 * foot of the neck and of the head; and how far both turn, in radians, to eat. A moose eats from shrubs: it can't reach the ground standing. */
const JOINTS: Record<Kind, { front: Four; back: Four; neck: Four; eat: [number, number] }> = {
  deer: { front: [0.33, 0.8, 0.342, 0.42], back: [-0.38, 0.82, -0.5, 0.44], neck: [0.26, 0.84, 0.67, 1.27], eat: [-1.8, 0.35] },
  elk: { front: [0.46, 1.08, 0.482, 0.56], back: [-0.54, 1.12, -0.708, 0.6], neck: [0.36, 1.14, 1.0, 1.73], eat: [-1.58, 0.3] },
  moose: { front: [0.45, 1.42, 0.477, 0.76], back: [-0.62, 1.38, -0.818, 0.77], neck: [0.44, 1.49, 1.15, 1.73], eat: [-0.95, 0.1] },
  coyote: { front: [0.21, 0.455, 0.205, 0.253], back: [-0.24, 0.465, -0.325, 0.219], neck: [0.2, 0.495, 0.44, 0.645], eat: [-1.15, 0.15] },
  fox: { front: [0.168, 0.328, 0.164, 0.176], back: [-0.192, 0.336, -0.26, 0.152], neck: [0.16, 0.36, 0.352, 0.48], eat: [-1.1, 0.15] },
  bear: { front: [0.36, 0.6, 0.365, 0.27], back: [-0.44, 0.58, -0.47, 0.26], neck: [0.34, 0.66, 0.69, 0.725], eat: [-0.85, 0.1] },
  lion: { front: [0.3, 0.55, 0.29, 0.27], back: [-0.4, 0.55, -0.51, 0.205], neck: [0.3, 0.585, 0.59, 0.685], eat: [-0.35, 0.1] },
  crane: { front: [0, 0.66, 0, 0.36], back: [-0.05, 0.66, -0.055, 0.36], neck: [0.14, 0.77, 0.24, 1.15], eat: [-2.4, 0.5] },
};
const MOST: Record<Kind, number> = { deer: 120, elk: 200, moose: 16, coyote: 16, fox: 8, bear: 6, lion: 6, crane: 16 };
/** What's in each file. The three big ones come first, the rest a moment later. */
const BIG = ["deer", "elk", "moose"] as const, SMALL = ["coyote", "fox", "bear", "lion", "crane"] as const;

const POSE = /* glsl */ `
attribute vec4 aRig, aMove; // which leg, and its share of leg, neck and head; stride, effort, eating, looking. A wing is 5 or 6: beat, effort, how far up it's held
attribute float aTone;
uniform vec4 uFront, uBack, uNeck;
uniform vec2 uEat;
varying vec3 vOwn;
varying float vTone;
void bend(inout vec3 p, inout vec3 n, vec2 at, float a) {
  float c = cos(a), s = sin(a);
  p.xy = at + mat2(c, s, -s, c) * (p.xy - at);
  n.xy = mat2(c, s, -s, c) * n.xy;
}
void turn(inout vec3 p, inout vec3 n, float at, float a) {
  float c = cos(a), s = sin(a);
  p.xz = vec2(at, 0.0) + mat2(c, -s, s, c) * (p.xz - vec2(at, 0.0));
  n.xz = mat2(c, -s, s, c) * n.xz;
}
void pose(inout vec3 p, inout vec3 n) {
  if (aRig.x > 4.5) {
    float side = aRig.x < 5.5 ? -1.0 : 1.0, up = aMove.z + aMove.y * (sin(aMove.x) * 0.55 + 0.05), a = -side * (up + aRig.y * (up * 0.35 - aMove.y * cos(aMove.x) * 0.3));
    float c = cos(a), s = sin(a);
    p.yz = mat2(c, s, -s, c) * p.yz;
    n.yz = mat2(c, s, -s, c) * n.yz;
    return;
  }
  float run = clamp(aMove.y - 1.0, 0.0, 1.0), effort = min(aMove.y, 1.0);
  if (aRig.x > 0.5) {
    bool back = aRig.x > 2.5, right = mod(aRig.x, 2.0) < 0.5;
    vec4 j = back ? uBack : uFront;
    // A walk is four beats. A trot moves the legs in crossed pairs.
    float beat = back ? (right ? 0.5 : 0.0) : (right ? mix(0.75, 1.0, run) : mix(0.25, 0.5, run)), at = aMove.x + 6.2832 * beat;
    float swing = sin(at) * mix(0.30, 0.52, run), lift = max(0.0, cos(at));
    bend(p, n, j.zw, smoothstep(j.w + 0.05, j.w - 0.07, position.y) * lift * effort * mix(0.75, 1.35, run) * (back ? 0.75 : -1.0));
    bend(p, n, j.xy, aRig.y * effort * (swing + (back ? -0.12 : 0.1) * lift));
  }
  float looks = aMove.w * 0.5;
  turn(p, n, uNeck.z, aRig.w * looks);
  turn(p, n, uNeck.x, aRig.z * looks);
  bend(p, n, uNeck.zw, aRig.w * (aMove.z * uEat.y + run * effort * 0.15));
  bend(p, n, uNeck.xy, aRig.z * (aMove.z * uEat.x - run * effort * 0.12));
  p.y += abs(sin(aMove.x)) * effort * mix(0.012, 0.07, run) * uFront.y;
}`;

interface Bed {
  mesh: THREE.InstancedMesh;
  move: THREE.InstancedBufferAttribute;
  tone: THREE.InstancedBufferAttribute;
  n: number;
}

const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), at = new THREE.Vector3(), size = new THREE.Vector3(), m = new THREE.Matrix4(), tilt = new THREE.Quaternion(), slope = new THREE.Vector3();

export class Beasts {
  readonly group = new THREE.Group();
  /** For scripts: animals and triangles drawn. */
  readonly drawn = { near: 0, far: 0, triangles: 0 };
  private readonly beds = new Map<string, Bed>();
  private readonly shade: THREE.InstancedMesh;
  private readonly near: number;
  private readonly far: number;

  static async load(light: boolean, from: Pictures): Promise<Beasts> {
    return new Beasts(await shapesIn(await from.model("animals.glb")), light);
  }
  /** The smaller animals and the birds. */
  async more(from: Pictures): Promise<void> {
    const shapes = await shapesIn(await from.model("wildlife.glb"));
    this.add(shapes, SMALL.map((kind) => [kind, [[kind, 12], [`${kind}-far`, MOST[kind]]]]));
    this.add(shapes, FLYERS.map((kind) => [kind, [[kind, 24]]]));
  }
  private constructor(shapes: Map<string, THREE.BufferGeometry>, light: boolean) {
    this.near = light ? 30 : 75;
    this.far = light ? 500 : 900;
    this.add(shapes, BIG.map((kind) => [kind, [[kind, 40], [`${kind}-far`, MOST[kind]], [`${kind}-antlers`, 30]]]));
    // The sun's shadows are only drawn anew when the land changes, so what moves gets a soft dark patch under it.
    this.shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), softShade(0.42), 150);
    this.shade.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shade.frustumCulled = false;
    this.shade.renderOrder = 1;
    this.shade.count = 0;
    this.group.add(this.shade);
  }
  private add(shapes: Map<string, THREE.BufferGeometry>, kinds: [Kind | Flyer, [string, number][]][]) {
    for (const [kind, beds] of kinds) {
      const mat = this.coat(kind);
      for (const [name, most] of beds) {
        const shape = shapes.get(name);
        if (!shape) throw new Error(`${name} isn't in the model file`);
        const g = shape.clone(), move = new THREE.InstancedBufferAttribute(new Float32Array(4 * most), 4), tone = new THREE.InstancedBufferAttribute(new Float32Array(most), 1);
        g.setAttribute("aRig", g.getAttribute("_rig"));
        g.deleteAttribute("_rig");
        move.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute("aMove", move);
        g.setAttribute("aTone", tone);
        const mesh = new THREE.InstancedMesh(g, mat, most);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.receiveShadow = true;
        mesh.count = 0;
        this.beds.set(name, { mesh, move, tone, n: 0 });
        this.group.add(mesh);
      }
    }
  }

  private coat(kind: Kind | Flyer): THREE.Material {
    const { front, back, neck, eat } = JOINTS[kind as Kind] ?? JOINTS.crane, mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
    mat.customProgramCacheKey = () => "animal";
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uFront: { value: new THREE.Vector4(...front) }, uBack: { value: new THREE.Vector4(...back) }, uNeck: { value: new THREE.Vector4(...neck) }, uEat: { value: new THREE.Vector2(...eat) } });
      s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${POSE}`)
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = normal, posed = position;\npose(posed, objectNormal);\nvOwn = position;\nvTone = aTone;")
        .replace("#include <begin_vertex>", "vec3 transformed = posed;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vOwn;\nvarying float vTone;\n${NOISE_GLSL}`)
        // Hair hardly shines: with the usual shine a dark coat would look pale.
        .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nmaterial.specularColor *= 0.3;\nmaterial.specularColorBlended *= 0.3;\nmaterial.specularF90 *= 0.3;")
        // Hair: short strokes that run back along the body.
        .replace("#include <color_fragment>", `#include <color_fragment>
float hair = noise(vec2(vOwn.x * 26.0 + vOwn.y * 9.0, vOwn.y * 130.0 + vOwn.z * 90.0)), close = 1.0 - smoothstep(8.0, 45.0, length(vViewPosition));
diffuseColor.rgb *= vTone * (1.0 + close * 0.55 * (hair - 0.5)) * (0.9 + 0.2 * noise(vOwn.xy * 6.0 + vOwn.z * 5.0 + vTone * 40.0));`);
    };
    return mat;
  }

  /** Draw every herd as it stands now. `horns` says how big antlers are for each kind, 0 to 1. */
  draw(herds: Iterable<Herd>, birds: Iterable<Soarer>, camera: THREE.Camera, height: (x: number, z: number) => number, horns: Partial<Record<Kind, number>>, youngest: number) {
    const eye = camera.position, ahead = camera.getWorldDirection(new THREE.Vector3());
    for (const b of this.beds.values()) b.n = 0;
    this.drawn.near = this.drawn.far = 0;
    let shades = 0;
    const put = (name: string, a: Animal, effort: number): boolean => {
      const b = this.beds.get(name);
      if (!b || b.n >= b.mesh.instanceMatrix.count) return false;
      b.mesh.setMatrixAt(b.n, m);
      b.move.setXYZW(b.n, a.stride, effort, a.graze, a.look);
      b.tone.setX(b.n++, a.tone);
      return true;
    };
    for (const h of herds) {
      const { kind } = h.group;
      if (Math.hypot(h.home[0] - eye.x, h.home[1] - eye.z) > this.far + 150) continue;
      for (const a of h.animals) {
        const y = height(a.x, a.z), dx = a.x - eye.x, dy = y + 1 - eye.y, dz = a.z - eye.z, d = Math.hypot(dx, dy, dz);
        if (d > this.far || dx * ahead.x + dy * ahead.y + dz * ahead.z < -4) continue;
        const s = a.size * (a.young ? youngest : 1), effort = h.effort(a);
        // It leans along with the ground, not all the way unless it lies down: its legs make up the rest.
        slope.set(height(a.x - 0.8, a.z) - height(a.x + 0.8, a.z), 1.6 * (2.2 - 1.2 * a.down), height(a.x, a.z - 0.8) - height(a.x, a.z + 0.8)).normalize();
        q.setFromAxisAngle(up, a.yaw).premultiply(tilt.setFromUnitVectors(up, slope));
        // Lying down, its legs are folded away: here they go into the ground.
        m.compose(at.set(a.x, y - (0.03 + a.down * 0.62 * JOINTS[kind].front[1]) * s, a.z), q, size.set(s, s, s));
        const near = d < this.near && put(kind, a, effort);
        if (!near && !put(`${kind}-far`, a, effort)) continue;
        this.drawn[near ? "near" : "far"]++;
        const horn = horns[kind] ?? 0;
        if (a.male && !a.young && horn > 0.05 && d < this.far * 0.5) {
          // Growing ones are small: shrunk toward the head.
          const full = m.clone(), g = horn, [x, top] = [JOINTS[kind].neck[2], JOINTS[kind].neck[3] + 0.12];
          m.multiply(new THREE.Matrix4().makeTranslation(x * (1 - g), top * (1 - g), 0)).scale(size.set(g, g, g));
          if (g > 0.98) m.copy(full);
          put(`${kind}-antlers`, a, effort);
        }
        if (d < 260 && shades < this.shade.instanceMatrix.count) {
          m.compose(at.set(a.x, y + 0.06, a.z), q, size.set(2.3 * s * JOINTS[kind].front[1], 1, 1.1 * s * JOINTS[kind].front[1]));
          this.shade.setMatrixAt(shades++, m);
        }
      }
    }
    for (const b of birds) {
      const bed = this.beds.get(b.bird.kind), dx = b.x - eye.x, dy = b.y - eye.y, dz = b.z - eye.z;
      if (!bed || bed.n >= bed.mesh.instanceMatrix.count || Math.hypot(dx, dy, dz) > 2 * this.far || dx * ahead.x + dy * ahead.y + dz * ahead.z < -4) continue;
      q.setFromAxisAngle(up, b.yaw).multiply(tilt.setFromAxisAngle(slope.set(0, 0, 1), b.climb)).multiply(tilt.setFromAxisAngle(slope.set(1, 0, 0), -b.bank));
      bed.mesh.setMatrixAt(bed.n, m.compose(at.set(b.x, b.y, b.z), q, size.set(1, 1, 1)));
      bed.move.setXYZW(bed.n, b.beat, b.effort, b.held, 0);
      bed.tone.setX(bed.n++, 1);
      this.drawn.far++;
    }
    this.drawn.triangles = 0;
    for (const { mesh, move, tone, n } of this.beds.values()) {
      mesh.count = n;
      mesh.visible = n > 0;
      if (!n) continue;
      this.drawn.triangles += (n * mesh.geometry.index!.count) / 3;
      mesh.instanceMatrix.needsUpdate = move.needsUpdate = tone.needsUpdate = true;
    }
    this.shade.count = shades;
    this.shade.visible = shades > 0;
    this.shade.instanceMatrix.needsUpdate = true;
  }
}

/** A dark patch that fades to nothing at its edge, as firefighters have (crews/stage.ts). */
export function softShade(dark: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    vertexShader: `varying vec2 vAt; void main() { vAt = position.xz * 2.0; vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\np = instanceMatrix * p;\n#endif\ngl_Position = projectionMatrix * modelViewMatrix * p; }`,
    fragmentShader: `varying vec2 vAt; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, ${dark.toFixed(2)} * (1.0 - smoothstep(0.3, 1.0, length(vAt)))); }`,
  });
}
