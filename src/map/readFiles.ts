// Reads the real map from disk for tests and scripts. Not used by the app.
import { existsSync, readFileSync } from "node:fs";
import type { Grids, Meta, Roof } from "./decode.ts";
import { decodePlants, decodeGround, decodeTrees, unzip, type TileGround, type TileTrees } from "./tiles.ts";
import { joinGrids, squaresIn, type SquareFile, type Window } from "./window.ts";
import { gunzipSync } from "node:zlib";

const dir = new URL("../../public/data/", import.meta.url);
if (!existsSync(new URL("meta.json", dir))) throw new Error("The map isn't here yet. Get it with: npm run map");
const bytes = (f: string) => new Uint8Array(readFileSync(new URL(f, dir)));
const json = <T>(f: string) => JSON.parse(readFileSync(new URL(f, dir), "utf8")) as T;

export interface FileMap {
  meta: Meta;
  window: Window;
  grids: Grids;
  /** Elevation at the centre of each cell, m. */
  elev: Float32Array;
}

/** What grows on a part of the map, with this south-west corner, or on all of it. */
export function readMap(window?: Window): FileMap {
  const meta = json<Meta>("meta.json");
  window ??= { x: meta.whole[0], y: meta.whole[1], wide: meta.whole[2] - meta.whole[0], tall: meta.whole[3] - meta.whole[1] };
  const names = squaresIn(meta, window);
  const squares = names.map((q) => decodePlants(new Uint8Array(gunzipSync(bytes(`plants/${q}.bin`))), meta.elev.base_m, meta.elev.step_m));
  return { meta, window, ...joinGrids(meta, window, squares) };
}

export const readSquare = (name: string): SquareFile => json(`squares/${name}.json`);
export const readRoofs = (name: string): Roof[] => json(`roofs/${name}.json`);
/** One ground tile, and one file of trees, for the tests. */
/** `from` is "far/" for the mountains around. */
export const readGround = async (level: number, x: number, y: number, from = ""): Promise<TileGround> => decodeGround(await unzip(bytes(`${from}ground/${level}-${x}-${y}.bin`)));
export const readTrees = async (meta: Meta, x: number, y: number): Promise<TileTrees> => decodeTrees(await unzip(bytes(`trees/${x}-${y}.bin`)), meta.elev.base_m);
export const readMeta = () => json<Meta>("meta.json");
