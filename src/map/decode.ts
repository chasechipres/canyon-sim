// Turns the prepared files in public/data (see scripts/prep_data.py) into plain arrays. No browser needed, so the
// tests and the test-fire bot read the real map the same way the app does.
import { decode } from "fast-png";

export interface Meta {
  region: string;
  size_m: number;
  extent_utm: [number, number, number, number];
  center: { lat: number; lon: number };
  grid: { px: number; cell_m: number };
  dem: { px: number; base_m: number; step_m: number; min_m: number; max_m: number };
  photo: { px: number };
  trees: { count: number };
  around: { size_m: number; px: number; base_m: number; step_m: number };
  sources: Record<string, { name: string; fetched: string }>;
}

export interface Building {
  id: number;
  kind: string;
  /** Footprint in local metres: x east, y north, from the south-west corner. */
  ring: [number, number][];
  area: number;
  height: number;
  /** Roof edge and top above ground, m, where the lidar measured them. */
  eave?: number;
  ridge?: number;
}

export interface Road {
  id: number;
  kind: string;
  name: string;
  width: number;
  line: [number, number][];
}

export interface Features {
  buildings: Building[];
  roads: Road[];
  streams: { id: number; kind: string; name: string; line: [number, number][] }[];
}

/** What the simulation needs, one value per 10 m cell. Row 0 is the north edge. */
export interface Grids {
  fuel: Uint8Array;
  /** Cover by plants taller than 2 m, %. */
  tallCover: Uint8Array;
  /** Height of those plants, m. */
  tallHeight: Float32Array;
  /** Canopy base height, m, and canopy bulk density, kg/m^3 (LANDFIRE). */
  canopyBase: Float32Array;
  canopyDensity: Float32Array;
}

export interface Trees {
  count: number;
  /** Local metres. */
  x: Float32Array;
  y: Float32Array;
  height: Float32Array;
  radius: Float32Array;
  /** 0 broadleaf, 1 conifer. */
  kind: Uint8Array;
}

export function decodeElevation(png: Uint8Array, base: number, step: number): Float32Array {
  const img = decode(png);
  const out = new Float32Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) out[i] = base + img.data[i * img.channels] * step;
  return out;
}

export function decodeGrids(fuelPng: Uint8Array, vegPng: Uint8Array, canopyPng: Uint8Array): Grids {
  const f = decode(fuelPng), v = decode(vegPng), c = decode(canopyPng);
  const N = f.width * f.height;
  if (v.width * v.height !== N || c.width * c.height !== N) throw new Error("map layers have different sizes");
  const g: Grids = {
    fuel: new Uint8Array(N), tallCover: new Uint8Array(N), tallHeight: new Float32Array(N),
    canopyBase: new Float32Array(N), canopyDensity: new Float32Array(N),
  };
  for (let i = 0; i < N; i++) {
    g.fuel[i] = f.data[i * f.channels];
    g.tallCover[i] = v.data[i * v.channels];
    g.tallHeight[i] = v.data[i * v.channels + 1] / 10;
    g.canopyBase[i] = c.data[i * c.channels] / 10;
    g.canopyDensity[i] = c.data[i * c.channels + 1] / 100;
  }
  return g;
}

export function decodeTrees(b: ArrayBuffer): Trees {
  const n = new DataView(b).getUint32(0, true);
  if (b.byteLength !== 4 + 7 * n) throw new Error("trees.bin is cut short");
  const at = (skip: number) => new Uint8Array(b, 4 + skip * n, n);
  const u16 = (skip: number) => Float32Array.from(new Uint16Array(b, 4 + skip * n, n), (v) => v / 10);
  return {
    count: n, x: u16(0), y: u16(2),
    height: Float32Array.from(at(4), (v) => v * 0.15),
    radius: Float32Array.from(at(5), (v) => v * 0.05),
    kind: at(6),
  };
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
