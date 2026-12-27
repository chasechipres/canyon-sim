// The car's shapes and what they're made of. models/car.py makes the left half in small whole numbers; the right one is its mirror image.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/** Steps in a metre, in the file. */
const UNIT = 8192;
/** What it's made of, in the order of models/car.py: its colour (as light, not as a screen shows it), how rough it is, and whether it's bare
 * metal. By eye. */
const MADE: [string, [number, number, number], number, number][] = [
  ["trim", [0.02, 0.02, 0.021], 0.72, 0], ["paint", [0.026, 0.105, 0.075], 0.16, 0], ["roof", [0.62, 0.59, 0.5], 0.2, 0], ["metal", [0.3, 0.31, 0.32], 0.45, 1],
  ["rim", [0.52, 0.52, 0.51], 0.34, 1], ["rubber", [0.024, 0.023, 0.022], 0.9, 0], ["seat", [0.085, 0.06, 0.04], 0.85, 0], ["lamp", [0.8, 0.8, 0.78], 0.2, 0],
  ["tail", [0.3, 0.008, 0.008], 0.15, 0], ["amber", [0.55, 0.16, 0.01], 0.2, 0], ["chrome", [0.75, 0.75, 0.74], 0.14, 1], ["accent", [0.72, 0.13, 0.015], 0.5, 0],
  ["case", [0.045, 0.047, 0.05], 0.55, 0], ["plate", [0.55, 0.55, 0.52], 0.5, 0], ["glass", [0.01, 0.013, 0.014], 0.06, 0],
];
export const LAMP = 7, TAIL = 8, AMBER = 9;

function built(parts: [THREE.BufferGeometry, mirrored: boolean][]): THREE.BufferGeometry {
  const many = parts.map(([g, m]) => g.getAttribute("position").count * (m ? 2 : 1)), n = many.reduce((a, b) => a + b, 0), g = new THREE.BufferGeometry();
  const p = new Float32Array(3 * n), q = new Int8Array(4 * n), c = new Float32Array(3 * n), l = new Uint8Array(4 * n), order: number[] = [];
  let k = 0;
  for (const [part, both] of parts) {
    const at = part.getAttribute("position").clone(), face = part.getAttribute("normal"), look = part.getAttribute("_look"), ix = part.index!;
    for (const z of both ? [1, -1] : [1]) {
      const first = k;
      for (let i = 0; i < at.count; i++, k++) {
        const [, colour, rough, metal] = MADE[look.getX(i)];
        p.set([at.getX(i) / UNIT, at.getY(i) / UNIT, (z * at.getZ(i)) / UNIT], 3 * k);
        q.set([face.getX(i) * 127, face.getY(i) * 127, z * face.getZ(i) * 127].map(Math.round), 4 * k);
        c.set(colour, 3 * k);
        l.set([look.getX(i), look.getY(i), Math.round(255 * rough), 255 * metal], 4 * k);
      }
      for (let i = 0; i < ix.count; i += 3) order.push(first + ix.getX(i), first + ix.getX(i + (z > 0 ? 1 : 2)), first + ix.getX(i + (z > 0 ? 2 : 1)));
    }
  }
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(q, 4, true));
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  g.setAttribute("aLook", new THREE.BufferAttribute(l, 4));
  g.setIndex(order);
  return g;
}

/** The body with what's on and in it, its windows, and a wheel around its own middle, whose side that shows faces away from +z. */
export async function carShapes(file: ArrayBuffer): Promise<{ body: THREE.BufferGeometry; glass: THREE.BufferGeometry; wheel: THREE.BufferGeometry }> {
  const got = await new GLTFLoader().parseAsync(file, ""), of = (name: string) => {
    const o = got.scene.getObjectByName(name) as THREE.Mesh | undefined;
    if (!o) throw new Error(`${name} isn't in the model file`);
    return o.geometry as THREE.BufferGeometry;
  };
  return { body: built([[of("car"), true], [of("odd"), false]]), glass: built([[of("glass"), true]]), wheel: built([[of("wheel"), false]]) };
}
