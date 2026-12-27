// Fetches the map in the browser, a tile at a time.
import type { Meta, Roof } from "./decode.ts";
import { PHOTO, counted, mapFetch, photoFile } from "./files.ts";
import type { Ground, LoadJob } from "./load.worker.ts";
import { decodePlants, unzip, type PlantSquare, type TileTrees } from "./tiles.ts";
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
  return joinGrids(meta, window, await Promise.all(squaresIn(meta, window).map((q) => plantSquare(meta, q))));
}
async function plantSquare(meta: Meta, name: string): Promise<PlantSquare> {
  const r = await mapFetch(dataUrl(`plants/${name}.bin`));
  if (!r.ok) throw new Error(`plants/${name}.bin didn't load (${r.status})`);
  return decodePlants(await unzip(await r.arrayBuffer()), meta.elev.base_m, meta.elev.step_m);
}

/** Tiles count from the north-west corner of the mountains around, x eastward and y southward. The map's own files count from its own, and it has
 * none of the two biggest sizes. */
export async function loadTile(meta: Meta, level: number, x: number, y: number): Promise<{ ground: Ground; photo: Blob }> {
  const { whole: [west, south, east, north], far, ground: { root_m } } = meta, side = root_m / 2 ** level;
  const c = x - (west - far.whole[0]) / side, r = y - (far.whole[3] - north) / side, own = level > 1 && c >= 0 && r >= 0 && c * side < east - west && r * side < north - south;
  const name = own ? `${level}-${c}-${r}` : `${level}-${x}-${y}`, from = own ? "" : "far/";
  const [ground, photo] = await Promise.all([
    unpack<Ground>({ what: "ground", url: dataUrl(`${from}ground/${name}.bin`), side }),
    photoFile(dataUrl(`${from}photo/${name}.${PHOTO}`)),
  ]);
  return { ground, photo };
}
/** Trees of one tree square, counting from the north-west. */
export const loadTrees = (meta: Meta, x: number, y: number) => unpack<TileTrees>({ what: "trees", url: dataUrl(`trees/${x}-${y}.bin`), base: meta.elev.base_m });
