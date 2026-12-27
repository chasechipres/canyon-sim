// Ways not to give the graphics card work that nobody sees.
import * as THREE from "three";

/** Send only the first `n` of what each instance has: there's room for the most there can be, and rarely that many. */
export function sendFirst(n: number, ...what: THREE.BufferAttribute[]) {
  for (const a of what) {
    a.clearUpdateRanges();
    a.addUpdateRange(0, n * a.itemSize);
    a.needsUpdate = true;
  }
}

/** Leave something drawn many times over out of shadow pictures whose dots are wider than this, m: it wouldn't show in them. */
export function finerThan(dot: number, mesh: THREE.Mesh) {
  // three.js keeps how many there are in one place or the other.
  const own = mesh as THREE.Mesh & { isInstancedMesh?: boolean; count: number };
  let many = -1;
  const put = (g: THREE.BufferGeometry, n: number) => {
    const of = g as THREE.InstancedBufferGeometry, was = own.isInstancedMesh ? own.count : of.instanceCount;
    if (own.isInstancedMesh) own.count = n;
    else of.instanceCount = n;
    return was;
  };
  mesh.onBeforeShadow = (_r, _o, _c, light, g) => {
    if ((light.userData.dot ?? 0) > dot) many = put(g, 0);
  };
  mesh.onAfterShadow = (_r, _o, _c, _l, g) => {
    if (many >= 0) put(g, many);
    many = -1;
  };
}

/** Nothing to draw yet, but with corners that have a direction, as they will: three.js makes different drawing code for those that don't. */
export function emptyShape(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of ["position", "normal"]) g.setAttribute(name, new THREE.Float32BufferAttribute([], 3));
  return g;
}
