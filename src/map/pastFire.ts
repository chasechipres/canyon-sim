// A real past fire, as kept in replays/: where and when it started, what it burned, the plants from before it, that day's
// weather and who fought it. Laid on the app's own map here, the same way for the page, the worker and the scripts.
import type { Grids } from "./decode.ts";
import type { MapInfo } from "./scenario.ts";
import type { Window } from "./window.ts";
import { fuelModel } from "../sim/fuelModels.ts";
import type { Report } from "../sim/response.ts";
import { placeOnGrid, type HourlyWinds, type WindField } from "../sim/windField.ts";
import { parseHours, type Hour } from "../weather/feeds.ts";

/** fire.json */
export interface Replay {
  id: string;
  name: string;
  size_m: number;
  grid: { px: number; cell_m: number };
  center: { lat: number; lon: number };
  /** West, south, east and north edges, UTM m. */
  extent_utm: [number, number, number, number];
  ignitions: { col: number; row: number; t: string }[];
  growth: { t: string; share: number }[];
  layers: [string, "u8" | "u16"][];
}
export type Layers = Record<string, Uint8Array | Uint16Array>;
/** winds.json */
export interface ModelWinds {
  cols: number;
  rows: number;
  corners: Record<"nw" | "ne" | "sw", [number, number]>;
  time: string[];
  speed: number[][];
  gust: number[][];
  from: number[][];
}

export interface PastFire {
  id: string;
  name: string;
  /** When it was reported, ms since 1970. */
  start: number;
  /** Its own square: south-west corner in the map's metres, side, and cells to a side. */
  x: number;
  y: number;
  size: number;
  px: number;
  layer: Layers;
  /** In the map's metres, with seconds after the first one. */
  starts: { x: number; y: number; t: number }[];
  /** Share of all its heat given off by a time, as a weather satellite saw it. */
  growth: { t: number; share: number }[];
  hours: Hour[];
  winds: ModelWinds;
  reports: Report[];
  /** Minutes until the first crew, when that's on record. */
  crewMinutes?: number;
}

/** Take ground.bin apart: one layer after another, row 0 in the north. */
export function layersOf(fire: Replay, raw: Uint8Array): Layers {
  const N = fire.grid.px ** 2, layer: Layers = {};
  let at = 0;
  for (const [name, kind] of fire.layers) {
    const bytes = kind === "u16" ? 2 * N : N, b = raw.buffer.slice(raw.byteOffset + at, raw.byteOffset + at + bytes) as ArrayBuffer;
    layer[name] = kind === "u16" ? new Uint16Array(b) : new Uint8Array(b);
    at += bytes;
  }
  if (at !== raw.length) throw new Error(`${fire.id}: ground.bin.gz doesn't fit its layer list`);
  return layer;
}

export interface PastFiles {
  fire: Replay;
  ground: Uint8Array;
  weather: Parameters<typeof parseHours>[0];
  winds: ModelWinds;
  reports: Report[];
  crewMinutes?: number;
}
/** @param corner the map's own corner, UTM m (data/region.json) */
export function pastFire(f: PastFiles, corner: [number, number]): PastFire {
  const { fire } = f, { px, cell_m: k } = fire.grid, x = fire.extent_utm[0] - corner[0], y = fire.extent_utm[1] - corner[1];
  const start = Math.min(...fire.ignitions.map((s) => Date.parse(s.t)));
  return {
    id: fire.id, name: fire.name, start, x, y, size: fire.size_m, px, layer: layersOf(fire, f.ground),
    starts: fire.ignitions.map((s) => ({ x: x + (s.col + 0.5) * k, y: y + fire.size_m - (s.row + 0.5) * k, t: (Date.parse(s.t) - start) / 1000 })),
    growth: fire.growth.map((g) => ({ t: (Date.parse(g.t) - start) / 1000, share: g.share })),
    hours: parseHours(f.weather, fire.center.lat), winds: f.winds, reports: f.reports, crewMinutes: f.crewMinutes,
  };
}

/** Where a window cell lies in the fire's own square, in its cells. */
const spot = (p: PastFire, w: Window, m: MapInfo) => {
  const k = p.size / p.px;
  return (c: number, r: number): [number, number] => [(w.x + (c + 0.5) * m.cell - p.x) / k, (p.y + p.size - (w.y + m.size - (r + 0.5) * m.cell)) / k];
};
/** For every window cell, which cell of the fire's own square it is, or -1. */
function* cells(p: PastFire, w: Window, m: MapInfo): Generator<[number, number]> {
  const at = spot(p, w, m);
  for (let i = 0; i < m.n * m.n; i++) {
    const [c, r] = at(i % m.n, (i / m.n) | 0).map(Math.floor);
    if (c >= 0 && r >= 0 && c < p.px && r < p.px) yield [i, r * p.px + c];
  }
}

/** What really burned, on a window's cells. */
export function burnedOn(p: PastFire, w: Window, m: MapInfo): Uint8Array {
  const out = new Uint8Array(m.n * m.n);
  for (const [i, j] of cells(p, w, m)) out[i] = p.layer.burned[j] ? 1 : 0;
  return out;
}

/** The map shows what grows there now, after the fire. These are the plants from before it, on the map's own ground: roads,
 * buildings and anything else that can't burn stay as the map has them. */
export function plantsBefore(p: PastFire, w: Window, m: MapInfo, now: Grids, roads: Uint8Array): Grids {
  const g: Grids = { fuel: now.fuel.slice(), tallCover: now.tallCover.slice(), tallHeight: now.tallHeight.slice(), canopyBase: now.canopyBase.slice(), canopyDensity: now.canopyDensity.slice() }, was = p.layer;
  for (const [i, j] of cells(p, w, m)) {
    if (roads[i] || !fuelModel(g.fuel[i]).burnable || !fuelModel(was.fuel[j]).burnable) continue;
    g.fuel[i] = was.fuel[j];
    g.tallCover[i] = was.tall_cover_pct[j];
    g.tallHeight[i] = was.tall_height_dm[j] / 10;
    g.canopyBase[i] = was.canopy_base_dm[j] / 10;
    g.canopyDensity[i] = was.canopy_density_x100[j] / 100;
  }
  return g;
}

/** Winds an hour apart over a grid of fire cells. `at` says where a cell lies in the fire's own square, 0..1 across and down. */
export function modelWinds(w: ModelWinds, n: number, at: (c: number, r: number) => [number, number]): HourlyWinds {
  const { nw, ne, sw } = w.corners;
  const place = placeOnGrid(n, (c, r) => {
    const [x, y] = at(c, r);
    return [0, 1].map((q) => nw[q] + x * (ne[q] - nw[q]) + y * (sw[q] - nw[q])) as [number, number];
  });
  return {
    times: w.time.map((t) => Date.parse(t + "Z")),
    fields: w.time.map((_, h): WindField => ({ cols: w.cols, rows: w.rows, place, speed: w.speed[h], gust: w.gust[h], fromDeg: w.from[h] })),
  };
}
export function windsOn(p: PastFire, w: Window, m: MapInfo): HourlyWinds {
  const at = spot(p, w, m);
  return modelWinds(p.winds, m.n, (c, r) => at(c, r).map((v) => v / p.px) as [number, number]);
}

/** Share of the real fire's heat given off by t seconds after it was reported. */
export function shareAt(p: PastFire, t: number): number {
  const k = p.growth.findIndex((g) => g.t > t);
  if (k < 0) return 1;
  if (k === 0) return 0;
  const a = p.growth[k - 1], b = p.growth[k];
  return a.share + ((t - a.t) / (b.t - a.t)) * (b.share - a.share);
}

/** The edge of a burn as closed lines, in the map's metres, rounded off a little. Patches and holes under `least` cells are
 * left out: they're specks in the satellite picture. */
export function edges(p: PastFire, least = 50): [number, number][][] {
  const { px: n } = p, b = p.layer.burned, k = p.size / n, on = (c: number, r: number) => c >= 0 && r >= 0 && c < n && r < n && !!b[r * n + c];
  // Every side between burned and unburned, walked with the burn on the right, so each corner leads to the next.
  const next = new Map<number, number[]>(), id = (c: number, r: number) => r * (n + 1) + c;
  const add = (c0: number, r0: number, c1: number, r1: number) => {
    const a = id(c0, r0), l = next.get(a);
    if (l) l.push(id(c1, r1));
    else next.set(a, [id(c1, r1)]);
  };
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (!on(c, r)) continue;
    if (!on(c, r - 1)) add(c, r, c + 1, r);
    if (!on(c + 1, r)) add(c + 1, r, c + 1, r + 1);
    if (!on(c, r + 1)) add(c + 1, r + 1, c, r + 1);
    if (!on(c - 1, r)) add(c, r + 1, c, r);
  }
  const out: [number, number][][] = [];
  for (const from of [...next.keys()]) {
    while (next.get(from)?.length) {
      const ring: [number, number][] = [];
      let at = from, area = 0;
      do {
        ring.push([at % (n + 1), Math.floor(at / (n + 1))]);
        at = next.get(at)!.pop()!;
      } while (at !== from);
      ring.forEach(([x0, y0], i) => {
        const [x1, y1] = ring[(i + 1) % ring.length];
        area += (x0 * y1 - x1 * y0) / 2;
      });
      if (Math.abs(area) < least) continue;
      let line = ring;
      for (let pass = 0; pass < 3; pass++) {
        line = line.map(([x, y], i) => {
          const [x0, y0] = line[(i + line.length - 1) % line.length], [x1, y1] = line[(i + 1) % line.length];
          return [(x0 + 2 * x + x1) / 4, (y0 + 2 * y + y1) / 4];
        });
      }
      out.push(line.map(([c, r]) => [p.x + c * k, p.y + p.size - r * k]));
    }
  }
  return out;
}
