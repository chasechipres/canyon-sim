// Turns the map into what the fire runs on.
import type { Features, Grids } from "./decode.ts";
import type { Structure } from "../sim/fire.ts";

/** The size of a fire window. */
export interface MapInfo {
  /** East to west and north to south, m. */
  wide: number;
  tall: number;
  /** Cells east to west and north to south, and the side of one, m. */
  n: number;
  rows: number;
  cell: number;
}

export function cellAt(m: MapInfo, x: number, y: number): [number, number] {
  const f = (v: number, most: number) => Math.min(most - 1, Math.max(0, Math.floor(v / m.cell)));
  return [f(x, m.n), f(m.tall - y, m.rows)];
}

function inside(x: number, y: number, ring: [number, number][]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

const HOME_KINDS = new Set(["yes", "house", "residential", "detached", "cabin", "semidetached_house", "farm", "bungalow"]);

/** Buildings as the fire sees them, in the same order as features.buildings. */
export function baseStructures(f: Features, m: MapInfo): Structure[] {
  return f.buildings.map((b) => {
    const xs = b.ring.map((p) => p[0]), ys = b.ring.map((p) => p[1]);
    const cx = xs.reduce((a, v) => a + v, 0) / xs.length, cy = ys.reduce((a, v) => a + v, 0) / ys.length;
    const [c0, r1] = cellAt(m, Math.min(...xs), Math.min(...ys)), [c1, r0] = cellAt(m, Math.max(...xs), Math.max(...ys));
    const cells: number[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      if (inside((c + 0.5) * m.cell, m.tall - (r + 0.5) * m.cell, b.ring)) cells.push(r * m.n + c);
    }
    const [c, r] = cellAt(m, cx, cy);
    if (!cells.length) cells.push(r * m.n + c);
    // The maps rarely say what a building is. Take anything the size of a small house or bigger for a home.
    const home = HOME_KINDS.has(b.kind) && b.area >= 70;
    return { kind: home ? "home" as const : "outbuilding" as const, cells, col: cx / m.cell - 0.5, row: (m.tall - cy) / m.cell - 0.5 };
  });
}

/** Cells under paved and graded roads: how wide the road is there, m, or 0. Tracks are too narrow to stop a fire. */
export function roadCells(f: Features, m: MapInfo): Uint8Array {
  const out = new Uint8Array(m.n * m.rows);
  for (const road of f.roads) {
    if (road.width < 5) continue;
    const half = Math.max(0, road.width / 2 - m.cell * 0.4);
    for (let i = 1; i < road.line.length; i++) {
      const [x0, y0] = road.line[i - 1], [x1, y1] = road.line[i];
      const len = Math.hypot(x1 - x0, y1 - y0) || 1, steps = Math.ceil(len / 2);
      const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      for (let s = 0; s <= steps; s++) {
        for (const o of half ? [-half, 0, half] : [0]) {
          const x = x0 + ((x1 - x0) * s) / steps + nx * o, y = y0 + ((y1 - y0) * s) / steps + ny * o;
          if (x < 0 || y < 0 || x >= m.wide || y >= m.tall) continue;
          const [c, r] = cellAt(m, x, y);
          out[r * m.n + c] = Math.max(out[r * m.n + c], Math.min(255, Math.round(road.width)));
        }
      }
    }
  }
  return out;
}

export interface Base {
  info: MapInfo;
  grids: Grids;
  structures: Structure[];
  roads: Uint8Array;
}

export interface Scene {
  fuel: Uint8Array;
  tallCover: Uint8Array;
  tallHeight: Float32Array;
  canopyBase: Float32Array;
  canopyDensity: Float32Array;
  structures: Structure[];
}

export function compose({ grids: { fuel: plants, tallCover, tallHeight, canopyBase, canopyDensity }, roads, structures }: Base): Scene {
  return { fuel: plants.map((v, i) => (roads[i] ? 91 : v)), tallCover, tallHeight, canopyBase, canopyDensity, structures };
}
