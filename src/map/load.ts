// Fetches the map in the browser: a small version first, so there's something to look at, then the detail.
import type { Features, Meta, Trees } from "./decode.ts";
import type { Ground, LoadJob } from "./load.worker.ts";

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

export interface FirstLook {
  meta: Meta;
  features: Features;
  ground: Ground;
  photo: ImageBitmap;
}

const near = (meta: Meta, file: string) => unpack<Ground>({ what: "ground", url: dataUrl(file), meta, size: meta.size_m, base: meta.dem.base_m, step: meta.dem.step_m });

/** Enough to draw the canyon: under 1 MB. */
export async function loadFirst(): Promise<FirstLook> {
  const metaReady = json<Meta>("meta.json");
  const [meta, features, photo, ground] = await Promise.all([metaReady, json<Features>("features.json"), picture("photo-small.webp"), metaReady.then((m) => near(m, "dem-small.png"))]);
  return { meta, features, ground, photo };
}

export const loadGround = (meta: Meta) => near(meta, "dem.png");
export const loadPhoto = () => picture("photo.webp");
export const loadTrees = () => unpack<Trees>({ what: "trees", url: dataUrl("trees.bin") });
export async function loadAround(meta: Meta): Promise<{ ground: Ground; photo: ImageBitmap }> {
  const a = meta.around;
  const [ground, photo] = await Promise.all([
    unpack<Ground>({ what: "ground", url: dataUrl("around-dem.png"), meta, size: a.size_m, base: a.base_m, step: a.step_m }),
    picture("around-photo.webp"),
  ]);
  return { ground, photo };
}
