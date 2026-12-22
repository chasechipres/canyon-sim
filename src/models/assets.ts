// Fetches the models made in Blender (models/*.py) and their pictures.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export interface Pictures {
  /** A picture file, as anything the graphics card takes, shrunk to a square this many pixels across if asked. */
  picture: (file: string, across?: number) => Promise<TexImageSource>;
  model: (file: string) => Promise<ArrayBuffer>;
}

const url = (file: string) => new URL(`${import.meta.env.BASE_URL}models/${file}`, location.href).href;
const get = async (file: string) => {
  const r = await fetch(url(file));
  if (!r.ok) throw new Error(`${file} didn't load (${r.status})`);
  return r;
};
export const fromSite: Pictures = {
  picture: async (file, across) => createImageBitmap(await (await get(file)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none", ...(across ? { resizeWidth: across, resizeHeight: across, resizeQuality: "high" as const } : {}) }),
  model: async (file) => (await get(file)).arrayBuffer(),
};

export async function texture(from: Pictures, file: string, across?: number): Promise<THREE.Texture> {
  const t = new THREE.Texture((await from.picture(file, across)) as HTMLImageElement);
  t.flipY = false;
  t.anisotropy = 8;
  t.premultiplyAlpha = false;
  t.needsUpdate = true;
  return t;
}

/** Every mesh in a .glb, by name. */
export async function shapes(from: Pictures, file: string): Promise<Map<string, THREE.BufferGeometry>> {
  const got = await new GLTFLoader().parseAsync(await from.model(file), ""), out = new Map<string, THREE.BufferGeometry>();
  got.scene.traverse((o) => {
    if (o instanceof THREE.Mesh) out.set(o.name, o.geometry as THREE.BufferGeometry);
  });
  return out;
}
