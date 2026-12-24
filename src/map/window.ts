// The map is one piece, made of squares that load by themselves. A fire runs in a window on it, a few squares a side,
// that moves to where the fire starts: big enough for any fire a day long here, small enough for a phone. Inside the
// window everything is in metres from the window's own south-west corner, so the simulation never has to know.
// Places on the whole map are in metres from the region's corner (data/region.json) and can be negative.
import type { Building, Features, Grids, Meta, Road } from "./decode.ts";
import type { FireSquare } from "./tiles.ts";

/** South-west corner of a fire window, in the map's metres. */
export interface Window {
  x: number;
  y: number;
}
/** One square's buildings, roads and streams, in the map's metres. */
export interface SquareFile {
  buildings: Building[];
  roads: Road[];
  streams: Features["streams"];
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
/** Which square a building is in, and its place in that square's list. */
export interface Slot {
  square: string;
  k: number;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** The window with a place as near its middle as whole squares and the map's edge allow. */
export function windowAt(m: Meta, x: number, y: number): Window {
  const [west, south, east, north] = m.whole, q = m.square_m, S = m.size_m;
  const fit = (v: number, low: number, high: number) => clamp(low + Math.round((v - S / 2 - low) / q) * q, low, high - S);
  return { x: fit(x, west, east), y: fit(y, south, north) };
}

/** Whether a place is well inside a window: a third of its width from every side that isn't the map's own edge. */
export function wellInside(m: Meta, w: Window, x: number, y: number): boolean {
  const [west, south, east, north] = m.whole, S = m.size_m, edge = S / 3 - 200;
  return (w.x === west || x - w.x >= edge) && (w.y === south || y - w.y >= edge) && (w.x + S === east || w.x + S - x >= edge) && (w.y + S === north || w.y + S - y >= edge)
    && x >= w.x && y >= w.y && x <= w.x + S && y <= w.y + S;
}

/** Whether a place is in a window at all. */
export const inWindow = (m: Meta, w: Window, x: number, y: number) => x >= w.x && y >= w.y && x < w.x + m.size_m && y < w.y + m.size_m;

/** The squares in a window by column and row, row by row from the north-west: files are named from the map's north-west. */
export function squaresIn(m: Meta, w: Window): string[] {
  const n = m.size_m / m.square_m, left = Math.round((w.x - m.whole[0]) / m.square_m), top = Math.round((m.whole[3] - w.y - m.size_m) / m.square_m);
  return Array.from({ length: n * n }, (_, k) => `${left + (k % n)}-${top + Math.floor(k / n)}`);
}

/** The window's middle, for asking about weather and where the sun is. Close enough on a map this size. */
export function middle(m: Meta, w: Window): { lat: number; lon: number } {
  const home = windowAt(m, ...m.focus);
  if (w.x === home.x && w.y === home.y) return m.center; // which is the place at focus
  const east = w.x + m.size_m / 2 - m.focus[0], north = w.y + m.size_m / 2 - m.focus[1];
  return { lat: m.center.lat + north / 111_050, lon: m.center.lon + east / (111_320 * Math.cos((m.center.lat * Math.PI) / 180)) };
}

/** What the simulation knows of buildings, roads and streams in a window, and where each building came from. */
export function joinFeatures(w: Window, names: string[], files: SquareFile[]): { features: Features; slots: Slot[] } {
  const move = (line: [number, number][]) => line.map(([x, y]): [number, number] => [x - w.x, y - w.y]);
  const features: Features = { buildings: [], roads: [], streams: [] }, slots: Slot[] = [];
  files.forEach((f, i) => {
    f.buildings.forEach((b, k) => {
      features.buildings.push({ ...b, ring: move(b.ring) });
      slots.push({ square: names[i], k });
    });
    for (const r of f.roads) features.roads.push({ ...r, line: move(r.line) });
    for (const r of f.streams) features.streams.push({ ...r, line: move(r.line) });
  });
  return { features, slots };
}

/** The window's fire grids from its squares, in the order squaresIn gives. */
export function joinGrids(m: Meta, squares: FireSquare[]): { grids: Grids; elev: Float32Array } {
  const n = m.grid.px, side = Math.sqrt(squares.length), c = n / side;
  const grids: Grids = { fuel: new Uint8Array(n * n), tallCover: new Uint8Array(n * n), tallHeight: new Float32Array(n * n), canopyBase: new Float32Array(n * n), canopyDensity: new Float32Array(n * n) };
  const elev = new Float32Array(n * n);
  squares.forEach((q, i) => {
    for (let r = 0; r < c; r++) {
      const from = r * c, to = (Math.floor(i / side) * c + r) * n + (i % side) * c;
      elev.set(q.elev.subarray(from, from + c), to);
      for (const k of ["fuel", "tallCover", "tallHeight", "canopyBase", "canopyDensity"] as const) grids[k].set(q[k].subarray(from, from + c), to);
    }
  });
  return { grids, elev };
}
