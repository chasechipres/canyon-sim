// Fetches the map in the browser, a tile at a time.
import type { Meta, Roof } from "./decode.ts";
import { PHOTO, counted, mapFetch, photoFile } from "./files.ts";
import type { Ground, LoadJob } from "./load.worker.ts";
import { decodeFire, unzip, type FireSquare, type TileTrees } from "./tiles.ts";
import { joinGrids, squaresIn, type SquareFile, type Window } from "./window.ts";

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
  return counted(new Promise<T>((ok, no) => {
    waiting.set(id, { ok: ok as (v: never) => void, no });
    worker!.postMessage({ ...job, id });
  }));
}

async function json<T>(file: string): Promise<T> {
  const r = await mapFetch(dataUrl(file));
  if (!r.ok) throw new Error(`${file} didn't load (${r.status})`);
  return counted(r.json() as Promise<T>);
}

/** Squares already fetched: the homes, the car and the animals share them. */
const squares = new Map<string, Promise<SquareFile>>();
export function loadSquare(name: string): Promise<SquareFile> {
  let q = squares.get(name);
  if (!q) {
    q = json<SquareFile>(`squares/${name}.json`);
    q.catch(() => squares.delete(name));
    squares.set(name, q);
  }
  return q;
}

export const loadRoofs = (name: string) => json<Roof[]>(`roofs/${name}.json`);

/** Enough to draw the canyon. */
export interface FirstLook {
  meta: Meta;
}
export const loadFirst = async (): Promise<FirstLook> => ({ meta: await json<Meta>("meta.json") });
/** What grows on a part of the map, and its heights: for putting animals where they'd stand. */
export async function loadGrids(meta: Meta, window: Window) {
  return joinGrids(meta, window, await Promise.all(squaresIn(meta, window).map((q) => fireSquare(meta, q))));
}
async function fireSquare(meta: Meta, name: string): Promise<FireSquare> {
  const r = await mapFetch(dataUrl(`fire/${name}.bin`));
  if (!r.ok) throw new Error(`fire/${name}.bin didn't load (${r.status})`);
  return decodeFire(await unzip(await r.arrayBuffer()), meta.elev.base_m, meta.elev.step_m);
}

/** Tiles count from the map's north-west corner, x eastward and y southward. */
export async function loadTile(meta: Meta, level: number, x: number, y: number): Promise<{ ground: Ground; photo: Blob }> {
  const [ground, photo] = await Promise.all([
    unpack<Ground>({ what: "ground", url: dataUrl(`ground/${level}-${x}-${y}.bin`), side: meta.ground.root_m / 2 ** level }),
    photoFile(dataUrl(`photo/${level}-${x}-${y}.${PHOTO}`)),
  ]);
  return { ground, photo };
}
/** Trees of one tree square, counting from the north-west. */
export const loadTrees = (meta: Meta, x: number, y: number) => unpack<TileTrees>({ what: "trees", url: dataUrl(`trees/${x}-${y}.bin`), base: meta.elev.base_m });
/** The hills around. Its ground is trimmed by one picture cell on each side; `size` is what's left. */
export async function loadAround(meta: Meta): Promise<{ ground: Ground; photo: Blob; size: number }> {
  const a = meta.around, size = (a.size_m * (a.px - 3)) / a.px;
  const [ground, photo] = await Promise.all([
    unpack<Ground>({ what: "around", url: dataUrl("around-dem.png"), side: size, base: a.base_m, step: a.step_m }),
    photoFile(dataUrl(`around-photo.${PHOTO}`)),
  ]);
  return { ground, photo, size };
}
