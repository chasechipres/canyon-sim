// The radio towers on Lewis Peak: three-legged steel lattices with dishes and rings of antennas. Where they stand, how tall and how wide
// they are is measured, and some dishes are licensed (data/masts.json). The number of legs, the bracing and what the antennas look
// like are by eye. No red lights: none of them passes the 200 ft (61 m) from which the FAA expects them. All of it is one thing to draw.
import * as THREE from "three";
import type { Meta } from "../map/decode.ts";
import { mastsOn, type Mast } from "../map/masts.ts";

/** Light reflected: galvanized steel gone dull, and the plastic over antennas. By eye. */
const STEEL = [0.34, 0.35, 0.36], WHITE = [0.62, 0.62, 0.6];
/** How thick a leg looks at least, as a share of how far off it is: about half a pixel to each side. So a tower stays a thin line on
 * the ridge from the canyon floor, where its real legs would come and go between pixels. Bracing is a little thinner, and fades out from about 400 m to 1 km. By eye. */
const LEG = 0.0004, BRACE = 0.00032;
/** How far legs go into the ground, m: the drawn ground is coarser from far away. */
const DEEP = 4;

const TUBE = new THREE.CylinderGeometry(1, 1, 1, 3, 1, true).toNonIndexed();
const BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
const DISH = new THREE.CylinderGeometry(0.5, 0.36, 0.45, 12).toNonIndexed(); // 0.45 deep for 1 wide: with a shield round it, as most here have
const UP = new THREE.Vector3(0, 1, 0);

/** All the towers' corners. `out` is how far each is from the middle of its tube, and 1 for bracing. */
export function shapes(masts: Mast[], half: number, zero: number) {
  const pos: number[] = [], normal: number[] = [], colour: number[] = [], out: number[] = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3();
  const put = (shape: THREE.BufferGeometry, rgb: number[], round = 0, thin = 0) => {
    const p = shape.getAttribute("position"), n = shape.getAttribute("normal");
    for (let i = 0; i < p.count; i++) {
      pos.push(...v.fromBufferAttribute(p, i).applyMatrix4(m));
      normal.push(...v.fromBufferAttribute(n, i).transformDirection(m));
      out.push(v.x * round, v.y * round, v.z * round, thin);
      colour.push(...rgb);
    }
  };
  const tube = (a: THREE.Vector3, b: THREE.Vector3, r: number, thin = 1) => {
    const way = b.clone().sub(a), long = way.length();
    m.compose(a.clone().add(b).multiplyScalar(0.5), q.setFromUnitVectors(UP, way.divideScalar(long)), new THREE.Vector3(r, long, r));
    put(TUBE, STEEL, r, thin);
  };
  for (const { at, ground, top, whip = 0, foot, head, dishes, frames } of masts) {
    const x = at[0] - half, z = half - at[1], base = ground - zero, tall = top - whip;
    const wide = (h: number) => foot + ((head - foot) * Math.max(0, h)) / tall;
    /** A corner of a triangle at a height, `r` from the middle. */
    const corner = (k: number, h: number, r = wide(h) / Math.sqrt(3)) => new THREE.Vector3(x + r * Math.sin((k * 2 * Math.PI) / 3), base + h, z - r * Math.cos((k * 2 * Math.PI) / 3));
    const leg = 0.045 + 0.0011 * top;
    for (let k = 0; k < 3; k++) tube(corner(k, -DEEP, foot / Math.sqrt(3)), corner(k, tall), leg, 0);
    for (let h = 0; h < tall - 0.5; ) {
      const next = Math.min(tall, h + Math.max(1.3, 0.85 * wide(h)));
      for (let k = 0; k < 3; k++) {
        tube(corner(k, h), corner(k + 1, next), 0.035);
        tube(corner(k + 1, h), corner(k, next), 0.035);
        tube(corner(k, next), corner(k + 1, next), 0.035);
      }
      h = next;
    }
    if (whip) tube(new THREE.Vector3(x, base + tall - 1, z), new THREE.Vector3(x, base + top, z), 0.04);
    for (const [h, reach] of frames) for (let k = 0; k < 3; k++) {
      const [a, b] = [corner(k, h, reach), corner(k + 1, h, reach)];
      for (const up of [-0.6, 0.6]) {
        tube(a.clone().setY(base + h + up), b.clone().setY(base + h + up), 0.05);
        tube(corner(k, h + up), a.clone().setY(base + h + up), 0.05);
      }
      q.setFromAxisAngle(UP, Math.atan2(a.z - b.z, b.x - a.x));
      for (const t of [0.12, 0.5, 0.88]) {
        m.compose(a.clone().lerp(b, t), q, new THREE.Vector3(0.36, 2, 0.2));
        put(BOX, WHITE);
      }
    }
    for (const [h, points, size] of dishes) {
      const turn = (points * Math.PI) / 180, way = new THREE.Vector3(Math.sin(turn), 0, -Math.cos(turn)), off = wide(h) / Math.sqrt(12) + 0.4 * size;
      const middle = new THREE.Vector3(x, base + h, z).addScaledVector(way, off);
      m.compose(middle, q.setFromUnitVectors(UP, way), new THREE.Vector3(size, size, size));
      put(DISH, WHITE);
      tube(new THREE.Vector3(x, base + h, z), middle, 0.06);
    }
  }
  return { pos, normal, colour, out };
}

/** Everything as one mesh, or null where the map has none. `zero` is the height the picture counts from. */
export function towers(meta: Meta, zero: number): THREE.Mesh | null {
  const masts = mastsOn(meta);
  if (!masts.length) return null;
  const { pos, normal, colour, out } = shapes(masts, meta.size_m / 2, zero), geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colour, 3));
  geo.setAttribute("aOut", new THREE.Float32BufferAttribute(out, 4));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  mat.customProgramCacheKey = () => "masts";
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aOut;").replace("#include <begin_vertex>", `#include <begin_vertex>
float thick = length(aOut.xyz);
if (thick > 0.0) {
  float more = distance(cameraPosition, position) * (aOut.w > 0.5 ? ${BRACE} : ${LEG}) / thick;
  transformed += aOut.xyz * (max(1.0, more) * (1.0 - aOut.w * smoothstep(4.0, 10.0, more)) - 1.0);
}`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
