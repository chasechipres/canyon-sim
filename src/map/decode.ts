// What's in the prepared files in public/data (see scripts/prep_data.py). tiles.ts unpacks them.

export interface Meta {
  region: string;
  /** The region's corner, UTM m: where the map's metres count from. */
  corner_utm?: [number, number];
  /** Twice how far the middle of the picture's world is from the corner, each way, m. */
  size_m: number;
  /** West, south, east and north edge of the ground with lidar, trees and homes, in metres from the region's corner. */
  whole: [number, number, number, number];
  /** The same for the part of it with the finest ground and photo: the detailed map. */
  fine: [number, number, number, number];
  /** Side of the squares it's made of. */
  square_m: number;
  /** The middle of the canyon, and where the view starts. */
  center: { lat: number; lon: number };
  focus: [number, number];
  grid: { px: number; cell_m: number };
  elev: { base_m: number; step_m: number; min_m: number; max_m: number };
  features: { buildings: number };
  ground: { levels: number; root_m: number; corners: number };
  photo: { px: number; taken: string };
  trees: { count: number; file_m: number; parts: number };
  roofs: { measured: number; fitted?: number; of: number };
  /** The mountains around: how far the biggest tiles go, and for each finer level how far that does. The two biggest cover the map too. */
  far: { whole: [number, number, number, number]; only: Record<string, [number, number, number, number]> };
  sources: Record<string, { name: string; fetched: string }>;
  /** Only in a cut-down map: the west, south, east and north edge of what it has of a tile level, or of the trees. */
  only?: Record<string, [number, number, number, number]>;
}

export interface Building {
  id: number;
  kind: string;
  /** Footprint in metres: x east, y north, from the region's corner. */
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

/** What grows there, one value per 10 m cell. Row 0 is the north edge. */
export interface Grids {
  fuel: Uint8Array;
  /** Cover by plants taller than 2 m, %. */
  tallCover: Uint8Array;
  /** Height of those plants, m. */
  tallHeight: Float32Array;
}
