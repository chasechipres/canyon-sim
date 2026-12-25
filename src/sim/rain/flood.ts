// A whole flood on one window of the map: a storm, the ground it falls on, and what the water reaches. The same spec always gives the same flood.
import type { Features, Grids, Meta } from "../../map/decode.ts";
import { baseStructures, roadCells, type MapInfo } from "../../map/scenario.ts";
import { squaresIn, type Slot, type Window } from "../../map/window.ts";
import type { Structure } from "../fire.ts";
import { linesIn, type Bed, type Lines } from "./beds.ts";
import { Creeks, groundOf, type Ground } from "./creek.ts";
import { drains } from "./drains.ts";
import type { WetPlaces } from "./places.ts";
import { Toll, spotsIn, type HomeByCreek, type Spot } from "./toll.ts";
import { GRAVEL, PAVED, ROOF, WATER, coverOf, curveNumber, type Wetness } from "./soak.ts";
import { fallen, minutes, rateAt, type Storm } from "./storm.ts";
import { areaOf } from "./usgs.ts";

export interface FloodSpec {
  storm: Storm;
  /** How damp the ground is before the rain. */
  wet: Wetness;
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
/** Seconds of storm between looks at the roads and homes, and between pictures of the creeks. */
const spacing = (s: Storm) => (minutes(s) <= 180 ? [60, 300] : minutes(s) <= 720 ? [300, 300] : [300, 900]);
/** A creek is left out when less than this share of the land that feeds it is in the window. */
const ENOUGH = 0.8;
/** How long the creeks are followed after the rain stops, minutes. */
export const AFTER = 180;

export interface Result {
  /** Road that was under 6 inches of water or more at some point, m. */
  road: number;
  /** The longest any of it stayed so, minutes. */
  longest: number;
  /** Homes the water reached. */
  homes: number;
  /** The most the canyon's own creek carried, m³/s. */
  peak: number;
}

/** One moment of a flood. */
export interface FloodFrame {
  /** Seconds since the rain began. */
  t: number;
  /** Flow at each point of the basin's lines, m³/s, and out of the canyon. */
  flow: Float32Array;
  creek: number;
  /** Rain so far at the canyon's mouth, mm, and how hard it's raining, mm an hour. */
  fallen: number;
  rate: number;
  /** Roads under at least 6 inches of water: cells of the window. */
  shut: Uint32Array;
}

/** The land of a window, ready for rain. Making it takes about a second, and it serves any number of floods. */
export class Basin {
  readonly ground: Ground;
  readonly structures: Structure[];
  readonly info: MapInfo;
  readonly lines: Lines;
  readonly spots: Spot[];
  readonly byCreek: HomeByCreek[] = [];
  /** Places in the drains' list whose flow is watched. The first is where the canyon's own creek leaves it. */
  readonly gauges: Int32Array;

  constructor(meta: Meta, window: Window, m: { features: Features; slots: Slot[]; grids: Pick<Grids, "fuel">; elev: Float32Array }, wet: WetPlaces, soils: Soils, beds: Bed[]) {
    const cell = meta.grid.cell_m, [west, , east, north] = meta.whole, wideAll = (east - west) / cell;
    const wide = window.wide ?? meta.size_m, tall = window.tall ?? meta.size_m, n = wide / cell, rows = tall / cell;
    const col = (window.x - west) / cell, row = (north - window.y - tall) / cell;
    this.info = { wide, tall, n, rows, cell };
    this.structures = baseStructures(m.features, this.info);
    const d = drains(m.elev, n, cell), N = d.cell.length, e = m.elev;
    const ground = Uint8Array.from(m.grids.fuel, coverOf);
    // Nobody lists which local roads are paved. From county roads up they are; the rest are taken for gravel.
    for (const [least, kind] of [[5, GRAVEL], [8, PAVED]]) roadCells({ ...m.features, roads: m.features.roads.filter((r) => r.width >= least) }, this.info).forEach((on, i) => on && ground[i] !== WATER && (ground[i] = kind));
    for (const s of this.structures) for (const i of s.cells) ground[i] = ROOF;
    const cover = new Uint8Array(N), number = new Uint8Array(N);
    for (let q = 0; q < N; q++) {
      const i = d.cell[q], c = i % n, r = (i - c) / n;
      const across = e[r * n + Math.min(n - 1, c + 1)] - e[r * n + Math.max(0, c - 1)], along = e[Math.min(rows - 1, r + 1) * n + c] - e[Math.max(0, r - 1) * n + c];
      cover[q] = ground[i];
      number[q] = Math.round(curveNumber(cover[q], soils.mixes[soils.cell[(r + row) * wideAll + c + col]] ?? PIT, Math.hypot(across, along) / (2 * cell)));
    }
    this.ground = groundOf(d, cover, number, (q) => e[d.cell[q]]);
    this.lines = linesIn(beds, wideAll, { west: window.x, north: window.y + tall, col, row }, d);

    // Creeks that come in from outside the window, short of most of their water.
    const short = new Set<number>(), { place, full } = this.lines, km2 = (cell * cell) / 1e6;
    place.forEach((q, k) => d.area[q] * km2 < ENOUGH * areaOf(full[k] / 2) && short.add(q));
    this.spots = spotsIn(wet, wideAll, d, [col, row], (q) => short.has(q));
    const mine = new Set(squaresIn(meta, window)), which = new Map(m.slots.map((s, k) => [`${s.square}/${s.k}`, k]));
    for (const [square, k, creek, flow] of wet.homes) {
      const home = which.get(`${square}/${k}`), c = (creek % wideAll) - col, r = Math.floor(creek / wideAll) - row;
      if (home === undefined || !mine.has(square) || c < 0 || r < 0 || c >= n || r >= rows || short.has(d.at[r * n + c])) continue;
      this.byCreek.push({ home, gauge: d.at[r * n + c], flow });
    }

    // From places to gauges.
    let mouth = -1;
    const [x, y] = MOUTH, mc = Math.floor((x - window.x) / cell), mr = Math.floor((window.y + tall - y) / cell);
    for (let a = mr - 8; a <= mr + 8; a++) for (let b = mc - 8; b <= mc + 8; b++) {
      const q = a < 0 || b < 0 || a >= rows || b >= n ? -1 : d.at[a * n + b];
      if (q >= 0 && !short.has(q) && (mouth < 0 || d.area[q] > d.area[mouth])) mouth = q;
    }
    const at = new Map([[mouth, 0]]), gauge = (q: number) => at.get(q) ?? (at.set(q, at.size), at.size - 1);
    for (const s of [...this.spots, ...this.byCreek]) s.gauge = gauge(s.gauge);
    this.gauges = Int32Array.from(at.keys());
  }
  /** Where the canyon's own creek leaves it, in the drains' list, or -1 if that's outside the window. */
  get mouth() {
    return this.gauges[0];
  }
}

/** A storm on a basin, and what the water does to roads and homes. */
export class Flood {
  readonly basin: Basin;
  readonly spec: FloodSpec;
  /** Seconds until the creeks have mostly gone down again, and between pictures. */
  readonly end: number;
  readonly every: number;
  private readonly look: number;
  private readonly creeks: Creeks;
  private readonly toll: Toll;
  private readonly flow: Float32Array;
  private peak = 0;

  constructor(basin: Basin, spec: FloodSpec) {
    this.basin = basin;
    this.spec = spec;
    this.creeks = new Creeks(basin.ground, spec.storm, spec.wet);
    this.toll = new Toll(basin.spots, basin.byCreek);
    this.flow = new Float32Array(basin.gauges.length);
    [this.look, this.every] = spacing(spec.storm);
    this.end = Math.ceil(((minutes(spec.storm) + AFTER) * 60) / this.every) * this.every;
  }
  get done() {
    return this.creeks.t >= this.end;
  }
  /** Go a step on. Gives a picture when it's time for one. */
  step(): FloodFrame | null {
    this.creeks.step();
    const { creeks: { t }, look, every, basin: { gauges } } = this;
    if (t % look === 0) {
      this.flow.set(Float32Array.from(gauges, (q) => this.creeks.flowAt(q)));
      this.toll.look(this.flow, t);
      if (gauges[0] >= 0) this.peak = Math.max(this.peak, this.flow[0]);
    }
    return t % every === 0 ? this.picture() : null;
  }
  /** How it stands now. */
  picture(): FloodFrame {
    const { creeks, toll, basin: { gauges, lines }, spec: { storm } } = this, { t } = creeks;
    return { t, flow: Float32Array.from(lines.place, (q) => creeks.flowAt(q)), creek: gauges[0] < 0 ? 0 : this.flow[0], fallen: fallen(storm, t), rate: rateAt(storm, t), shut: Uint32Array.from(toll.shut) };
  }
  /** What it came to so far. */
  result(): Result {
    const { toll, basin: { structures, info: { cell } } } = this;
    return {
      road: toll.shutFor.size * cell,
      longest: Math.round(Math.max(0, ...toll.shutFor.values()) / 60),
      homes: [...toll.wet].filter((k) => structures[k].kind === "home").length,
      peak: this.peak,
    };
  }
}
