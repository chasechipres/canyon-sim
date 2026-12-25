// The engines, people, bulldozers and aircraft, built here from plain shapes. They face along +x, stand on y = 0 and are in metres.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type V3 = [number, number, number];
function part(g: THREE.BufferGeometry, color: number, at: V3, turn: V3 = [0, 0, 0], size: V3 = [1, 1, 1]): THREE.BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = flat.getAttribute("position").count, colors = new Float32Array(3 * n);
  for (let k = 0; k < n; k++) c.toArray(colors, 3 * k);
  flat.deleteAttribute("uv");
  flat.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return flat.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn)), new THREE.Vector3(...size)));
}
const box = (color: number, at: V3, size: V3, turn?: V3) => part(new THREE.BoxGeometry(...size), color, at, turn);
/** A tube along x. */
const tube = (color: number, at: V3, length: number, front: number, back: number, sides = 12) => part(new THREE.CylinderGeometry(front, back, length, sides), color, at, [0, 0, -Math.PI / 2]);
const wheel = (at: V3, r: number, w: number) => part(new THREE.CylinderGeometry(r, r, w, 12), 0x1c1b1a, at, [Math.PI / 2, 0, 0]);
const ball = (color: number, at: V3, size: V3) => part(new THREE.SphereGeometry(1, 14, 10), color, at, [0, 0, 0], size);
const join = (parts: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
};
const GLASS = 0x1b2830, DARK = 0x2a2725, STEEL = 0x8d9094;

export function engine(): THREE.BufferGeometry {
  const RED = 0xb3271e, WHITE = 0xe9e6df, parts = [
    box(DARK, [0, 0.75, 0], [7.2, 0.3, 1.1]),
    box(RED, [2.35, 1.55, 0], [1.9, 1.45, 2.3]), box(WHITE, [2.2, 2.45, 0], [1.6, 0.4, 2.2]), // cab
    box(GLASS, [3.24, 1.95, 0], [0.12, 0.6, 2.0]), box(GLASS, [2.4, 1.98, 0], [1.1, 0.5, 2.34]),
    box(RED, [3.75, 1.2, 0], [1.0, 0.8, 2.0]), box(STEEL, [4.3, 0.85, 0], [0.18, 0.35, 2.3]), // bonnet and bumper
    box(RED, [-1.25, 1.6, 0], [4.7, 1.5, 2.4]), box(WHITE, [-1.25, 1.35, 0], [4.72, 0.16, 2.44]),
    box(STEEL, [-1.0, 1.75, 1.21], [1.1, 0.8, 0.05]), box(STEEL, [-1.0, 1.75, -1.21], [1.1, 0.8, 0.05]), // pump doors
    box(DARK, [-1.4, 2.4, 0], [4.0, 0.14, 1.8]), box(STEEL, [-1.5, 2.6, 0.7], [4.2, 0.1, 0.3]),
    part(new THREE.CylinderGeometry(0.42, 0.42, 0.9, 12), 0xc9a24a, [-3.0, 2.75, 0], [Math.PI / 2, 0, 0]), // hose reel
    box(0xe04a2a, [2.2, 2.74, 0.45], [0.35, 0.18, 0.7]), box(0x3a66b8, [2.2, 2.74, -0.45], [0.35, 0.18, 0.7]), // lights
  ];
  for (const z of [-1.05, 1.05]) for (const x of [2.9, -1.9]) parts.push(wheel([x, 0.55, z], 0.55, 0.4));
  return join(parts);
}

export function person(): THREE.BufferGeometry {
  return join([
    box(0x4b5338, [0, 0.42, 0.11], [0.17, 0.84, 0.16]), box(0x4b5338, [0, 0.42, -0.11], [0.17, 0.84, 0.16]),
    box(0xd9a520, [0, 1.12, 0], [0.26, 0.62, 0.46]), box(0xd9a520, [0.16, 1.1, 0.3], [0.42, 0.13, 0.13]), box(0xd9a520, [0.16, 1.1, -0.3], [0.42, 0.13, 0.13]),
    box(0x37512f, [-0.23, 1.14, 0], [0.22, 0.5, 0.38]), // pack
    ball(0xb98a68, [0.02, 1.58, 0], [0.12, 0.14, 0.11]), ball(0xd23b26, [0, 1.68, 0], [0.19, 0.12, 0.16]),
    box(0x7d5c38, [0.42, 0.95, 0], [0.05, 1.2, 0.05], [0, 0, -0.5]), box(STEEL, [0.7, 0.42, 0], [0.24, 0.08, 0.3]),
  ]);
}

export function dozer(): THREE.BufferGeometry {
  const YELLOW = 0xd99a1c, parts = [
    box(YELLOW, [0.4, 1.45, 0], [3.0, 1.0, 1.3]), box(DARK, [1.95, 1.4, 0], [0.12, 0.8, 1.1]), box(YELLOW, [-1.35, 1.3, 0], [1.2, 0.9, 1.7]),
    box(GLASS, [-0.95, 2.35, 0], [1.3, 0.85, 1.4]), box(YELLOW, [-0.95, 2.85, 0], [1.6, 0.14, 1.7]),
    box(DARK, [1.1, 2.25, 0.35], [0.14, 0.7, 0.14]),
    box(STEEL, [3.1, 0.75, 0], [0.16, 1.25, 3.7], [0, 0, 0.12]), box(STEEL, [3.02, 0.2, 0], [0.4, 0.14, 3.7]), // blade
    box(YELLOW, [1.9, 0.7, 1.35], [2.3, 0.2, 0.18]), box(YELLOW, [1.9, 0.7, -1.35], [2.3, 0.2, 0.18]),
    box(STEEL, [-2.5, 0.8, 0], [0.7, 0.2, 1.2]),
  ];
  for (const z of [-1.05, 1.05]) {
    parts.push(box(0x232120, [0, 0.55, z], [3.5, 0.75, 0.55]), wheel([1.75, 0.56, z], 0.48, 0.56), wheel([-1.75, 0.56, z], 0.48, 0.56));
  }
  return join(parts);
}

/** Without its rotor and bucket. The rotor's middle is at ROTOR. */
export const ROTOR: V3 = [0.3, 3.75, 0];
export function helicopter(): THREE.BufferGeometry {
  const BODY = 0xe4e0d6, TRIM = 0xc2452a, parts = [
    ball(BODY, [0.6, 1.95, 0], [3.4, 1.25, 1.2]), ball(GLASS, [2.35, 2.05, 0], [1.75, 0.95, 1.08]), box(TRIM, [0.2, 1.6, 0], [4.6, 0.22, 2.38]),
    ball(BODY, [-0.4, 3.0, 0], [1.9, 0.55, 0.65]), box(DARK, [ROTOR[0], 3.5, 0], [0.22, 0.6, 0.22]),
    tube(BODY, [-5.4, 2.4, 0], 6.6, 0.55, 0.2), box(TRIM, [-8.8, 3.2, 0], [1.0, 1.9, 0.14], [0, 0, 0.35]), box(BODY, [-7.4, 2.5, 0], [0.7, 0.1, 2.4]),
    part(new THREE.CylinderGeometry(0.75, 0.75, 0.03, 16), 0x77736d, [-8.7, 3.6, 0.22], [Math.PI / 2, 0, 0]),
  ];
  for (const z of [-1.15, 1.15]) parts.push(box(DARK, [0.4, 0.1, z], [4.4, 0.12, 0.12]), box(DARK, [1.4, 0.55, z * 0.85], [0.1, 0.95, 0.1]), box(DARK, [-0.6, 0.55, z * 0.85], [0.1, 0.95, 0.1]));
  return join(parts);
}
/** Two blades across a circle 14 m wide, around the middle. */
export const rotor = () => join([box(0x34312e, [0, 0, 0], [14, 0.06, 0.4]), box(0x34312e, [0, 0, 0], [0.4, 0.06, 14])]);
/** The bucket on its line, hanging from the middle of the belly. */
export const LINE = 15;
export const bucket = () => join([
  box(0x222222, [0, -LINE / 2, 0], [0.07, LINE, 0.07]),
  part(new THREE.CylinderGeometry(0.95, 0.7, 1.5, 12, 1), 0xe0702a, [0, -LINE - 0.75, 0]),
  part(new THREE.CylinderGeometry(0.85, 0.85, 0.05, 12), 0x2c4a58, [0, -LINE + 0.02, 0]),
]);

/** A mid-sized jet: about 27 m long and wide. */
export function tanker(): THREE.BufferGeometry {
  const WHITE = 0xeae7e0, TRIM = 0xc2452a, parts = [
    tube(WHITE, [0, 3.2, 0], 17, 1.65, 1.65, 16), ball(WHITE, [8.5, 3.2, 0], [3.2, 1.65, 1.65]), tube(WHITE, [-11.2, 3.6, 0], 5.6, 1.62, 0.5, 16),
    box(GLASS, [10.0, 3.95, 0], [0.9, 0.45, 1.7]), box(TRIM, [0, 1.75, 0], [9.5, 0.6, 1.9]), box(TRIM, [0, 3.2, 0], [16.6, 0.3, 3.36]),
    box(TRIM, [-12.4, 6.8, 0], [3.0, 5.4, 0.35], [0, 0, 0.45]), box(WHITE, [-13.4, 9.2, 0], [2.0, 0.22, 8.6]),
  ];
  for (const z of [-1, 1]) {
    parts.push(box(WHITE, [-0.8, 4.6, 7.2 * z], [3.0, 0.32, 13.4], [0, -0.2 * z, 0]), box(TRIM, [-2.1, 4.62, 12.9 * z], [2.2, 0.36, 1.6], [0, -0.2 * z, 0]));
    for (const w of [4.4, 8.2]) parts.push(tube(STEEL, [0.9 - 0.2 * w, 3.7, w * z], 2.9, 0.72, 0.55, 12), tube(DARK, [2.36 - 0.2 * w, 3.7, w * z], 0.06, 0.6, 0.6, 12));
  }
  return join(parts);
}
