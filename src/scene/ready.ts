// Get the drawing code of things not yet seen ready ahead of time, so that coming near the first trees doesn't stop the picture.
import * as THREE from "three";

/** Things that are in the scene with nothing of them to draw so far: near trees, house parts and brush before the first is near. */
function waiting(scene: THREE.Scene): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  scene.traverse((o) => {
    const m = o as THREE.InstancedMesh, g = m.geometry as THREE.InstancedBufferGeometry | undefined;
    if (m.isMesh && (m.isInstancedMesh ? m.count : g?.isInstancedBufferGeometry ? g.instanceCount : 1) === 0) out.push(m);
  });
  return out;
}

/** The browser makes the code beside the page. Then one picture with none of each thing in it, which looks the same, does the
 * rest: what each needs for its shadow, and looking up what the code asks for. */
export async function ready(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, sun: THREE.DirectionalLight): Promise<void> {
  await renderer.compileAsync(scene, camera);
  const all = waiting(scene).map((o) => ({ o, visible: o.visible, culled: o.frustumCulled }));
  for (const { o } of all) Object.assign(o, { visible: true, frustumCulled: false });
  sun.shadow.needsUpdate = true;
  renderer.render(scene, camera);
  for (const { o, visible, culled } of all) Object.assign(o, { visible, frustumCulled: culled });
}
