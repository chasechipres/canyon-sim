// Reads the real map from disk for tests and scripts. Not used by the app.
import { existsSync, readFileSync } from "node:fs";
import type { Features, Grids, Meta, Roof } from "./decode.ts";
import { decodeFire, decodeGround, decodeTrees, unzip, type TileGround, type TileTrees } from "./tiles.ts";
import { joinFeatures, joinGrids, squaresIn, type Slot, type SquareFile, type Window } from "./window.ts";
import { gunzipSync } from "node:zlib";

const dir = new URL("../../public/data/", import.meta.url);
if (!existsSync(new URL("meta.json", dir))) throw new Error("The map isn't here yet. Get it with: npm run map");
const bytes = (f: string) => new Uint8Array(readFileSync(new URL(f, dir)));
const json = <T>(f: string) => JSON.parse(readFileSync(new URL(f, dir), "utf8")) as T;

export interface FileMap {
  meta: Meta;
  window: Window;
  features: Features;
  slots: Slot[];
  grids: Grids;
  /** Elevation at the centre of each sim cell, m. */
  elev: Float32Array;
}

/** The map as a fire sees it, in the window with this south-west corner. The tests and the calibration keep to the one
 * from before the map grew, so their numbers can be compared. */
export function readMap(window: Window = { x: 0, y: 0 }): FileMap {
  const meta = json<Meta>("meta.json"), names = squaresIn(meta, window);
  const fire = names.map((q) => decodeFire(new Uint8Array(gunzipSync(bytes(`fire/${q}.bin`))), meta.elev.base_m, meta.elev.step_m));
  return { meta, window, ...joinFeatures(window, names, names.map(readSquare)), ...joinGrids(meta, window, fire) };
}

export const readSquare = (name: string): SquareFile => json(`squares/${name}.json`);
export const readRoofs = (name: string): Roof[] => json(`roofs/${name}.json`);
/** One ground tile, and one file of trees, for the tests. */
export const readGround = async (level: number, x: number, y: number): Promise<TileGround> => decodeGround(await unzip(bytes(`ground/${level}-${x}-${y}.bin`)));
export const readTrees = async (meta: Meta, x: number, y: number): Promise<TileTrees> => decodeTrees(await unzip(bytes(`trees/${x}-${y}.bin`)), meta.elev.base_m);
