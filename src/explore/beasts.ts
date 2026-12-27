// Draws the animals: one shape a kind for close by and one for further off, each drawn many times in one go. The graphics card moves the legs,
// necks and heads, so a herd costs the processor nothing but where each one stands. The shapes are models/animals.py's, and each kind is only
// fetched when one is near enough to see.
import * as THREE from "three";
import type { Pictures } from "../scene/models.ts";
import { sendFirst } from "../scene/spare.ts";
import type { Animal, Herd } from "./herd.ts";
import { flies, type Anyone, type Kind } from "./kinds.ts";
import { look, type Look } from "./shapes.ts";
import type { Soarer } from "./soar.ts";

/** How far its neck and its head turn, in radians, to eat. A moose eats from shrubs: it can't reach the ground standing. */
const EAT: Record<Kind, [number, number]> = { deer: [-1.8, 0.35], elk: [-1.58, 0.3], moose: [-0.95, 0.1], coyote: [-1.15, 0.15], fox: [-1.1, 0.15], bear: [-0.85, 0.1], lion: [-0.35, 0.1], crane: [-2.4, 0.5] };
/** How many of each there can be in one picture. */
const MOST: Record<Anyone, number> = { deer: 120, elk: 200, moose: 16, coyote: 16, fox: 8, bear: 6, lion: 6, crane: 16, hawk: 24, golden: 24, bald: 24, vulture: 24, raven: 24 };
/** How many are ever drawn in full. */
const CLOSE = 40;

const POSE = /* glsl */ `
attribute vec4 aRig, aMove; // which leg, and its share of leg, neck and head; stride, effort, eating, looking. A wing is 5 or 6: beat, effort, how far up it's held
attribute float aTone;
uniform vec4 uFront, uBack, uNeck;
uniform vec2 uEat;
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
  vec3 share = aRig.yzw / 255.0;
  if (aRig.x > 4.5) {
    float side = aRig.x < 5.5 ? -1.0 : 1.0, up = aMove.z + aMove.y * (sin(aMove.x) * 0.55 + 0.05), a = -side * (up + smoothstep(0.25, 0.8, share.x) * (up * 0.25 - aMove.y * cos(aMove.x) * 0.42));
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
    bend(p, n, j.xy, share.x * effort * (swing + (back ? -0.12 : 0.1) * lift));
  }
  float looks = aMove.w * 0.5;
  turn(p, n, uNeck.z, share.z * looks);
  turn(p, n, uNeck.x, share.y * looks);
  bend(p, n, uNeck.zw, share.z * (aMove.z * uEat.y + run * effort * 0.15));
  bend(p, n, uNeck.xy, share.y * (aMove.z * uEat.x - run * effort * 0.12));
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
  /** How much light snow on the ground throws back up at them, 0 where there's none. */
  readonly below = { value: 0 };
  private readonly near: number;
  private readonly far: number;
  /** Small devices draw without the film look, which opens up the shade: there the coats are lighter instead. */
  private readonly bright: number;

  /** Have the code for drawing them made before they're seen. */
  warm: () => Promise<void> = async () => {};
  private readonly looks = new Map<Anyone, Look | Promise<void>>();

  constructor(light: boolean, private readonly from: Pictures) {
    this.bright = light ? 1.5 : 1;
    this.near = light ? 30 : 75;
    this.far = light ? 500 : 900;
    // The sun's shadows are only drawn anew when the land changes, so what moves gets a soft dark patch under it.
    this.shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), softShade(0.42), 150);
    this.shade.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shade.frustumCulled = false;
    this.shade.renderOrder = 1;
    this.shade.count = 0;
    this.group.add(this.shade);
  }
  /** Fetch a kind, if it isn't here yet. If it won't come, the next one to be near asks again. */
  async want(kind: Anyone): Promise<void> {
    const have = this.looks.get(kind);
    if (have) return have instanceof Promise ? have : undefined;
    const coming = look(kind, this.from).then(async (l) => {
      const mat = coat(kind, l, this.bright, this.below);
      for (const [name, g] of l.shapes) this.bed(name, g, mat, name === kind ? Math.min(CLOSE, MOST[kind]) : MOST[kind]);
      await this.warm();
      this.looks.set(kind, l);
    });
    this.looks.set(kind, coming);
    coming.catch(() => setTimeout(() => this.looks.delete(kind), 15000));
    return coming;
  }
  private bed(name: string, g: THREE.BufferGeometry, mat: THREE.Material, most: number) {
    const move = new THREE.InstancedBufferAttribute(new Float32Array(4 * most), 4), tone = new THREE.InstancedBufferAttribute(new Float32Array(most), 1);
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
  /** A kind that's here, or null while it's on its way. */
  private ready(kind: Anyone): Look | null {
    const l = this.looks.get(kind);
    if (l && !(l instanceof Promise)) return l;
    if (!l) this.want(kind).catch((e: Error) => console.warn(`no ${kind}: ${e.message}`));
    return null;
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
      const bends = this.ready(kind)?.bends;
      if (!bends) continue;
      for (const a of h.animals) {
        const y = height(a.x, a.z), dx = a.x - eye.x, dy = y + 1 - eye.y, dz = a.z - eye.z, d = Math.hypot(dx, dy, dz);
        if (d > this.far || dx * ahead.x + dy * ahead.y + dz * ahead.z < -4) continue;
        const s = a.size * (a.young ? youngest : 1), effort = h.effort(a);
        // It leans along with the ground, not all the way unless it lies down: its legs make up the rest.
        slope.set(height(a.x - 0.8, a.z) - height(a.x + 0.8, a.z), 1.6 * (2.2 - 1.2 * a.down), height(a.x, a.z - 0.8) - height(a.x, a.z + 0.8)).normalize();
        q.setFromAxisAngle(up, a.yaw).premultiply(tilt.setFromUnitVectors(up, slope));
        // Lying down, its legs are folded away: here they go into the ground.
        m.compose(at.set(a.x, y - (0.03 + a.down * 0.62 * bends.front[1]) * s, a.z), q, size.set(s, s, s));
        const near = d < this.near && put(kind, a, effort);
        if (!near && !put(`${kind}-far`, a, effort)) continue;
        this.drawn[near ? "near" : "far"]++;
        const horn = horns[kind] ?? 0;
        if (a.male && !a.young && horn > 0.05 && d < this.far * 0.5) {
          // Growing ones are small: shrunk toward the head.
          const full = m.clone(), g = horn, [x, top] = [bends.neck[2], bends.neck[3] + 0.12];
          m.multiply(new THREE.Matrix4().makeTranslation(x * (1 - g), top * (1 - g), 0)).scale(size.set(g, g, g));
          if (g > 0.98) m.copy(full);
          put(`${kind}-antlers`, a, effort);
        }
        if (d < 260 && shades < this.shade.instanceMatrix.count) {
          m.compose(at.set(a.x, y + 0.06, a.z), q, size.set(2.3 * s * bends.front[1], 1, 1.1 * s * bends.front[1]));
          this.shade.setMatrixAt(shades++, m);
        }
      }
    }
    for (const b of birds) {
      if (Math.hypot(b.x - eye.x, b.z - eye.z) > 2 * this.far || !this.ready(b.bird.kind)) continue;
      const dx = b.x - eye.x, dy = b.y - eye.y, dz = b.z - eye.z, d = Math.hypot(dx, dy, dz), near = d < 0.6 * this.near, bed = this.beds.get(near ? b.bird.kind : `${b.bird.kind}-far`);
      if (!bed || bed.n >= bed.mesh.instanceMatrix.count || d > 2 * this.far || dx * ahead.x + dy * ahead.y + dz * ahead.z < -4) continue;
      q.setFromAxisAngle(up, b.yaw).multiply(tilt.setFromAxisAngle(slope.set(0, 0, 1), b.climb)).multiply(tilt.setFromAxisAngle(slope.set(1, 0, 0), -b.bank));
      bed.mesh.setMatrixAt(bed.n, m.compose(at.set(b.x, b.y, b.z), q, size.set(1, 1, 1)));
      bed.move.setXYZW(bed.n, b.beat, b.effort, b.held, 0);
      bed.tone.setX(bed.n++, 1);
      this.drawn[near ? "near" : "far"]++;
    }
    this.drawn.triangles = 0;
    for (const { mesh, move, tone, n } of this.beds.values()) {
      mesh.count = n;
      mesh.visible = n > 0;
      if (!n) continue;
      this.drawn.triangles += (n * mesh.geometry.index!.count) / 3;
      sendFirst(n, mesh.instanceMatrix, move, tone);
    }
    this.shade.count = shades;
    this.shade.visible = shades > 0;
    if (shades) sendFirst(shades, this.shade.instanceMatrix);
  }
}

/** Its coat: the colour and the lean of every tuft come from its two pictures. */
function coat(kind: Anyone, { bends: { front, back, neck }, coat: map, facing: normalMap }: Look, bright: number, uBelow: { value: number }): THREE.Material {
  const mat = new THREE.MeshStandardMaterial({ map, normalMap, roughness: 0.92, color: new THREE.Color().setScalar(bright) });
  mat.customProgramCacheKey = () => (flies(kind) ? "bird" : "animal");
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uBelow, uFront: { value: new THREE.Vector4(...front) }, uBack: { value: new THREE.Vector4(...back) }, uNeck: { value: new THREE.Vector4(...neck) }, uEat: { value: new THREE.Vector2(...(EAT[kind as Kind] ?? [0, 0])) } });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${POSE}`)
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = normal, posed = position;\npose(posed, objectNormal);\nvTone = aTone;")
      .replace("#include <begin_vertex>", "vec3 transformed = posed;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uBelow;\nvarying float vTone;")
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= vTone;")
      // The picture holds which way it leans and, in blue, how wet it looks: eyes and noses.
      .replace("#include <normal_fragment_maps>", `vec3 lean = texture2D(normalMap, vNormalMapUv).xyz;
float wet = lean.z;
lean.xy = lean.xy * 2.0 - 1.0;
normal = normalize(tbn * vec3(lean.xy, sqrt(max(0.05, 1.0 - dot(lean.xy, lean.xy)))));
roughnessFactor = mix(roughnessFactor, 0.12, wet);`)
      // Hair hardly shines: with the usual shine a dark coat would look pale.
      .replace("#include <lights_physical_fragment>", "#include <lights_physical_fragment>\nfloat shine = mix(0.3, 1.0, wet);\nmaterial.specularColor *= shine;\nmaterial.specularColorBlended *= shine;\nmaterial.specularF90 *= shine;")
      // A lamp falls square on a flank and only skims the ground it stands on, so all of it would make them glow. LAMP is in air.ts. By eye.
      // Snow throws the moon's and the sky's light back up at them, as it does at its own banks (scene/banks.ts).
      .replace("#include <lights_fragment_begin>", `#define LAMP(facing) (0.75 * pow(facing, 0.8))
#include <lights_fragment_begin>
#if NUM_HEMI_LIGHTS > 0 && NUM_DIR_LIGHTS > 0
irradiance += uBelow * (1.0 - dot(normal, viewMatrix[1].xyz)) * 0.8 * (hemisphereLights[0].skyColor + mix(0.8, 0.3, smoothstep(1.4, 2.4, directionalLights[0].color.g)) * directionalLights[0].color * max(0.0, dot(directionalLights[0].direction, viewMatrix[1].xyz)));
#endif`)
      // Sun shines through a wing, and a body gets some of it back off the ground.
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
reflectedLight.directDiffuse += ${flies(kind) ? "0.32" : "0.12"} * RECIPROCAL_PI * diffuseColor.rgb * directionalLights[0].color * saturate(0.25 - dot(normal, directionalLights[0].direction));
#endif`)
      // Its tips catch the light at the edge of the body.
      .replace("#include <opaque_fragment>", "outgoingLight *= 1.0 + 0.5 * (1.0 - wet) * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);\n#include <opaque_fragment>");
  };
  return mat;
}

/** A dark patch that fades to nothing at its edge. */
export function softShade(dark: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    vertexShader: `varying vec2 vAt; void main() { vAt = position.xz * 2.0; vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\np = instanceMatrix * p;\n#endif\ngl_Position = projectionMatrix * modelViewMatrix * p; }`,
    fragmentShader: `varying vec2 vAt; void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, ${dark.toFixed(2)} * (1.0 - smoothstep(0.3, 1.0, length(vAt)))); }`,
  });
}
