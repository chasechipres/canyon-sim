// A whole flood on one window of the map: a storm, the ground it falls on, what's been done about it, and what the water
// reaches. The same spec always gives the same flood.
import type { Features, Grids, Meta } from "../../map/decode.ts";
import { baseStructures, roadCells, type MapInfo } from "../../map/scenario.ts";
import { squaresIn, type Slot, type Window } from "../../map/window.ts";
import { Access } from "../access.ts";
import type { Structure } from "../fire.ts";
import { linesIn, type Bed, type Lines } from "./beds.ts";
import { Creeks, groundOf, type Ground } from "./creek.ts";
import { drains, upstream } from "./drains.ts";
import type { WetPlaces } from "./places.ts";
import { Toll, pondSites, spotsIn, type FloodPlan, type HomeByCreek, type Spot } from "./protect.ts";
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
  /** Stretches of road that were under 6 inches of water or more at some point, m, and under a foot. */
  roadSix: number;
  roadFoot: number;
  /** Homes that lost their only way out, the longest that lasted, minutes, and homes the water reached. */
  cutOff: number;
  longest: number;
  reached: number;
  /** Seconds in when the first home lost its way out, or -1, and the most the canyon's own creek carried, m³/s. */
  first: number;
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
  /** Buildings with no way out, and how many of them are homes. */
  cut: Uint32Array;
  cutOff: number;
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
  readonly access: Access;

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
    this.access = new Access(m.features.roads, this.structures, n, cell, rows);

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

/** A storm on a basin, as it is. What the water does to roads and homes is counted by a Tally, one for each plan. */
export class Flood {
  readonly basin: Basin;
  readonly spec: FloodSpec;
  /** Seconds until the creeks have mostly gone down again. */
  readonly end: number;
  readonly look: number;
  readonly every: number;
  /** Flow at each gauge at every look, and at each point of the lines at every picture. */
  readonly looks: Float32Array[] = [];
  readonly pictures: Float32Array[] = [];
  private readonly creeks: Creeks;

  constructor(basin: Basin, spec: FloodSpec) {
    this.basin = basin;
    this.spec = spec;
    this.creeks = new Creeks(basin.ground, spec.storm, spec.wet);
    [this.look, this.every] = spacing(spec.storm);
    this.end = Math.ceil(((minutes(spec.storm) + AFTER) * 60) / this.every) * this.every;
    this.keep();
  }
  get t() {
    return this.creeks.t;
  }
  get done() {
    return this.t >= this.end;
  }
  private keep() {
    const { creeks, basin } = this;
    if (creeks.t % this.look === 0) this.looks.push(Float32Array.from(basin.gauges, (q) => creeks.flowAt(q)));
    if (creeks.t % this.every === 0) this.pictures.push(Float32Array.from(basin.lines.place, (q) => creeks.flowAt(q)));
  }
  step() {
    this.creeks.step();
    this.keep();
  }
}

/** What a flood does to the roads and homes with a plan in force. Ponds change the flood itself, but only inside the canyon, so
 * that part alone is run again with them. Below it, what they hold back isn't counted. */
export class Tally {
  private readonly flood: Flood;
  private readonly toll: Toll;
  private readonly canyon: Creeks | null;
  private seen = 0;
  private peak = 0;

  constructor(flood: Flood, plan: FloodPlan) {
    const { ground, spots, byCreek, access, structures, mouth } = flood.basin;
    this.flood = flood;
    this.toll = new Toll(spots, plan, byCreek, access, structures);
    this.canyon = plan.ponds && mouth >= 0 ? new Creeks(ground, flood.spec.storm, flood.spec.wet, upstream(ground, mouth), pondSites(ground, mouth, plan.ponds)) : null;
  }
  /** Go through as much of the flood as there is, or until `ms` have gone by. False if there's more. */
  catchUp(show: (f: FloodFrame) => void, ms = Infinity): boolean {
    const { flood, canyon, toll } = this, { basin: { gauges, lines, structures }, look, every, spec: { storm } } = flood, until = performance.now() + ms;
    const mix = (flow: Float32Array, places: Int32Array) => (canyon ? flow.map((v, k) => (places[k] >= canyon.from && places[k] <= canyon.to ? canyon.flowAt(places[k]) : v)) : flow);
    while (this.seen < flood.looks.length) {
      const t = this.seen * look;
      while (canyon && canyon.t < t) canyon.step();
      const flow = mix(flood.looks[this.seen++], gauges), creek = gauges[0] < 0 ? 0 : flow[0];
      toll.look(flow, t);
      if (creek > this.peak) this.peak = creek;
      if (t % every === 0) {
        const cut = Uint32Array.from(toll.cut.keys()).filter((k) => toll.cut[k]);
        show({ t, flow: mix(flood.pictures[t / every], lines.place), creek, fallen: fallen(storm, t), rate: rateAt(storm, t), shut: Uint32Array.from(toll.shut), cut, cutOff: cut.reduce((a, k) => a + (structures[k].kind === "home" ? 1 : 0), 0) });
      }
      if (performance.now() > until) break;
    }
    return this.seen >= flood.looks.length;
  }
  result(): Result {
    const { toll, flood: { basin: { structures, info: { cell } } } } = this, home = (k: number) => structures[k].kind === "home";
    const length = (deep: number) => new Set(toll.spots.filter((_, k) => toll.worst[k] >= deep).map((s) => s.road)).size * cell;
    const cut = [...toll.cutAt.keys()].filter((k) => home(k) && toll.cutAt[k] < Infinity);
    return {
      roadSix: length(2),
      roadFoot: length(3),
      cutOff: cut.length,
      longest: Math.round(Math.max(0, ...cut.map((k) => toll.cutFor[k])) / 60),
      reached: [...toll.wetAt.keys()].filter((k) => home(k) && toll.wetAt[k] < Infinity).length,
      first: cut.length ? Math.min(...cut.map((k) => toll.cutAt[k])) : -1,
      peak: this.peak,
    };
  }
}
