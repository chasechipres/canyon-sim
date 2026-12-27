// Where the map's files come from. Normally each is a file of its own. The small demo (scripts/demo_map.py) carries a part of
// the map in a few dozen files instead of thousands, up to 16 tiles to a pack.
declare const __PACKED__: boolean;
/** True in the small demo only (vite.config.ts). It asks nothing of any other site. */
export const PACKED = typeof __PACKED__ !== "undefined" && __PACKED__;
/** What its photos were saved as. */
export const PHOTO = PACKED ? "webp" : "avif";

/** Which pack a file is in, or null if it's on its own. scripts/demo_map.py has the same rule. */
export function packOf(file: string): string | null {
  const [kind, name] = file.split("/");
  if (!name) return null;
  if (kind === "far") return `far-${name}-${file.split("/")[2][0]}`; // ground and photos are read in different places, and each would fetch it
  const n = name.split(".")[0].split("-").map(Number);
  if (kind === "ground" || kind === "photo") return `${kind}-${n[0]}-${n[1] >> 2}-${n[2] >> 2}`;
  if (kind === "trees" || kind === "squares" || kind === "roofs") return `${kind}-${n[0] >> 1}-${n[1] >> 1}`;
  return kind;
}

/** A pack is JSON: the files in it by name, each in base64. Plain text goes everywhere, and hosts squeeze it on the way. */
export type Pack = Record<string, string>;
/** How many files have come, for telling a slow line from one that hangs, and what to do as each one does. */
export const files = { here: 0, more: () => {} };
/** Count a file once all of it is here. */
export async function counted<T>(file: Promise<T>): Promise<T> {
  const got = await file;
  files.here++;
  files.more();
  return got;
}
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const packs = new Map<string, Promise<Pack>>();
/** Fetch and read a pack once. */
function open(url: string): Promise<Pack> {
  let p = packs.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
      return r.json();
    });
    p.catch(() => packs.delete(url)); // so it can be tried again
    packs.set(url, p);
  }
  return p;
}

/** Fetch one of the map's files, or a Blender model, by its usual address, wherever it's kept. */
export async function mapFetch(url: string): Promise<Response> {
  const [, site, folder, file] = (PACKED && url.match(/^(.*\/)(data|models)\/([^?]+)$/)) || [];
  const name = folder === "data" ? packOf(file) : file?.endsWith(".glb") ? "shapes" : null;
  if (!name) return fetch(url);
  const got = (await open(`${site}${folder}/${name}.json`))[file];
  if (got === undefined) return new Response(null, { status: 404 });
  const body = new Response(fromBase64(got), { headers: { "Content-Type": file.endsWith(".webp") ? "image/webp" : "application/octet-stream" } });
  return file.endsWith(".json") ? new Response(body.body!.pipeThrough(new DecompressionStream("gzip"))) : body;
}

/** A picture's file. */
export async function photoFile(url: string): Promise<Blob> {
  const r = await mapFetch(url);
  if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
  return counted(r.blob());
}
