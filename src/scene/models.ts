// The detailed trees, brush, house parts and ground made in Blender (models/*.py), and their pictures. About 7 MB, fetched after
// the map is up. Everything here is a guess at what grows and stands on what was measured.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { counted, mapFetch } from "../map/files.ts";
import { Houses, tidy } from "./houses.ts";
import { onCardOnly } from "./picture.ts";
import type { SHAPES } from "./treeModels.ts";
import { Turf } from "./turf.ts";

export type TreeKind = (typeof SHAPES)[number];
const KINDS: TreeKind[] = ["conifer", "oak", "aspen", "maple"];

/** Where the files come from. The tests and scripts read them from disk. */
export interface Pictures {
  /** A picture, shrunk to a square this many pixels across if asked. */
  picture: (file: string, across?: number) => Promise<TexImageSource>;
  model: (file: string) => Promise<ArrayBuffer>;
}

/** Shapes from one model file by name, with the picture of their leaves and the bumps on it. */
export interface Plants {
  shapes: Map<string, THREE.BufferGeometry>;
  leaf: THREE.Texture;
  bumps: THREE.Texture;
}
export interface Models {
  trees: Record<TreeKind, Plants>;
  brush: Plants;
  /** With the code that builds homes from the parts, so the first view needn't wait for it. */
  house: { parts: Map<string, THREE.BufferGeometry>; surface: THREE.DataArrayTexture; Houses: typeof Houses; tidy: typeof tidy };
  /** Eight kinds of ground, 2 m across. */
  ground: THREE.DataArrayTexture;
  /** The code that grows grass between the plants. */
  Turf: typeof Turf;
}

const get = async (file: string) => {
  const r = await mapFetch(new URL(`${import.meta.env.BASE_URL}models/${file}`, location.href).href);
  if (!r.ok) throw new Error(`${file} didn't load (${r.status})`);
  return r;
};
export const fromSite: Pictures = {
  picture: async (file, across) => createImageBitmap(await counted((await get(file)).blob()), { premultiplyAlpha: "none", colorSpaceConversion: "none", ...(across ? { resizeWidth: across, resizeHeight: across, resizeQuality: "high" as const } : {}) }),
  model: async (file) => counted((await get(file)).arrayBuffer()),
};

export async function texture(from: Pictures, file: string, across?: number): Promise<THREE.Texture> {
  const get = () => from.picture(file, across) as Promise<ImageBitmap>, t = new THREE.Texture(await get());
  t.flipY = false;
  t.anisotropy = 8;
  t.premultiplyAlpha = false;
  t.needsUpdate = true;
  onCardOnly(t, get);
  return t;
}

/** Every mesh in a .glb, by name. Blender's own names for extra numbers start with an underscore; the shaders' don't. */
export async function shapesIn(file: ArrayBuffer): Promise<Map<string, THREE.BufferGeometry>> {
  const got = await new GLTFLoader().parseAsync(file, ""), out = new Map<string, THREE.BufferGeometry>();
  got.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    for (const [theirs, ours] of [["_tone", "aTone"], ["_kind", "aKind"]]) if (g.hasAttribute(theirs)) {
      g.setAttribute(ours, g.getAttribute(theirs));
      g.deleteAttribute(theirs);
    }
    out.set(o.name, g);
  });
  return out;
}

async function plants(from: Pictures, name: string, across?: number): Promise<Plants> {
  const [shapes, leaf, bumps] = await Promise.all([from.model(`${name}.glb`).then(shapesIn), texture(from, `${name}.webp`, across), texture(from, `${name}-facing.webp`, across)]);
  return { shapes, leaf, bumps };
}

const SURFACE = 512;
/** Repeating surfaces, one above the other in the file. */
async function surfaces(from: Pictures, file: string, layers: number): Promise<THREE.DataArrayTexture> {
  const img = (await from.picture(file)) as ImageBitmap & { raw?: Uint8Array };
  let px = img.raw;
  if (!px) {
    const c = document.createElement("canvas");
    [c.width, c.height] = [SURFACE, SURFACE * layers];
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    px = new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer);
  }
  const t = new THREE.DataArrayTexture(px as never, SURFACE, SURFACE, layers);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** `small` halves the pictures each way: a quarter of the graphics memory, for phones. */
export async function loadModels(small: boolean, from: Pictures = fromSite): Promise<Models> {
  const across = small ? 1024 : undefined;
  const [parts, surface, ground, brush, ...trees] = await Promise.all([from.model("house.glb").then(shapesIn), surfaces(from, "surfaces.webp", 6), surfaces(from, "ground.webp", 8), plants(from, "brush", across), ...KINDS.map((k) => plants(from, k, across))]);
  return { trees: Object.fromEntries(KINDS.map((k, i) => [k, trees[i]])) as Models["trees"], brush, house: { parts, surface, Houses, tidy }, ground, Turf };
}
