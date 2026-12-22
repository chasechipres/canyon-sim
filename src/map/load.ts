// Fetches the map in the browser, a tile at a time.
import type { Features, Meta, Roof } from "./decode.ts";
import type { Ground, LoadJob } from "./load.worker.ts";
import type { TileTrees } from "./tiles.ts";

const dir = `${import.meta.env.BASE_URL}data/`;
export const dataUrl = (file: string) => new URL(dir + file, location.href).href;

let worker: Worker | null = null, jobs = 0;
const waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
function unpack<T>(job: LoadJob): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL("./load.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number; ok?: never; error?: string }>) => {
      const w = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      if (e.data.error) w?.no(new Error(e.data.error));
      else w?.ok(e.data.ok!);
    };
    worker.onerror = () => waiting.forEach((w) => w.no(new Error("the map loader stopped")));
  }
  const id = ++jobs;
  return new Promise<T>((ok, no) => {
    waiting.set(id, { ok: ok as (v: never) => void, no });
    worker!.postMessage({ ...job, id });
  });
}

async function json<T>(file: string): Promise<T> {
  const r = await fetch(dataUrl(file));
  if (!r.ok) throw new Error(`${file} didn't load (${r.status})`);
  return r.json();
}

async function picture(file: string): Promise<ImageBitmap> {
  const r = await fetch(dataUrl(file));
  if (!r.ok) throw new Error(`${file} didn't load (${r.status})`);
  return createImageBitmap(await r.blob());
}

/** The page and its first tiles: enough to draw the canyon. */
export interface FirstLook {
  meta: Meta;
  features: Features;
}
export async function loadFirst(): Promise<FirstLook> {
  const [meta, features] = await Promise.all([json<Meta>("meta.json"), json<Features>("features.json")]);
  return { meta, features };
}

/** Level 0 is the whole map; x counts from the west and y from the north. */
export async function loadTile(meta: Meta, level: number, x: number, y: number): Promise<{ ground: Ground; photo: ImageBitmap }> {
  const [ground, photo] = await Promise.all([
    unpack<Ground>({ what: "ground", url: dataUrl(`ground/${level}-${x}-${y}.bin`), side: meta.size_m / 2 ** level }),
    picture(`photo/${level}-${x}-${y}.webp`),
  ]);
  return { ground, photo };
}
export const loadRoofs = () => json<Roof[]>("roofs.json");
/** Trees of one square, counting from the south-west. */
export const loadTrees = (meta: Meta, x: number, y: number) => unpack<TileTrees>({ what: "trees", url: dataUrl(`trees/${x}-${y}.bin`), base: meta.elev.tree_base_m });
/** The hills around. Its ground is trimmed by one picture cell on each side; `size` is what's left. */
export async function loadAround(meta: Meta): Promise<{ ground: Ground; photo: ImageBitmap; size: number }> {
  const a = meta.around, size = (a.size_m * (a.px - 3)) / a.px;
  const [ground, photo] = await Promise.all([
    unpack<Ground>({ what: "around", url: dataUrl("around-dem.png"), side: size, base: a.base_m, step: a.step_m }),
    picture("around-photo.webp"),
  ]);
  return { ground, photo, size };
}
