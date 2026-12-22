// Reads the real map from disk for tests and scripts. Not used by the app.
import { readFileSync } from "node:fs";
import { decodeElevation, decodeGrids, decodeTrees, type Features, type Grids, type Meta, type Trees } from "./decode.ts";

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
  return { meta, features, grids, elev: decodeElevation(bytes("elev.png"), meta.dem.base_m, meta.dem.step_m) };
}

/** The full elevation, for checking the smaller files against. */
export function readDem(meta: Meta, file = "dem.png"): Float32Array {
  return decodeElevation(bytes(file), meta.dem.base_m, meta.dem.step_m);
}

export function readTrees(): Trees {
  const b = readFileSync(new URL("trees.bin", dir));
  return decodeTrees(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}
