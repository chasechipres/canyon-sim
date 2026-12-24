// Where the map's files come from. Normally each is a file of its own. The demo (scripts/demo_map.py) carries a small part
// of the map in a few dozen files instead of thousands: 16 tiles of data to a pack, 16 photos to a sheet.
declare const __DEMO__: boolean;
/** True in the demo build only (vite.config.ts). */
export const DEMO = typeof __DEMO__ !== "undefined" && __DEMO__;

/** Which pack a file is in, or null if it's on its own. scripts/demo_map.py has the same rule. */
export function packOf(file: string): string | null {
  const [kind, name] = file.split("/");
  if (!name) return null;
  const n = name.split(".")[0].split("-").map(Number);
  if (kind === "ground" || kind === "photo") return `${kind}-${n[0]}-${n[1] >> 2}-${n[2] >> 2}`;
  if (kind === "trees") return `trees-${n[0] >> 1}-${n[1] >> 1}`;
  return kind;
}

/** A pack is a list of what's in it, as JSON after its own length, then the files one after another. */
export function unpackList(b: ArrayBuffer): { list: Record<string, [number, number]>; from: number } {
  const long = new DataView(b).getUint32(0, true);
  return { list: JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, long))), from: 4 + long };
}

const packs = new Map<string, Promise<ArrayBuffer>>();
function pack(url: string): Promise<ArrayBuffer> {
  let p = packs.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url.split("/").pop()} didn't load (${r.status})`);
      return r.arrayBuffer();
    });
    p.catch(() => packs.delete(url)); // so it can be tried again
    packs.set(url, p);
  }
  return p;
}

/** Fetch one of the map's files by its usual address, wherever it's kept. */
export async function mapFetch(url: string): Promise<Response> {
  const at = url.lastIndexOf("/data/") + 6, file = url.slice(at), name = DEMO ? packOf(file) : null;
  if (!name) return fetch(url);
  const b = await pack(`${url.slice(0, at)}${name}.bin`), { list, from } = unpackList(b), where = list[file];
  if (!where) return new Response(null, { status: 404 });
  const body = new Response(new Uint8Array(b, from + where[0], where[1])).body!;
  return new Response(file.endsWith(".json") ? body.pipeThrough(new DecompressionStream("gzip")) : body);
}

/** Sheets of photos: kept as they came, and the last few unpacked, since neighbours are usually wanted together. */
const sheets = new Map<string, Promise<ImageBitmap>>();
/** One photo tile out of its sheet. */
export async function photoTile(dir: string, file: string, px: number): Promise<ImageBitmap> {
  const [, x, y] = file.split("/")[1].split(".")[0].split("-").map(Number), url = `${dir}${packOf(file)}.webp`;
  let s = sheets.get(url);
  sheets.delete(url); // and back in at the end: the one used longest ago goes first
  s ??= pack(url).then((b) => createImageBitmap(new Blob([b], { type: "image/webp" })));
  s.catch(() => sheets.delete(url));
  sheets.set(url, s);
  if (sheets.size > 3) sheets.delete(sheets.keys().next().value!);
  return createImageBitmap(await s, (x & 3) * px, (y & 3) * px, px, px);
}
