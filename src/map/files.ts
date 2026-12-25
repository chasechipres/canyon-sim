// Where the map's files come from. Normally each is a file of its own. The demo (scripts/demo_map.py) carries the map, or a
// part of it, in a tenth as many files: up to 16 tiles of data to a pack, 16 photos to a sheet.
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
  if (kind === "ground" || kind === "photo") return `${kind}-${n[0]}-${n[1] >> 2}-${n[2] >> 2}`;
  if (kind === "trees") return `trees-${n[0] >> 1}-${n[1] >> 1}`;
  if (kind === "fire") return `fire-${n[0]}-${n[1]}`;
  return kind === "replay" ? kind : null; // squares and roofs are JSON already
}

const loads = new Map<string, Promise<Response>>();
/** Packs kept at hand, about 1 MB each. The browser may still have the others. */
const KEPT = 24;
/** Fetch once, and hand out copies. */
async function once(url: string): Promise<Response> {
  let p = loads.get(url);
  if (p) {
    loads.delete(url); // and back in at the end: the one used longest ago goes first
    loads.set(url, p);
  } else {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
      return r;
    });
    p.catch(() => loads.delete(url)); // so it can be tried again
    loads.set(url, p);
    if (loads.size > KEPT) loads.delete(loads.keys().next().value!);
  }
  return (await p).clone();
}

/** A pack is JSON: the files in it by name, each in base64. Plain text goes everywhere, and hosts squeeze it on the way. */
export type Pack = Record<string, string>;
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Fetch one of the map's files, or a Blender model, by its usual address, wherever it's kept. */
export async function mapFetch(url: string): Promise<Response> {
  const [, site, folder, file] = (PACKED && url.match(/^(.*\/)(data|models)\/([^?]+)$/)) || [];
  const name = folder === "data" ? packOf(file) : file?.endsWith(".glb") ? "shapes" : null;
  if (!name) return fetch(url);
  const got = ((await (await once(`${site}${folder}/${name}.json`)).json()) as Pack)[file];
  if (got === undefined) return new Response(null, { status: 404 });
  return new Response(fromBase64(got));
}

export async function picture(url: string): Promise<ImageBitmap> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
  return createImageBitmap(await r.blob());
}

/** Sheets of photos: kept as they came, and the last few unpacked, since neighbours are usually wanted together. */
const sheets = new Map<string, Promise<ImageBitmap>>();
/** One photo tile out of its sheet. */
export async function photoTile(dir: string, file: string, px: number): Promise<ImageBitmap> {
  if (!PACKED) return picture(dir + file);
  const [, x, y] = file.split("/")[1].split(".")[0].split("-").map(Number), url = `${dir}${packOf(file)}.webp`;
  let s = sheets.get(url);
  sheets.delete(url); // and back in at the end: the one used longest ago goes first
  s ??= once(url).then(async (r) => createImageBitmap(await r.blob()));
  s.catch(() => sheets.delete(url));
  sheets.set(url, s);
  if (sheets.size > 3) sheets.delete(sheets.keys().next().value!);
  return createImageBitmap(await s, (x & 3) * px, (y & 3) * px, px, px);
}
