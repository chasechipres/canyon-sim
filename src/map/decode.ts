// Turns the prepared files in public/data (see scripts/prep_data.py) into plain arrays. No browser needed, so the
// tests and the test-fire bot read the real map the same way the app does. tiles.ts unpacks the ones that aren't pictures.
import { decode } from "fast-png";

export interface Meta {
  region: string;
  /** The region's corner, UTM m: where the map's metres count from. */
  corner_utm?: [number, number];
  /** Side of the window a fire runs in, m. */
  size_m: number;
  /** The whole map's west, south, east and north edge, in metres from the region's corner. */
  whole: [number, number, number, number];
  /** Side of the squares it's made of. */
  square_m: number;
  /** Middle of the window the app opens with, and where the view starts. */
  center: { lat: number; lon: number };
  focus: [number, number];
  grid: { px: number; cell_m: number };
  elev: { base_m: number; step_m: number; min_m: number; max_m: number };
  features: { buildings: number };
  ground: { levels: number; root_m: number; corners: number };
  photo: { px: number; taken: string };
  trees: { count: number; file_m: number; parts: number };
  roofs: { measured: number; fitted?: number; of: number };
  around: { size_m: number; center: [number, number]; px: number; base_m: number; step_m: number };
  sources: Record<string, { name: string; fetched: string }>;
  /** Only in a cut-down map: the west, south, east and north edge of what it has of a tile level, or of the trees. */
  only?: Record<string, [number, number, number, number]>;
}

export interface Building {
  id: number;
  kind: string;
  /** Footprint in metres: x east, y north. From the region's corner in the files, from the fire window's in Features. */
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

/** A roof the lidar measured: corners in cm from the region's corner, and faces with heights in cm above the
 * building's floor. */
export interface Roof {
  /** Place in its square's list of buildings. */
  b: number;
  xy: number[];
  faces: { c: number[]; h: number[]; rgb: number[] }[];
  /** Mean distance between the faces and the lidar, m. */
  off: number;
  /** Set when the faces couldn't be traced and a plain shape was fitted to the lidar instead. */
  simple?: 1;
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
