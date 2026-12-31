// Ways not to give the graphics card work that nobody sees.
import * as THREE from "three";
import type { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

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

/** The picture a sun's shadows are drawn into, as three.js would make it (WebGLShadowMap.js), but for the colours: nobody looks at those, only
 * at the distances, so they get one byte a dot and not four. At 4096 dots that's 50 MB less. */
export function shadowPicture(s: THREE.DirectionalLightShadow): THREE.WebGLRenderTarget {
  const { x, y } = s.mapSize, to = new THREE.WebGLRenderTarget(x, y, { format: THREE.RedFormat }), t = (to.depthTexture = new THREE.DepthTexture(x, y, THREE.UnsignedIntType));
  t.compareFunction = THREE.LessEqualCompare;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  return to;
}

/** Nothing to draw yet, but with corners that have a direction, as they will: three.js makes different drawing code for those that don't. */
export function emptyShape(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of ["position", "normal"]) g.setAttribute(name, new THREE.Float32BufferAttribute([], 3));
  return g;
}

/** What a glow draws into, half as big as the screen and smaller. */
export const glows = (b: UnrealBloomPass) => [b.renderTargetBright, ...b.renderTargetsHorizontal, ...b.renderTargetsVertical];
