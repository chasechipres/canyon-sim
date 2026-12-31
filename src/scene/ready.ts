// Get drawing code ready ahead of time, so that coming near the first trees, or a change of look, doesn't stop the picture. The browser
// makes it beside the page if it's asked before anything needs it.
import * as THREE from "three";

type Shadowed = THREE.Mesh & { customDepthMaterial?: THREE.Material };
/** three.js forgets code that no material uses, so these stay. */
const kept = new Map<string, THREE.Material>();
/** A stand-in for something with another material: the thing itself isn't touched. A copy, and not made with the thing as its prototype:
 * that would make JavaScript slower at reading the thing itself from then on, for every picture. */
const as = (o: THREE.Mesh, material: THREE.Material): THREE.Mesh => Object.assign(Object.create(Object.getPrototypeOf(o) as object), o, { material, children: [] }) as THREE.Mesh;

/** What shadows of these are drawn with, set the way three.js will set it (WebGLShadowMap.js). */
function shades(of: THREE.Object3D): THREE.Object3D {
  const out: THREE.Mesh[] = [];
  of.traverse((o) => {
    const m = o as Shadowed, mat = m.material as THREE.MeshStandardMaterial;
    if (!m.isMesh || !m.castShadow || Array.isArray(mat)) return;
    const side = mat.side === THREE.FrontSide ? THREE.BackSide : mat.side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide, alphaTest = mat.alphaToCoverage ? 0.5 : mat.alphaTest;
    let own = m.customDepthMaterial as THREE.MeshDepthMaterial | undefined;
    if (own) Object.assign(own, { side, alphaTest, map: mat.map });
    else {
      const key = `${side} ${alphaTest > 0}`;
      own = kept.get(key) as THREE.MeshDepthMaterial | undefined;
      if (!own) kept.set(key, (own = new THREE.MeshDepthMaterial({ side, alphaTest })));
    }
    out.push(as(m, own));
  });
  const root = new THREE.Group();
  root.children = out; // not add(): they belong to the scene
  return root;
}

/** Things that are in the scene with nothing of them to draw so far: near trees, house parts and brush before the first is near. */
function waiting(scene: THREE.Scene): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  scene.traverse((o) => {
    const m = o as THREE.InstancedMesh, g = m.geometry as THREE.InstancedBufferGeometry | undefined;
    if (m.isMesh && (m.isInstancedMesh ? m.count : g?.isInstancedBufferGeometry ? g.instanceCount : 1) === 0) out.push(m);
  });
  return out;
}

/** Like what the film look's steps draw into, because WebGPU makes the code for one kind of picture. */
const blank = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
/** Have the code made for something in the scene, or about to be, and for its shadows. `to` is what the scene is drawn into: null for
 * the screen itself. */
export async function warm(renderer: THREE.WebGLRenderer, o: THREE.Object3D, scene: THREE.Scene, camera: THREE.Camera, to: THREE.WebGLRenderTarget | null): Promise<void> {
  const was = renderer.getRenderTarget(), { fog } = scene, all: Promise<unknown>[] = [];
  renderer.setRenderTarget(to);
  all.push(renderer.compileAsync(o, camera, scene));
  renderer.setRenderTarget(blank);
  scene.fog = null; // three.js draws shadows without
  all.push(renderer.compileAsync(shades(o), camera, scene));
  scene.fog = fog;
  renderer.setRenderTarget(was);
  await Promise.all(all);
  // While the canyon is drawn meanwhile, three.js takes its materials for ready: it looks at the code they're drawn with now.
  const made = (renderer.info?.programs ?? []) as unknown as { isReady(): boolean }[];
  while (!made.every((p) => p.isReady())) await new Promise((ok) => setTimeout(ok, 10));
}
/** The same for materials that fill the whole screen. */
export async function warmQuads(renderer: THREE.WebGLRenderer, materials: THREE.Material[], toScreen: boolean): Promise<void> {
  const root = new THREE.Scene(), was = renderer.getRenderTarget(), shape = new THREE.PlaneGeometry(2, 2).deleteAttribute("normal"); // as three.js fills a screen: it makes other code for shapes that have them
  for (const m of materials) root.add(new THREE.Mesh(shape, m));
  renderer.setRenderTarget(toScreen ? null : blank);
  const made = renderer.compileAsync(root, new THREE.Camera());
  renderer.setRenderTarget(was);
  await made;
}

/** One picture with none of each thing in it, which looks the same: looking up what the code asks for takes a moment too. */
export function firstUse(scene: THREE.Scene, draw: () => void) {
  const all = waiting(scene).map((o) => ({ o, visible: o.visible, culled: o.frustumCulled }));
  for (const { o } of all) Object.assign(o, { visible: true, frustumCulled: false });
  draw();
  for (const { o, visible, culled } of all) Object.assign(o, { visible, frustumCulled: culled });
}
