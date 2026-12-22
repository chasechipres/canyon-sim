// Reads the real map from disk for tests and scripts. Not used by the app.
import { readFileSync } from "node:fs";
import { decodeElevation, decodeGrids, type Features, type Grids, type Meta, type Roof } from "./decode.ts";
import { decodeGround, decodeTrees, unzip, type TileGround, type TileTrees } from "./tiles.ts";

const dir = new URL("../../public/data/", import.meta.url);
const bytes = (f: string) => new Uint8Array(readFileSync(new URL(f, dir)));

export interface FileMap {
  meta: Meta;
  features: Features;
  grids: Grids;
  /** Elevation at the centre of each sim cell, m. */
  elev: Float32Array;
}

export function readMap(): FileMap {
  const meta = JSON.parse(readFileSync(new URL("meta.json", dir), "utf8")) as Meta;
  const features = JSON.parse(readFileSync(new URL("features.json", dir), "utf8")) as Features;
  const grids = decodeGrids(bytes("fuel.png"), bytes("veg.png"), bytes("canopy.png"));
  return { meta, features, grids, elev: decodeElevation(bytes("elev.png"), meta.elev.base_m, meta.elev.step_m) };
}

/** One ground tile, and one file of trees, for the tests. */
export const readGround = async (level: number, x: number, y: number): Promise<TileGround> => decodeGround(await unzip(bytes(`ground/${level}-${x}-${y}.bin`)));
export const readTrees = async (meta: Meta, x: number, y: number): Promise<TileTrees> => decodeTrees(await unzip(bytes(`trees/${x}-${y}.bin`)), meta.elev.tree_base_m);
export const readRoofs = (): Roof[] => JSON.parse(new TextDecoder().decode(bytes("roofs.json")));
