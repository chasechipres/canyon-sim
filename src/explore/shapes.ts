// The animals' shapes and coats, fetched a kind at a time, when one is close enough to see or someone asks for it. models/animals.py makes one
// side of each; the other is its mirror image.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { texture, type Pictures } from "../scene/models.ts";
import type { Anyone } from "./kinds.ts";

/** Where a kind bends, in its own metres: hip x and y then knee x and y, front and back; the foot of the neck and of the head. */
export interface Bends {
  front: [number, number, number, number];
  back: [number, number, number, number];
  neck: [number, number, number, number];
}
export interface Look {
  shapes: Map<string, THREE.BufferGeometry>;
  bends: Bends;
  /** Its colours, and which way each spot leans, with how wet it looks. */
  coat: THREE.Texture;
  facing: THREE.Texture;
}

/** Both sides from the left one. On the right, a leg or wing has the next number. */
export function mirrored(half: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), at = half.getAttribute("position"), n = half.getAttribute("normal"), uv = half.getAttribute("uv"), rig = half.getAttribute("_rig"), ix = half.index!, c = at.count;
  const p = new Float32Array(6 * c), q = new Int8Array(8 * c), t = new Uint16Array(4 * c), r = new Uint8Array(8 * c), order = new Uint16Array(2 * ix.count);
  for (let i = 0; i < c; i++) for (const s of [0, 1]) {
    const k = i + s * c, z = s ? -1 : 1, leg = rig.getX(i);
    p.set([at.getX(i), at.getY(i), at.getZ(i) * z], 3 * k);
    q.set([n.getX(i) * 127, n.getY(i) * 127, n.getZ(i) * 127 * z].map(Math.round), 4 * k);
    t.set([Math.round(uv.getX(i) * 65535), Math.round(uv.getY(i) * 65535)], 2 * k);
    r.set([leg && leg + s, rig.getY(i), rig.getZ(i), rig.getW(i)], 4 * k);
  }
  for (let k = 0; k < ix.count; k += 3) {
    const [a, b, d] = [ix.getX(k), ix.getX(k + 1), ix.getX(k + 2)];
    order.set([a, b, d], k);
    order.set([a + c, d + c, b + c], ix.count + k);
  }
  g.setAttribute("position", new THREE.BufferAttribute(p, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(q, 4, true));
  g.setAttribute("uv", new THREE.BufferAttribute(t, 2, true));
  g.setAttribute("aRig", new THREE.BufferAttribute(r, 4));
  g.setIndex(new THREE.BufferAttribute(order, 1));
  return g;
}

export async function look(kind: Anyone, from: Pictures): Promise<Look> {
  const [file, coat, facing] = await Promise.all([from.model(`animals/${kind}.glb`), texture(from, `animals/${kind}.webp`), texture(from, `animals/${kind}-facing.webp`)]);
  const got = await new GLTFLoader().parseAsync(file, ""), shapes = new Map<string, THREE.BufferGeometry>();
  let bends: Bends | undefined;
  got.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    shapes.set(o.name, mirrored(o.geometry as THREE.BufferGeometry));
    if ("neck" in o.userData) bends = o.userData as Bends;
  });
  coat.colorSpace = THREE.SRGBColorSpace;
  return { shapes, bends: bends ?? { front: [0, 0, 0, 0], back: [0, 0, 0, 0], neck: [0, 0, 0, 0] }, coat, facing };
}
