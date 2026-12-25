// A whole flood on one window of the map: a storm, the ground it falls on, what's been done about it, and what the water
// reaches. The same spec always gives the same flood.
import type { Features, Grids, Meta } from "../../map/decode.ts";
import { baseStructures, roadCells, type MapInfo } from "../../map/scenario.ts";
import { squaresIn, type Slot, type Window } from "../../map/window.ts";
import { Access } from "../access.ts";
import type { Structure } from "../fire.ts";
import { BAND_M, CREEK_CELLS, Creeks, type Ground } from "./creek.ts";
import { drains } from "./drains.ts";
import type { WetPlaces } from "./places.ts";
import { Toll, pondSites, spotsIn, type FloodPlan, type HomeByCreek } from "./protect.ts";
import { GRAVEL, PAVED, ROOF, WATER, coverOf, curveNumber, type Wetness } from "./soak.ts";
import { minutes, type Storm } from "./storm.ts";

export interface FloodSpec {
  storm: Storm;
  /** How damp the ground is before the rain. */
  wet: Wetness;
  plan: FloodPlan;
}

/** Soil of the whole map (scripts/rain_sources.py): which mix each 10 m cell is, row by row from the north-west corner, and what share
 * of each mix is soil group A, B, C and D. A gravel pit has no mix. */
export interface Soils {
  cell: Uint8Array;
  mixes: (number[] | null)[];
}
/** Gravel pits: taken for group B (estimate). */
const PIT = [0, 1, 0, 0];

/** Where the canyon's own creek leaves it, in the map's metres, near I-80. */
export const MOUTH: [number, number] = [4600, 1590];
/** Seconds between looks at the roads and homes. */
const LOOK_S = 120;
/** How long the creeks are followed after the rain stops, minutes. */
export const AFTER = 180;

export interface Result {
  /** Stretches of road that were under 6 inches of water or more at some point, m, and under a foot. */
  roadSix: number;
  roadFoot: number;
  /** Homes that lost their only way out, the longest that lasted, minutes, and homes the water reached. */
  cutOff: number;
  longest: number;
  reached: number;
}

/** The land of a window, ready for rain. Making it takes about a second, and it serves any number of floods. */
export class Basin {
  readonly ground: Ground;
  readonly structures: Structure[];
  readonly info: MapInfo;
  readonly meta: Meta;
  private readonly corner: [number, number];
  private readonly wet: WetPlaces;
  private readonly access: Access;
  private readonly byCreek: HomeByCreek[] = [];

  constructor(meta: Meta, window: Window, m: { features: Features; slots: Slot[]; grids: Grids; elev: Float32Array }, wet: WetPlaces, soils: Soils) {
    this.meta = meta;
    this.wet = wet;
    const cell = meta.grid.cell_m, [west, , , north] = meta.whole;
    const wide = window.wide ?? meta.size_m, tall = window.tall ?? meta.size_m, n = wide / cell, rows = tall / cell;
    this.info = { wide, tall, n, rows, cell };
    this.corner = [(window.x - west) / cell, (north - window.y - tall) / cell];
    this.structures = baseStructures(m.features, this.info);
    const d = drains(m.elev, n, cell), N = d.cell.length, wideAll = this.wideAll;
    const cover = Uint8Array.from(m.grids.fuel, coverOf);
    // Nobody lists which local roads are paved. From county roads up they are; the rest are taken for gravel.
    for (const [least, kind] of [[5, GRAVEL], [8, PAVED]]) roadCells({ ...m.features, roads: m.features.roads.filter((r) => r.width >= least) }, this.info).forEach((on, i) => on && cover[i] !== WATER && (cover[i] = kind));
    for (const s of this.structures) for (const i of s.cells) cover[i] = ROOF;
    this.ground = { drains: d, cover: new Uint8Array(N), number: new Uint8Array(N), band: new Uint8Array(N) };
    for (let q = 0; q < N; q++) {
      const i = d.cell[q], c = i % n, r = (i - c) / n, e = m.elev;
      const east = e[r * n + Math.min(n - 1, c + 1)] - e[r * n + Math.max(0, c - 1)], south = e[Math.min(rows - 1, r + 1) * n + c] - e[Math.max(0, r - 1) * n + c];
      const mix = soils.mixes[soils.cell[(r + this.corner[1]) * wideAll + c + this.corner[0]]] ?? PIT;
      this.ground.cover[q] = cover[i];
      this.ground.number[q] = Math.round(curveNumber(cover[i], mix, Math.hypot(east, south) / (2 * cell)));
      this.ground.band[q] = Math.floor(e[i] / BAND_M);
    }
    this.access = new Access(m.features.roads, this.structures, n, cell, rows);
    const mine = new Set(squaresIn(meta, window)), number = new Map(m.slots.map((s, k) => [`${s.square}/${s.k}`, k]));
    for (const [square, k, creek, flow] of wet.homes) {
      const home = number.get(`${square}/${k}`), c = (creek % wideAll) - this.corner[0], r = Math.floor(creek / wideAll) - this.corner[1];
      if (home === undefined || !mine.has(square) || c < 0 || r < 0 || c >= n || r >= rows) continue;
      this.byCreek.push({ home, creek: d.at[r * n + c], flow });
    }
  }
  get wideAll() {
    return (this.meta.whole[2] - this.meta.whole[0]) / this.meta.grid.cell_m;
  }
  /** Where the window is: its west and north edges, m, and its first column and row on the whole map. */
  get where() {
    const { cell } = this.info, [west, , , north] = this.meta.whole, [col, row] = this.corner;
    return { west: west + col * cell, north: north - row * cell, col, row };
  }
  spots(plan: FloodPlan) {
    return spotsIn(this.wet, this.wideAll, this.ground.drains, this.corner, plan);
  }
  toll(plan: FloodPlan) {
    return new Toll(this.spots(plan), this.byCreek, this.access, this.structures);
  }
  /** Place in the drains' list of the biggest creek within `R` cells of a spot, given in the window's metres. */
  creekNear(x: number, y: number, R = 8): number {
    const { n, rows, cell, tall } = this.info, d = this.ground.drains, c = Math.floor(x / cell), r = Math.floor((tall - y) / cell);
    let best = -1;
    for (let a = Math.max(0, r - R); a <= Math.min(rows - 1, r + R); a++) for (let b = Math.max(0, c - R); b <= Math.min(n - 1, c + R); b++) {
      const q = d.at[a * n + b];
      if (best < 0 || d.area[q] > d.area[best]) best = q;
    }
    return best;
  }
}

export class Flood {
  readonly basin: Basin;
  readonly creeks: Creeks;
  readonly toll: Toll;
  /** Seconds until the creeks have mostly gone down again. */
  readonly end: number;
  /** The most each creek has carried, m³/s, by place in the drains' list. */
  readonly peak: Float32Array;

  constructor(basin: Basin, spec: FloodSpec, mouth: number) {
    this.basin = basin;
    const ponds = spec.plan.ponds ? pondSites(basin.ground.drains, mouth, spec.plan.ponds) : [];
    this.creeks = new Creeks(basin.ground, spec.storm, spec.wet, undefined, ponds);
    this.toll = basin.toll(spec.plan);
    this.end = (minutes(spec.storm) + AFTER) * 60;
    this.peak = new Float32Array(this.creeks.flow.length);
  }
  get done() {
    return this.creeks.t >= this.end;
  }
  step() {
    const { creeks, peak } = this, area = creeks.d.area;
    creeks.step();
    for (let q = 0; q < peak.length; q++) if (area[q] >= CREEK_CELLS && creeks.flow[q] > peak[q]) peak[q] = creeks.flow[q];
    if (creeks.t % LOOK_S < creeks.dt) this.toll.look(creeks.flow, creeks.t);
  }
  result(): Result {
    const { toll, basin } = this, cell = basin.info.cell, home = (k: number) => basin.structures[k].kind === "home";
    const length = (deep: number) => new Set(toll.spots.filter((_, k) => toll.worst[k] >= deep).map((s) => s.road)).size * cell;
    const cut = [...toll.cutAt.keys()].filter((k) => home(k) && toll.cutAt[k] < Infinity);
    return {
      roadSix: length(2),
      roadFoot: length(3),
      cutOff: cut.length,
      longest: Math.round(Math.max(0, ...cut.map((k) => toll.cutFor[k])) / 60),
      reached: [...toll.wetAt.keys()].filter((k) => home(k) && toll.wetAt[k] < Infinity).length,
    };
  }
}
