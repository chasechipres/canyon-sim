// Turns the prepared files in public/data (see scripts/prep_data.py) into plain arrays. No browser needed, so the
// tests and the test-fire bot read the real map the same way the app does.
import { decode } from "fast-png";

export interface Meta {
  region: string;
  size_m: number;
  extent_utm: [number, number, number, number];
  /** Where weather is asked for, and where the view starts. */
  center: { lat: number; lon: number };
  focus: [number, number];
  grid: { px: number; cell_m: number };
  elev: { base_m: number; step_m: number; min_m: number; max_m: number; tree_base_m: number };
  ground: { levels: number; corners: number };
  photo: { levels: number; px: number; taken: string };
  trees: { count: number; files: number; parts: number };
  roofs: { measured: number; of: number };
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
  /** Lowest ground under it, m above sea level. */
  floor: number;
  /** Its roof's main colour in the photo. */
  rgb: number[];
}

/** A roof the lidar measured: corners in cm from the map's south-west corner, and faces with heights in cm above the
 * building's floor. */
export interface Roof {
  /** Place in features.buildings. */
  b: number;
  xy: number[];
  faces: { c: number[]; h: number[]; rgb: number[] }[];
  /** Mean distance between the faces and the lidar, m. */
  off: number;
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
