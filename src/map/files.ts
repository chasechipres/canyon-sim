// Where the map's files come from. Normally each is a file of its own. The demo (scripts/demo_map.py) carries the map, or a
// part of it, in a twentieth as many files: packs of up to 16 tiles, ground and photos together, since they're wanted together.
declare const __DEMO__: boolean, __PACKED__: boolean;
/** True in the live site and the demo, which open with a fire of their own (vite.config.ts). */
export const DEMO = typeof __DEMO__ !== "undefined" && __DEMO__;
/** True in the demo only. */
export const PACKED = typeof __PACKED__ !== "undefined" && __PACKED__;
/** What its photos were saved as. */
export const PHOTO = PACKED ? "webp" : "avif";

/** Which pack a file is in, or null if it's on its own. scripts/demo_map.py has the same rule. */
export function packOf(file: string): string | null {
  const [kind, name] = file.split("/");
  if (!name) return null;
  const n = name.split(".")[0].split("-").map(Number);
  if (kind === "ground" || kind === "photo") return `land-${n[0]}-${n[1] >> 2}-${n[2] >> 2}`;
  return kind === "replay" ? kind : `${kind}-${n[0] >> 1}-${n[1] >> 1}`;
}

/** A pack is JSON: the files in it by name, each in base64, photos as data: addresses. Plain text goes everywhere, and hosts
 * squeeze it on the way. */
export type Pack = Record<string, string>;
export const fromBase64 = (s: string) => Uint8Array.from(atob(s.slice(s.indexOf(",") + 1)), (c) => c.charCodeAt(0));

const packs = new Map<string, Promise<Pack>>();
/** Packs kept at hand, up to 3 MB each. The browser may still have the others. */
const KEPT = 12;
async function open(url: string): Promise<Pack> {
  const p = packs.get(url) ?? fetch(url).then((r) => {
    if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
    return r.json() as Promise<Pack>;
  });
  packs.delete(url); // and back in at the end: the one used longest ago goes first
  packs.set(url, p);
  p.catch(() => packs.delete(url)); // so it can be tried again
  if (packs.size > KEPT) packs.delete(packs.keys().next().value!);
  return p;
}

/** Fetch one of the map's files, or a Blender model, by its usual address, wherever it's kept. */
export async function mapFetch(url: string): Promise<Response> {
  const [, site, folder, file] = (PACKED && url.match(/^(.*\/)(data|models)\/([^?]+)$/)) || [];
  const name = folder === "data" ? packOf(file) : file?.endsWith(".glb") ? "shapes" : null;
  if (!name) return fetch(url);
  const got = (await open(`${site}${folder}/${name}.json`))[file];
  if (got === undefined) return new Response(null, { status: 404 });
  const body = new Response(fromBase64(got)).body!;
  return new Response(file.endsWith(".json") ? body.pipeThrough(new DecompressionStream("gzip")) : body);
}

export async function picture(url: string): Promise<ImageBitmap> {
  const r = await mapFetch(url);
  if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
  return createImageBitmap(await r.blob());
}
