// The map is one piece, made of squares that load by themselves. A window is a part of it, a few squares a side.
// Places on the whole map are in metres from the region's corner (data/region.json) and can be negative.
import type { Building, Grids, Meta, Road } from "./decode.ts";
import type { FireSquare } from "./tiles.ts";

/** South-west corner of a part of the map, in the map's metres. */
export interface Window {
  x: number;
  y: number;
  /** East to west and north to south, m. The usual size when left out. */
  wide?: number;
  tall?: number;
}
/** One square's buildings, roads and streams, in the map's metres. */
export interface SquareFile {
  buildings: Building[];
  roads: Road[];
  streams: { id: number; kind: string; name: string; line: [number, number][] }[];
  /** Lakes and ponds, and how high the water stands. */
  water?: Pond[];
}
export interface Pond {
  id: string;
  name: string;
  ring: [number, number][];
  /** Height of the water, m above sea level. */
  level: number;
  /** A river falls along its way: the water's height at each point of its outline instead. */
  heights?: number[];
}

/** A window's size, in metres and in cells of the 10 m grids. */
export function infoOf(m: Pick<Meta, "size_m" | "grid">, w: Window): { wide: number; tall: number; n: number; rows: number; cell: number } {
  const cell = m.grid.cell_m, wide = w.wide ?? m.size_m, tall = w.tall ?? m.size_m;
  return { n: Math.round(wide / cell), rows: Math.round(tall / cell), cell, wide, tall };
}

/** The squares in a window by column and row, row by row from the north-west: files are named from the map's north-west. */
export function squaresIn(m: Meta, w: Window): string[] {
  const { wide, tall } = infoOf(m, w), n = wide / m.square_m, left = Math.round((w.x - m.whole[0]) / m.square_m), top = Math.round((m.whole[3] - w.y - tall) / m.square_m);
  return Array.from({ length: (n * tall) / m.square_m }, (_, k) => `${left + (k % n)}-${top + Math.floor(k / n)}`);
}

/** The window's grids from its squares, in the order squaresIn gives. */
export function joinGrids(m: Meta, w: Window, squares: FireSquare[]): { grids: Grids; elev: Float32Array } {
  const { n, rows, cell } = infoOf(m, w), c = m.square_m / cell, side = n / c, N = n * rows;
  const grids: Grids = { fuel: new Uint8Array(N), tallCover: new Uint8Array(N), tallHeight: new Float32Array(N), canopyBase: new Float32Array(N), canopyDensity: new Float32Array(N) };
  const elev = new Float32Array(N);
  squares.forEach((q, i) => {
    for (let r = 0; r < c; r++) {
      const from = r * c, to = (Math.floor(i / side) * c + r) * n + (i % side) * c;
      elev.set(q.elev.subarray(from, from + c), to);
      for (const k of ["fuel", "tallCover", "tallHeight", "canopyBase", "canopyDensity"] as const) grids[k].set(q[k].subarray(from, from + c), to);
    }
  });
  return { grids, elev };
}
