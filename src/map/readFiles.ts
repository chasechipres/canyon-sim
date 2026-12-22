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
  const dem = decodeElevation(bytes("dem.png"), meta.dem.base_m, meta.dem.step_m);
  return { meta, features, grids, elev: toGrid(dem, meta.dem.px, meta.grid.px) };
}

export function readTrees(): Trees {
  const b = readFileSync(new URL("trees.bin", dir));
  return decodeTrees(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
}

/** Resample the elevation image to sim cell centres. */
export function toGrid(dem: Float32Array, px: number, n: number): Float32Array {
  const out = new Float32Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const fx = Math.min(px - 1.001, Math.max(0, ((c + 0.5) / n) * px - 0.5));
      const fy = Math.min(px - 1.001, Math.max(0, ((r + 0.5) / n) * px - 0.5));
      const x = Math.floor(fx), y = Math.floor(fy), tx = fx - x, ty = fy - y;
      const k = y * px + x;
      out[r * n + c] = (dem[k] * (1 - tx) + dem[k + 1] * tx) * (1 - ty) + (dem[k + px] * (1 - tx) + dem[k + px + 1] * tx) * ty;
    }
  }
  return out;
}
