// The fire. Each 10 m cell carries a spread rate, direction and shape worked out from its fuel, slope, wind and
// moisture. Fire moves from cell to cell along 16 directions; a cell catches when fire has covered the distance to
// it, however the rate changed on the way. On top of that: treetops, embers, homes, tanks and roads out.
//
// Plain TypeScript with no browser needed: it runs in a Web Worker in the app and under node in tests.
import { Access, BLOCK } from "./access.ts";
import { CROWNING, SURFACE, TORCHING, crownBed, crownFire, flameLength, runningCrownRate, torchingIntensity } from "./crown.ts";
import { fuelModel } from "./fuelModels.ts";
import { HELD, crossing, crossingOver } from "./gaps.ts";
import type { Land } from "./land.ts";
import { EMBER, GAP, GUST, HOME, TANK, TURN, bell, luck } from "./luck.ts";
import { DeadFuel, SITE_CLASSES, ignitionProbability, siteClass } from "./moisture.ts";
import { prepareFuelbed, surfaceSpread, type Fuelbed, FT_PER_MIN_TO_M_PER_S, MPH_TO_FT_PER_MIN } from "./rothermel.ts";
import { KINDS, NOBODY, TOO_HOT, anyone, forceFrom, lineRate, moveShift, type Force, type Shift } from "./response.ts";
import { settle, type Settings } from "./settings.ts";
import { TEN_M_TO_20_FT, compass, type Weather } from "./weather.ts";
import { towardAngle, windAtFlames } from "./wind.ts";
import type { Sides } from "../map/window.ts";
import { spreadOut, type WindField } from "./windField.ts";

export interface Structure {
  /** "home" counts toward homes lost; anything else (shed, garage, vehicle) is just something that burns. */
  kind: "home" | "outbuilding" | "vehicle";
  /** Cells the footprint covers. */
  cells: number[];
  /** Footprint centre, in cells. */
  col: number;
  row: number;
  /** Ember-resistant vents, Class A roof, enclosed eaves. */
  hardened: boolean;
  /** Nothing that burns within 1.5 m (5 ft) of the walls. */
  clearEdge: boolean;
}

export interface Hazard {
  kind: "propane" | "fuel-tank";
  col: number;
  row: number;
}

export interface FireInput {
  land: Land;
  /** Scott and Burgan fuel codes per cell. Row 0 is the north edge. */
  fuel: Uint8Array;
  /** Cover, %, and height, m, of plants taller than 2 m. */
  tallCover: Uint8Array;
  tallHeight: Float32Array;
  canopyBase: Float32Array;
  canopyDensity: Float32Array;
  structures: Structure[];
  hazards: Hazard[];
  /** How wide the road in a cell is, m, or 0. Without it no fire gets across a road but by embers. */
  gaps?: Uint8Array;
  /** Leave out to skip road checks. */
  access?: Access;
  seed: number;
  /** Clock time at t = 0, ms since 1970. */
  start: number;
  /** Weather at t seconds into the fire. */
  weather: (t: number) => Weather;
  /** Winds that differ across the map, at t seconds in. Leave out, or give null, to use `weather`'s wind everywhere. */
  winds?: (t: number) => WindField | null;
  /** Hourly weather before the start, oldest first, to work out how dry the fuel is. */
  before?: { time: Date; w: Weather }[];
  embers?: boolean;
  /** Firefighters at t seconds in, when a real fire's record says. Leave out to use the settings. */
  force?: (t: number) => Force;
  /** Changes to the fire's normal numbers: see settings.ts. */
  settings?: Partial<Settings>;
}

export interface FireEvent {
  t: number;
  kind: "start" | "spot" | "structure" | "tank" | "weather" | "road" | "crew" | "edge";
  text: string;
  col?: number;
  row?: number;
}

export interface Stats {
  t: number;
  burnedHa: number;
  crownHa: number;
  flamingCells: number;
  homes: number;
  homesLost: number;
  homesThreatened: number;
  homesCutOff: number;
  spotFires: number;
  /** Fastest spread at the front now, m/s, and tallest flames, m. */
  fastest: number;
  tallest: number;
  /** The fire reached the edge of the window, so the real one would be bigger than shown. In the app that's the map's own
   * edge: elsewhere the window grows first (Fire.grown). */
  leftMap: boolean;
  /** Nothing burns any more, and nothing left can start it again. */
  out: boolean;
  /** Fire line built so far, m, and how much of the edge that could still spread it holds, 0..1. */
  line: number;
  contained: number;
}

export const UNBURNED = 0, BURNING = 1, BURNED = 2;
export const FINE = 0, THREATENED = 1, ON_FIRE = 2, LOST = 3;

const DIRS: [number, number][] = [
  [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1],
  [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2], [1, 2], [2, 1],
];
const LEN = DIRS.map(([c, r]) => Math.hypot(c, r));
const COS = DIRS.map(([c, r]) => c / Math.hypot(c, r));
const SIN = DIRS.map(([c, r]) => -r / Math.hypot(c, r)); // rows run south
/** The two cells a slanted move passes between. Both must burn, so a road or break one cell wide holds. */
const BETWEEN = DIRS.map(([c, r]): [number, number, number, number] | null => {
  const sx = Math.sign(c), sy = Math.sign(r);
  if (!c || !r) return null;
  if (Math.abs(c) === Math.abs(r)) return [sx, 0, 0, sy];
  return Math.abs(c) === 2 ? [sx, 0, sx, sy] : [0, sy, sx, sy];
});

// Hardening and clearing let some exposure through: see the "Homes" settings. `npm run calibrate` compares them with five
// real California fires (Zamanialaei and others 2025, doi.org/10.1038/s41467-025-63386-2). Clearing the first 1.5 m cuts
// losses 12 to 18% here and 17% there. Hardening with defensible space does better here (about 75%) than there (up to
// 52%), so the app calls its results for full protection optimistic.

const MINUTE = 60;
const WEATHER_EVERY = 600;
/** Minutes between updates of the fire line. */
const CREWS_EVERY = 5;
/** Cells along one side of the blocks that share a wind before the terrain bends it: 100 m at 10 m a cell. */
const WIND_BLOCK = 10;
/** Flames over about 1.2 m (4 ft, 346 kW/m) stop people on foot: the usual fire line safety limit. */
const TOO_HOT_TO_PASS = 346;
/** Winds kept at a time, a power of two: neighbours share one, and a front needs far fewer than the map has. */
const WINDS = 65536;
/** Spread numbers kept at a time, a power of two: every cell of a small map, and far more than a front needs on a big one.
 * Two cells share a place when they're this many apart, so cells beside each other never do. */
const WORKED = 2 ** 20, AT = WORKED - 1;

export class Fire {
  /** Cells east to west, and north to south. */
  readonly n: number;
  readonly rows: number;
  readonly cell: number;
  readonly land: Land;
  readonly events: FireEvent[] = [];
  t = 0;
  embers: boolean;

  fuel: Uint8Array;
  private tallCover!: Uint8Array;
  private tallHeight!: Float32Array;
  private canopyBase!: Float32Array;
  private canopyDensity!: Float32Array;
  private burnable: Uint8Array;
  private site: Uint8Array;

  // Spread numbers, worked out when the fire first needs a cell and again when wind or moisture change. Cell i's are at
  // i & AT, until another cell needs the place: work(i) comes before reading them.
  /** Four to a cell, side by side because a front reads them together: spread rate straight ahead, m/s, how stretched the
   * shape is (its ellipse's eccentricity), and the east and north parts of the way it heads. */
  private shape: Float32Array;
  private heat: Float32Array; // kJ/m^2 released as the front passes
  private resid: Float32Array;
  private crown: Uint8Array;
  /** Heat from the surface fuel alone, and the share of the head rate at which fire lights the crowns. */
  private lowHeat: Float32Array;
  private crownFrom: Float32Array;
  private stamp: Int32Array;
  private whose: Int32Array;
  private version = 0;
  private beds: (Fuelbed | undefined)[] = [];
  /** The wind above the plants where it was last asked for: which place and version, then east, north, speed and direction. */
  private readonly windOf = new Int32Array(WINDS).fill(-1);
  private readonly windWhen = new Int32Array(WINDS).fill(-1);
  private readonly winds = new Float64Array(4 * WINDS);

  // Fire state, one value per cell.
  readonly state: Uint8Array;
  readonly litAt: Float32Array;
  // Only cells that caught have the next ones: on a big map, room for every cell would take more memory than a phone has to
  // spare. A cell's are at its number in the order they caught, `slot`, as in caughtFrom.
  private slot: Int32Array;
  flamesFor: Float32Array = new Float32Array(1024);
  intensity: Float32Array = new Float32Array(1024);
  crowned: Uint8Array = new Uint8Array(1024);
  private kept = new Int32Array(1024);
  private waiting = new Uint8Array(1024);
  /** Where a cell's paths are in `progress`. */
  private path = new Int32Array(1024);
  /** How far fire has come along each of 16 paths out of a cell, 0..1. Only the front has them: a cell that has gone out
   * leaves its room to the next. */
  private progress = new Float32Array(16 * 1024);
  private paths = 0;
  private spare: number[] = [];
  /** The square of cells that have caught so far: first and last column and row. */
  readonly touched = { c0: Infinity, r0: Infinity, c1: -1, r1: -1 };
  private active: number[] = [];
  private round = 0;
  /** Index steps for the 16 moves, and for the two cells a slanted move passes between (0 for straight moves). */
  private step: Int32Array;
  private side1: Int32Array;
  private side2: Int32Array;
  private flaming: number[] = [];
  /** Cells that caught since the last minute: they get one try at a road beside them. */
  private fresh: number[] = [];
  private gaps?: Uint8Array;
  private burnedCells = 0;
  /** How long a cell glows once its flames are gone, s: logs for an hour, grass for minutes (estimate). */
  glowFor(i: number): number {
    const m = fuelModel(this.fuel[i]);
    return m.load100h + m.load10h > 0.05 ? 3600 : 900;
  }
  /** The cells that caught, in the order they were lit. */
  private caught = new Int32Array(1024);
  private crownCells = 0;
  private leftMap = false;
  private force?: FireInput["force"];
  /** Cells where crews have cut a line. */
  readonly line: Uint8Array;
  private lineCells = 0;
  /** What the crews did, every five minutes since the first came. */
  readonly shifts: Shift[] = [];
  /** Below zero: hours already spent on the last bit of line. */
  private owed: Force = { ...NOBODY };
  private crewsSaid = 0;

  readonly structures: Structure[];
  readonly structState: Uint8Array;
  readonly structLitAt: Float32Array;
  readonly cutOff: Uint8Array;
  /** When each structure first lost its way out; Infinity if it never did. */
  readonly cutOffAt: Float32Array;
  private exposure: Float32Array;
  private limit: Float32Array;
  private near: { cells: Int32Array; w: Float32Array }[];
  private structAt: Int32Array;
  readonly hazards: (Hazard & { state: 0 | 1 | 2; failsAt: number })[];
  private access?: Access;

  /** Every changeable number, with this fire's changes. */
  readonly set: Settings;
  private seed: number;
  private start: number;
  private getWeather: (t: number) => Weather;
  private getWinds?: FireInput["winds"];
  /** Wind in the open per block of cells, [east, north], when it differs across the map. */
  private openWind: Float32Array | null = null;
  weather: Weather;
  private dead: DeadFuel;
  private speed = 0; // 20 ft wind in the open, gusts included, m/s
  private toward = 0;
  private gustNo = -1;
  private nextWeather = WEATHER_EVERY;
  private nextMinute = MINUTE;
  private spots = 0;
  private saidSpot = -Infinity;
  private saidCross = -Infinity;
  private wind: [number, number] = [0, 0];

  constructor(input: FireInput) {
    const { land } = input;
    const N = land.n * land.rows;
    this.land = land;
    this.n = land.n;
    this.rows = land.rows;
    this.cell = land.cell;
    this.seed = input.seed;
    this.set = settle(input.settings);
    this.start = input.start;
    this.getWeather = input.weather;
    this.getWinds = input.winds;
    this.embers = input.embers ?? true;
    this.force = input.force ?? (anyone(this.set) ? (t) => forceFrom(this.set, t) : undefined);
    this.line = new Uint8Array(N);
    this.burnable = new Uint8Array(N);
    this.site = new Uint8Array(N);
    const W = Math.min(N, WORKED);
    this.shape = new Float32Array(4 * W);
    this.heat = new Float32Array(W);
    this.resid = new Float32Array(W);
    this.crown = new Uint8Array(W);
    this.lowHeat = new Float32Array(W);
    this.crownFrom = new Float32Array(W);
    this.stamp = new Int32Array(W).fill(-1);
    this.whose = new Int32Array(W);
    this.state = new Uint8Array(N);
    this.litAt = new Float32Array(N).fill(Infinity);
    this.slot = new Int32Array(N);
    this.step = Int32Array.from(DIRS, ([c, r]) => r * land.n + c);
    this.side1 = Int32Array.from(BETWEEN, (b) => (b ? b[1] * land.n + b[0] : 0));
    this.side2 = Int32Array.from(BETWEEN, (b) => (b ? b[3] * land.n + b[2] : 0));

    this.structures = input.structures;
    const S = this.structures.length;
    this.structState = new Uint8Array(S);
    this.structLitAt = new Float32Array(S).fill(Infinity);
    this.cutOff = new Uint8Array(S);
    this.cutOffAt = new Float32Array(S).fill(Infinity);
    this.exposure = new Float32Array(S);
    // Each building has its own luck: it catches once its exposure passes this. On average that takes 1.
    this.limit = Float32Array.from(this.structures, (s) => -Math.log(Math.max(1e-9, 1 - luck(this.seed, HOME, this.place(s.cells[0])))));
    this.structAt = new Int32Array(N).fill(-1);
    this.structures.forEach((s, k) => s.cells.forEach((c) => (this.structAt[c] = k)));
    this.near = this.structures.map((s) => this.disc(s.col, s.row, 30));
    // 30 m is less than a block, so what's near a building is in its block or one beside it.
    this.blockOf = Int32Array.from(this.structures, (s) => ((Math.min(this.rows - 1, Math.max(0, Math.round(s.row))) / BLOCK) | 0) * Math.ceil(this.n / BLOCK) + ((Math.min(this.n - 1, Math.max(0, Math.round(s.col))) / BLOCK) | 0));
    this.hazards = input.hazards.map((h) => ({ ...h, state: 0, failsAt: Infinity }));
    this.access = input.access;
    this.gaps = input.gaps;

    this.fuel = input.fuel;
    this.weather = this.getWeather(0);
    this.dead = new DeadFuel(land.lat, land.lon);
    if (input.before?.length) this.dead.spinUp(input.before);
    else this.dead.settle(this.weather, new Date(this.start));
    this.setGround(input);
    this.blow(true);
  }

  /** A number for a cell's place on the map, for its luck. It doesn't change when the window grows. */
  private place(i: number): number {
    const { first: f, n } = this.land, c = (i % n) - f.c, r = ((i / n) | 0) - f.r;
    return c >= 0 && r >= 0 && c < f.n && r < f.rows ? r * f.n + c : 2 ** 24 + (r + 2048) * 8192 + c + 4096;
  }

  /** Which sides of the window the fire has come within this many cells of. */
  nearEdge(cells: number): Sides {
    const { c0, r0, c1, r1 } = this.touched;
    return { west: c0 < cells, north: r0 < cells, east: c1 >= this.n - cells, south: r1 >= this.rows - cells };
  }

  /**
   * This fire, carrying on where there's more room: exactly what it would have been with that room from the start.
   * @param input the same run on the bigger window, whose land grew from this one's
   * @param dc how many cells further east and south this window starts in the bigger one
   */
  grown(input: FireInput, dc: number, dr: number): Fire {
    const f = new Fire({ ...input, before: undefined }), move = (i: number) => (((i / this.n) | 0) + dr) * f.n + (i % this.n) + dc;
    for (const k of ["line", "state", "litAt", "slot"] as const) {
      for (let r = 0; r < this.rows; r++) f[k].set(this[k].subarray(r * this.n, (r + 1) * this.n), (r + dr) * f.n + dc);
    }
    f.events.length = 0;
    f.events.push(...this.events.map((e) => (e.col === undefined ? e : { ...e, col: e.col + dc, row: e.row! + dr })));
    f.shifts.push(...this.shifts.map((s) => moveShift(s, dc, dr)));
    const { c0, r0, c1, r1 } = this.touched;
    Object.assign(f.touched, { c0: c0 + dc, r0: r0 + dr, c1: c1 < 0 ? -1 : c1 + dc, r1: r1 < 0 ? -1 : r1 + dr });
    f.active = this.active.map(move);
    f.caught = this.caught.map(move);
    f.flaming = this.flaming.map(move);
    f.fresh = this.fresh.map(move);
    for (const k of ["t", "embers", "flamesFor", "intensity", "crowned", "kept", "waiting", "path", "progress", "paths", "spare", "round", "burnedCells", "crownCells", "leftMap", "lineCells", "owed", "crewsSaid", "weather", "dead", "speed", "toward", "gustNo", "nextWeather", "nextMinute", "spots", "saidSpot", "saidCross", "blown"] as const) (f as unknown as Record<string, unknown>)[k] = this[k];
    f.beds = [];
    // The same buildings and tanks, by where they are: there are more of them now, in another order.
    const spot = (s: { kind: string; col: number; row: number }, c: number, r: number) => `${s.kind} ${(s.col + c).toFixed(2)} ${(s.row + r).toFixed(2)}`;
    const now = new Map(f.structures.map((s, k) => [spot(s, 0, 0), k]));
    this.structures.forEach((s, k) => {
      const to = now.get(spot(s, dc, dr));
      if (to !== undefined) for (const a of ["structState", "structLitAt", "cutOff", "cutOffAt", "exposure", "limit"] as const) f[a][to] = this[a][k];
    });
    const tanks = new Map(f.hazards.map((h) => [spot(h, 0, 0), h]));
    for (const { state, failsAt, ...h } of this.hazards) Object.assign(tanks.get(spot(h, dc, dr)) ?? {}, { state, failsAt });
    f.setGround(input); // now that it's known where the line is
    f.spreadWind();
    return f;
  }

  /** Change what grows where, before or during a fire. What has burned stays burned. */
  setGround(g: Pick<FireInput, "fuel" | "tallCover" | "tallHeight" | "canopyBase" | "canopyDensity">) {
    this.fuel = g.fuel;
    this.tallCover = g.tallCover;
    this.tallHeight = g.tallHeight;
    this.canopyBase = g.canopyBase;
    this.canopyDensity = g.canopyDensity;
    const { tanSlope, upslope } = this.land;
    const canBurn = Uint8Array.from({ length: 256 }, (_, c) => (fuelModel(c).burnable ? 1 : 0));
    for (let i = 0; i < this.burnable.length; i++) {
      // A two-cell frame at the edge never burns, so no move can step off the map.
      const c = i % this.n, r = (i / this.n) | 0;
      const inner = c > 1 && r > 1 && c < this.n - 2 && r < this.rows - 2;
      this.burnable[i] = inner && !this.line[i] && this.structAt[i] < 0 && canBurn[g.fuel[i]] ? 1 : 0;
      // The slope faces away from the climb; turn that map angle into a compass bearing.
      this.site[i] = siteClass(tanSlope[i], Math.PI / 2 - (upslope[i] + Math.PI) + 4 * Math.PI, g.tallCover[i] / 100);
    }
    this.version++;
  }

  private disc(col: number, row: number, radiusM: number) {
    const R = Math.ceil(radiusM / this.cell), cells: number[] = [], w: number[] = [];
    const c0 = Math.round(col), r0 = Math.round(row);
    for (let r = Math.max(0, r0 - R); r <= Math.min(this.rows - 1, r0 + R); r++) {
      for (let c = Math.max(0, c0 - R); c <= Math.min(this.n - 1, c0 + R); c++) {
        const d = Math.hypot(c - col, r - row) * this.cell;
        if (d > radiusM) continue;
        cells.push(r * this.n + c);
        w.push(1 / (1 + (d / 8) ** 2));
      }
    }
    return { cells: Int32Array.from(cells), w: Float32Array.from(w) };
  }

  /** Update the wind: gusts come and go every minute between the mean and the forecast gust speed, and wander a little. */
  private blow(force = false) {
    const k = Math.floor(this.t / MINUTE);
    if (k === this.gustNo && !force) return;
    this.gustNo = k;
    const w = this.weather;
    const g = luck(this.seed, GUST, k) ** this.set.gustiness; // mostly near the mean, now and then a full gust (estimate)
    const turn = bell(luck(this.seed, TURN, k), luck(this.seed, TURN, k, 1))[0] * this.set.gustWander + this.set.windTurn;
    const speed = (w.windSpeed + g * Math.max(0, w.windGust - w.windSpeed)) * TEN_M_TO_20_FT * this.set.windScale;
    const toward = towardAngle(w.windFromDeg + turn);
    if (force || Math.abs(speed - this.speed) > 0.3 || Math.abs(toward - this.toward) > 0.05) {
      this.speed = speed;
      this.toward = toward;
      this.version++;
      this.blown = { t: this.t, g, turn };
      this.spreadWind();
    }
  }
  /** When the wind last changed, and by how much of a gust and a turn. */
  private blown = { t: 0, g: 0, turn: 0 };
  private spreadWind() {
    const { t, g, turn } = this.blown, field = this.getWinds?.(t);
    this.openWind = field ? spreadOut(field, this.n, WIND_BLOCK, g, turn, TEN_M_TO_20_FT * this.set.windScale, this.rows) : null;
  }

  private newWeather(hours: number) {
    const was = this.weather;
    const w = (this.weather = this.getWeather(this.t));
    this.dead.advance(hours, w, new Date(this.start + this.t * 1000));
    this.beds = [];
    const turned = Math.abs(((w.windFromDeg - was.windFromDeg + 540) % 360) - 180);
    if (Math.abs(w.windSpeed - was.windSpeed) > 1 || (turned > 20 && w.windSpeed > 1)) {
      this.events.push({ t: this.t, kind: "weather", text: `Wind now ${Math.round(w.windSpeed * 2.237)} mph from ${compass(w.windFromDeg)}` });
    }
    this.blow(true);
  }

  /** Wind over open level ground at a cell: speed, m/s, and the map angle it blows toward. */
  private openAt(i: number): [number, number] {
    const { n, openWind: o } = this;
    if (!o) return [this.speed, this.toward];
    const b = 2 * (((((i / n) | 0) / WIND_BLOCK) | 0) * Math.ceil(n / WIND_BLOCK) + (((i % n) / WIND_BLOCK) | 0));
    return [Math.hypot(o[b], o[b + 1]), Math.atan2(o[b + 1], o[b])];
  }

  /** Wind 20 ft above the plants at a cell, bent around the terrain: [east, north], m/s. */
  private windOver(i: number): [number, number] {
    const { wind } = this.land, [speed, toward] = this.openAt(i);
    return wind.at(wind.index(i), speed, toward, this.weather.solar, this.wind, this.set.slopeBreeze);
  }

  /** windOver for the spread, and its speed and direction: where in `winds` they are. */
  private windNear(i: number): number {
    const j = this.land.wind.index(i), k = j & (WINDS - 1), { winds } = this;
    if (this.windOf[k] !== j || this.windWhen[k] !== this.version) {
      const [u, v] = this.windOver(i);
      this.windOf[k] = j;
      this.windWhen[k] = this.version;
      winds[4 * k] = u;
      winds[4 * k + 1] = v;
      winds[4 * k + 2] = Math.hypot(u, v);
      winds[4 * k + 3] = Math.atan2(v, u);
    }
    return 4 * k;
  }

  private bed(code: number, site: number): Fuelbed {
    const key = code * SITE_CLASSES + site;
    let b = this.beds[key];
    if (!b) {
      const m = this.dead.at(site, this.weather), { deadOffset, herbMoisture, shrubMoisture } = this.set;
      if (deadOffset) for (const d of ["d1", "d10", "d100"] as const) m[d] = Math.max(0.01, m[d] + deadOffset / 100);
      if (herbMoisture) m.herb = herbMoisture / 100;
      if (shrubMoisture) m.woody = shrubMoisture / 100;
      this.beds[key] = b = code ? prepareFuelbed(fuelModel(code), m) : crownBed(m);
    }
    return b;
  }

  private work(i: number) {
    const at = i & AT;
    if (this.stamp[at] === this.version && this.whose[at] === i) return;
    this.stamp[at] = this.version;
    this.whose[at] = i;
    this.crown[at] = SURFACE;
    if (!this.burnable[i] || this.weather.snowDepth > 0.02) {
      this.shape[4 * at] = 0;
      return;
    }
    const { land } = this;
    const code = this.fuel[i], site = this.site[i], bed = this.bed(code, site);
    const w = this.windNear(i);
    const wind20 = this.winds[w + 2] * 196.85; // m/s to ft/min
    const fromUpslope = this.winds[w + 3] - land.upslope[i];
    const cover = this.tallCover[i] / 100, high = this.tallHeight[i];
    const s = surfaceSpread(bed, wind20 * windAtFlames(fuelModel(code).depth, cover, high * 3.2808), fromUpslope, land.tanSlope[i]);
    // The formula runs away in heavy grass and very strong wind. Fire doesn't outrun the wind at flame height
    // (Andrews, Cruz and Rothermel 2013).
    let ros = Math.min(s.ros, Math.max(bed.r0, s.effectiveWindMph * MPH_TO_FT_PER_MIN)) * FT_PER_MIN_TO_M_PER_S * this.rateIn(code);
    let heat = bed.heatPerArea * 11.357; // BTU/ft^2 to kJ/m^2
    this.lowHeat[at] = heat;
    // Most ground fires are too cool to light the trees: then how fast the treetops could carry it doesn't matter.
    if (this.canopyDensity[i] > 0.015 && ros > 0 && high > this.canopyBase[i] && !(heat * ros < torchingIntensity(Math.max(0.1, this.canopyBase[i]), this.set.leafMoisture))) {
      const running = runningCrownRate(this.bed(0, site), wind20, fromUpslope, land.tanSlope[i]);
      const c = crownFire(ros, heat * ros, running, this.canopyBase[i], high, this.canopyDensity[i], this.set.leafMoisture);
      if (c.kind) {
        this.crown[at] = c.kind;
        this.crownFrom[at] = torchingIntensity(Math.max(0.1, this.canopyBase[i]), this.set.leafMoisture) / (heat * ros);
        ros = c.ros;
        heat = c.intensity / c.ros;
      }
    }
    const a = land.upslope[i] + s.dir;
    this.shape[4 * at] = ros;
    this.shape[4 * at + 1] = s.ecc;
    this.shape[4 * at + 2] = Math.cos(a);
    this.shape[4 * at + 3] = Math.sin(a);
    this.heat[at] = heat;
    this.resid[at] = bed.residenceTime * 60;
  }

  /** How much faster or slower than Rothermel's rate this kind of fuel is set to burn. */
  private rateIn(code: number): number {
    const { spreadRate, grassRate, shrubRate, timberRate } = this.set;
    return spreadRate * (code < 140 ? grassRate : code < 160 ? shrubRate : timberRate);
  }

  /** Spread rate at cell i straight ahead of the wind and slope, m/s. */
  headRate(i: number): number {
    this.work(i);
    return this.shape[4 * (i & AT)];
  }

  /** Light a fire. A tap on a road or roof lights the nearest thing within 30 m that burns. Returns the cell, or -1. */
  ignite(col: number, row: number): number {
    const { n, rows } = this;
    let best = -1, bd = Infinity;
    for (let r = row - 3; r <= row + 3; r++) {
      for (let c = col - 3; c <= col + 3; c++) {
        if (c < 0 || r < 0 || c >= n || r >= rows) continue;
        const i = r * n + c, d = Math.hypot(c - col, r - row);
        if (d < bd && d <= 3 && this.burnable[i] && this.state[i] === UNBURNED) {
          bd = d;
          best = i;
        }
      }
    }
    if (best < 0) return -1;
    this.light(best, this.t, this.headRate(best) * 0.5);
    this.active.push(best);
    this.events.push({ t: this.t, kind: "start", text: "Fire started", col: best % n, row: (best / n) | 0 });
    return best;
  }

  /** How hot cell i burns when fire enters at this rate. The side or back of a fire may stay under the crowns. */
  private burnAt(i: number, rate: number) {
    const at = i & AT, k = this.slot[i], up = this.crown[at] !== SURFACE && rate >= this.crownFrom[at] * this.shape[4 * at];
    if (up !== this.crowned[k] > 0) this.crownCells += up ? 1 : -1;
    this.crowned[k] = up ? this.crown[at] : SURFACE;
    this.intensity[k] = (up ? this.heat[at] : this.lowHeat[at]) * rate; // kJ/m^2 x m/s = kW/m
  }

  private light(i: number, t: number, rate: number) {
    this.work(i);
    this.state[i] = BURNING;
    this.litAt[i] = t;
    const k = (this.slot[i] = this.burnedCells++);
    if (k === this.caught.length) {
      const more = <T extends Float32Array | Int32Array | Uint8Array>(a: T) => {
        const b = new (a.constructor as new (n: number) => T)(2 * k);
        b.set(a);
        return b;
      };
      for (const a of ["caught", "flamesFor", "intensity", "crowned", "kept", "waiting", "path"] as const) (this as unknown as Record<string, unknown>)[a] = more(this[a]);
    }
    this.caught[k] = i;
    this.burnAt(i, rate);
    // Flames last while the front crosses the cell plus the fuel's own burning time.
    this.flamesFor[k] = Math.min(1800, Math.max(45, this.resid[i & AT] + (0.5 * this.cell) / Math.max(rate, 1e-3)));
    const p = (this.path[k] = this.spare.pop() ?? 16 * this.paths++);
    if (p === this.progress.length) {
      const more = new Float32Array(2 * p);
      more.set(this.progress);
      this.progress = more;
    } else this.progress.fill(0, p, p + 16);
    this.flaming.push(i);
    if (this.gaps) this.fresh.push(i);
    const c = i % this.n, r = (i / this.n) | 0, box = this.touched;
    if (c < box.c0) box.c0 = c;
    if (c > box.c1) box.c1 = c;
    if (r < box.r0) box.r0 = r;
    if (r > box.r1) box.r1 = r;
    if (!this.leftMap && (c === 2 || r === 2 || c === this.n - 3 || r === this.rows - 3)) {
      this.leftMap = true;
      this.events.push({ t, kind: "edge", text: "The fire reached the edge of the map. The real one would keep going", col: c, row: r });
    }
  }

  /** Run the fire forward. */
  advance(seconds: number) {
    const end = this.t + seconds;
    while (this.t < end - 1e-6) {
      let fastest = 1e-6;
      for (const i of this.active) {
        this.work(i);
        const ros = this.shape[4 * (i & AT)];
        if (ros > fastest) fastest = ros;
      }
      // Arrival times are exact within a step; it only has to be short enough that fronts don't outrun their neighbours.
      const t1 = Math.min(end, this.nextMinute, this.t + Math.max(1, (3 * this.cell) / fastest));
      this.spread(t1);
      this.t = t1;
      let left = 0;
      for (const i of this.flaming) {
        if (t1 - this.litAt[i] < this.flamesFor[this.slot[i]]) this.flaming[left++] = i;
        else this.state[i] = BURNED;
      }
      this.flaming.length = left;
      if (t1 >= this.nextMinute - 1e-6) {
        this.nextMinute += MINUTE;
        if (this.force && Math.round(t1 / MINUTE) % CREWS_EVERY === 0) this.fight(this.force(t1), CREWS_EVERY / 60);
        if (this.gaps) this.crossRoads();
        if (this.embers) this.throwEmbers();
        this.checkTanks();
        this.checkStructures();
        if (t1 >= this.nextWeather - 1e-6) {
          this.nextWeather += WEATHER_EVERY;
          this.newWeather(WEATHER_EVERY / 3600);
        }
        this.blow();
      }
    }
  }

  private spread(t1: number) {
    const { cell, slot, burnable, state, litAt, shape, step, side1, side2 } = this;
    const t0 = this.t, queue = this.active, still: number[] = [];
    this.round++;
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q], own = slot[i], ways = this.path[own], at4 = 4 * (i & AT);
      const again = this.kept[own] === this.round; // already kept this step: don't list it twice
      this.waiting[own] = 0;
      this.work(i);
      const fresh = litAt[i] >= t0; // caught during this step: its paths start from zero when it caught
      const from = fresh ? litAt[i] : t0;
      const ei = shape[at4 + 1], ai = shape[at4] * (1 - ei), xi = ei * shape[at4 + 2], yi = ei * shape[at4 + 3];
      let open = false;
      for (let k = 0; k < 16; k++) {
        const j = i + step[k];
        if (!burnable[j]) continue;
        const free = state[j] === UNBURNED;
        if (!free && litAt[j] <= t0) continue;
        if (side1[k] && (!burnable[i + side1[k]] || !burnable[i + side2[k]])) continue;
        if (free) open = true;
        if (ai <= 0) continue;
        this.work(j);
        const to = 4 * (j & AT), ej = shape[to + 1];
        const a = ai / (1 - (COS[k] * xi + SIN[k] * yi));
        const z = (shape[to] * (1 - ej)) / (1 - ej * (COS[k] * shape[to + 2] + SIN[k] * shape[to + 3]));
        if (z <= 0) continue;
        const rate = (2 * a * z) / (a + z); // half the way in each cell's fuel
        const len = LEN[k] * cell, p = ways + k;
        const done = fresh ? 0 : this.progress[p];
        const at = from + ((1 - done) * len) / rate;
        if (at > t1) {
          this.progress[p] = done + (rate * (t1 - from)) / len;
          continue;
        }
        if (free) {
          this.light(j, at, rate);
        } else if (at < litAt[j] - 1e-3) {
          // A quicker way in, found within the same step.
          litAt[j] = at;
          this.burnAt(j, rate);
        } else continue;
        if (!this.waiting[slot[j]]) {
          this.waiting[slot[j]] = 1;
          queue.push(j);
        }
      }
      // A cell that can't light a neighbour in all that time has gone out.
      if (open && !again && t1 - litAt[i] < this.set.goesOutAfter * 3600) {
        this.kept[own] = this.round;
        still.push(i);
      }
    }
    for (const i of queue) {
      const own = slot[i];
      if (this.kept[own] === this.round || this.path[own] < 0) continue;
      this.spare.push(this.path[own]);
      this.path[own] = -1;
    }
    this.active = still;
  }

  /** Marks for the walks below: ground outside the fire, and cells along its edge that have been looked at. */
  private outside: Int32Array | null = null;
  private walks = 0;

  /**
   * The fire's outer edges: unburned cells beside burned ones, one list per separate fire, oldest first, each starting at
   * its anchor, the place that has burned longest. Unburned islands inside a fire are left out, as crews leave them.
   * `needs` holds the cells fire could still move into, with the strongest flames against each.
   */
  private edges(): { along: number[]; needs: Map<number, number> }[] {
    const { n, state, step, burnable } = this, { c0, r0, c1, r1 } = this.touched, mark = (this.outside ??= new Int32Array(n * this.rows));
    if (c1 < 0) return [];
    // Flood in from one cell beyond the fire on every side. Nothing burns in the two cells at the map's own edge.
    const out = ++this.walks, left = c0 - 1, right = c1 + 1, top = r0 - 1, bottom = r1 + 1, todo = [top * n + left], rim: number[] = [];
    mark[todo[0]] = out;
    while (todo.length) {
      const i = todo.pop()!, c = i % n, r = (i / n) | 0;
      let beside = false;
      for (let k = 0; k < 8; k++) {
        const j = i + step[k];
        if (state[j] !== UNBURNED) {
          beside = true;
          continue;
        }
        if (k % 2 || mark[j] === out) continue;
        if ((k === 0 && c >= right) || (k === 4 && c <= left) || (k === 2 && r <= top) || (k === 6 && r >= bottom)) continue;
        mark[j] = out;
        todo.push(j);
      }
      if (beside) rim.push(i);
    }
    const needs = new Map<number, number>();
    for (const i of this.active) {
      for (let k = 0; k < 8; k += 2) { // the four against it are enough: fire only slips past a corner when both cells beside it burn
        const j = i + step[k];
        if (mark[j] === out && burnable[j] && state[j] === UNBURNED && this.headRate(j) > 0) needs.set(j, Math.max(needs.get(j) ?? 0, this.intensity[this.slot[i]]));
      }
    }
    const lit = (i: number) => {
      let t = Infinity;
      for (let k = 0; k < 8; k++) if (state[i + step[k]] !== UNBURNED) t = Math.min(t, this.litAt[i + step[k]]);
      return t;
    };
    const age = new Map(rim.map((i) => [i, lit(i)])), seen = new Set<number>(), found: { along: number[]; needs: Map<number, number> }[] = [];
    for (const i of rim.sort((a, b) => age.get(a)! - age.get(b)! || a - b)) {
      if (seen.has(i)) continue;
      const along = [i];
      seen.add(i);
      for (let q = 0; q < along.length; q++) {
        for (let k = 0; k < 8; k++) {
          const j = along[q] + step[k];
          if (!age.has(j) || seen.has(j)) continue;
          seen.add(j);
          along.push(j);
        }
      }
      found.push({ along, needs });
    }
    return found;
  }

  /**
   * Firefighters build line for a while. They anchor at the back of the fire and work up both sides toward the front in one
   * unbroken line, as they're trained to, so the fire can't slip around it. Where the edge is too hot for everyone there,
   * that side waits. Separate fires started by embers come after the main one.
   */
  private fight(force: Force, hours: number) {
    if (!KINDS.some((k) => force[k] > 0)) return;
    const left = { ...NOBODY }, day = this.weather.solar >= 20;
    for (const k of KINDS) left[k] = k === "aircraft" && !day ? 0 : force[k] * hours * this.set.lineSpeed + Math.min(0, this.owed[k]);
    const fires = this.edges(), open = fires.length > 0 && fires[0].needs.size > 0;
    if (!this.crewsSaid && this.active.length) {
      this.crewsSaid = 1;
      this.events.push({ t: this.t, kind: "crew", text: "First crews arrive" });
    } else if (this.crewsSaid === 1 && !open && this.lineCells) {
      this.crewsSaid = 2;
      this.events.push({ t: this.t, kind: "crew", text: "Crews have a line around the fire" });
    }
    const built: number[] = [];
    for (const { along, needs } of open ? fires : []) {
      const walk = ++this.walks, mark = this.outside!, rim = new Set(along), queue = [along[0]];
      mark[along[0]] = walk;
      for (let q = 0; q < queue.length; q++) {
        const i = queue[q], heat = needs.get(i);
        if (heat !== undefined && this.burnable[i]) {
          const kind = (["crews", "engines", "dozers", "aircraft"] as const).find((k) => left[k] > 0 && heat <= TOO_HOT[k] && lineRate(k, this.fuel[i], this.land.tanSlope[i]) > 0);
          if (!kind) continue; // nobody can work here now, so nobody gets past it
          left[kind] -= this.cell / lineRate(kind, this.fuel[i], this.land.tanSlope[i]);
          this.burnable[i] = 0;
          this.line[i] = 1;
          this.lineCells++;
          built.push(KINDS.indexOf(kind), i % this.n, (i / this.n) | 0);
        }
        for (let k = 0; k < 8; k++) {
          const j = i + this.step[k];
          if (mark[j] === walk || !rim.has(j)) continue;
          mark[j] = walk;
          queue.push(j);
        }
      }
    }
    this.owed = left;
    this.shifts.push({ t: this.t, there: { ...force }, day, open, built, stuck: open ? [0, 1, 2, 3].filter((k) => left[KINDS[k]] > 0) : [] });
  }

  /** Where the front came up against a road in the last minute, tall flames may have got over it. */
  private crossRoads() {
    const { gaps, step, state, burnable, cell } = this, came = this.fresh;
    this.fresh = [];
    for (const i of came) {
      if (!step.some((s, k) => k < 8 && gaps![i + s])) continue;
      // The way the fire goes hardest at the road, and what's on the other side.
      this.work(i);
      const at = i & AT, [ros, ecc, east, north] = this.shape.subarray(4 * at, 4 * at + 4);
      let to = -1, wide = 0, hard = HELD, way = 0;
      for (let k = 0; k < 8; k++) {
        let j = i + step[k], w = 0;
        if (!gaps![j]) continue;
        for (let n = 0; n < 6 && gaps![j]; n++, j += step[k]) w = Math.max(w, gaps![j]);
        if (!burnable[j] || state[j] !== UNBURNED) continue;
        const rate = (ros * (1 - ecc)) / (1 - ecc * (COS[k] * east + SIN[k] * north));
        const strength = (this.crown[at] !== SURFACE && rate >= this.crownFrom[at] * ros ? this.heat[at] : this.lowHeat[at]) * rate;
        if (strength > hard) [to, wide, hard, way] = [j, w, strength, k];
      }
      if (to < 0) continue;
      const trees = this.tallCover[i] >= 20 || this.tallCover[i - step[way]] >= 20;
      if (luck(this.seed, GAP, this.place(i)) >= crossingOver(crossing(hard, wide, trees), cell) || state[to] !== UNBURNED || this.headRate(to) <= 0) continue;
      this.light(to, this.t, this.headRate(to) * 0.5);
      this.active.push(to);
      if (this.t - this.saidCross > 3600) {
        this.saidCross = this.t;
        this.events.push({ t: this.t, kind: "road", text: "Fire crossed a road", col: to % this.n, row: (to / this.n) | 0 });
      }
    }
  }

  /** The cells that caught, from the k-th on. */
  caughtFrom(k: number): Int32Array {
    return this.caught.slice(k, this.burnedCells);
  }

  flamingCells(): readonly number[] {
    return this.flaming;
  }

  /**
   * Embers, once a minute. Landing distances follow a lognormal spread, as in Sardoy and others (2008). How many fly and
   * how far a typical one goes are this project's estimate: a hot brush cell throws one that matters every few minutes,
   * a crowning one more, landing about 100 to 300 m ahead in a strong wind, rarely past 1.5 km.
   */
  private throwEmbers() {
    const { n, rows, cell, seed } = this;
    const lit: [number, number][] = [];
    for (const i of this.flaming) {
      const mine = this.slot[i], I = this.intensity[mine], crowned = this.crowned[mine];
      if (I < 2000) continue;
      const age = Math.floor((this.t - this.litAt[i]) / MINUTE), own = this.place(i);
      const many = crowned === CROWNING ? 4 : crowned === TORCHING ? 2.5 : 1;
      if (luck(seed, EMBER, own, age) > Math.min(0.9, this.set.emberRate * many * Math.min(0.25, I / 80000))) continue;
      const [far, side] = bell(luck(seed, EMBER, own, age, 1), luck(seed, EMBER, own, age, 2));
      const flame = flameLength(I, crowned);
      const [speed, toward] = this.openAt(i);
      const dist = Math.min(2500 * Math.max(1, this.set.emberDistance), this.set.emberDistance * (25 + 7 * speed * Math.sqrt(flame)) * Math.exp(0.6 * far));
      if (dist < 3 * cell) continue; // falls in the fire's own flames
      const a = toward + 0.25 * side;
      const c = Math.round((i % n) + (Math.cos(a) * dist) / cell), r = Math.round(((i / n) | 0) - (Math.sin(a) * dist) / cell);
      if (c < 0 || r < 0 || c >= n || r >= rows) continue;
      const j = r * n + c, site = this.site[j];
      const catches = this.weather.rain > 0.1 ? 0 : ignitionProbability(this.dead.fuelC[site], this.dead.m[3 * site]);
      // One that lands stands for a small shower: buildings within a cell of it feel it too.
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc, rr = r + dr;
          const s = cc < 0 || rr < 0 || cc >= n || rr >= rows ? -1 : this.structAt[rr * n + cc];
          if (s >= 0) this.expose(s, this.set.homeEmbers * catches * (dc || dr ? 0.12 : 0.6) * this.weakness(s, "embers"), "embers");
        }
      }
      if (this.state[j] !== UNBURNED || !this.burnable[j]) continue;
      if (luck(seed, EMBER, own, age, 3) < catches * this.set.emberCatch) lit.push([j, dist]);
    }
    for (const [j, dist] of lit) {
      if (this.state[j] !== UNBURNED || this.headRate(j) <= 0) continue;
      this.light(j, this.t, this.headRate(j) * 0.5);
      this.active.push(j);
      this.spots++;
      if (dist > 150 && this.t - this.saidSpot > 900) {
        this.saidSpot = this.t;
        this.events.push({ t: this.t, kind: "spot", text: `Embers started a new fire ${Math.round((dist * 3.281) / 50) * 50} ft ahead`, col: j % n, row: (j / n) | 0 });
      }
    }
  }

  private weakness(s: number, to: "embers" | "flames"): number {
    const b = this.structures[s];
    const { hardenedEmbers, hardenedFlames, clearEdgeEmbers, clearEdgeFlames } = this.set;
    const [hard, clear] = to === "embers" ? [hardenedEmbers, clearEdgeEmbers] : [hardenedFlames, clearEdgeFlames];
    return (b.hardened ? hard : 1) * (b.clearEdge ? clear : 1);
  }

  private expose(s: number, amount: number, why: string) {
    if (this.structState[s] >= ON_FIRE || amount <= 0) return;
    this.exposure[s] += amount;
    if (this.exposure[s] < this.limit[s]) return;
    this.structState[s] = ON_FIRE;
    this.structLitAt[s] = this.t;
    const b = this.structures[s];
    const what = b.kind === "home" ? "A home" : b.kind === "vehicle" ? "A vehicle" : "An outbuilding";
    this.events.push({ t: this.t, kind: "structure", text: `${what} caught fire from ${why}`, col: b.col, row: b.row });
  }

  /** Blocks of the window with flames or a burning building in them or right beside them. Buildings and roads anywhere else
   * needn't be looked at. */
  private busy = new Uint8Array(0);
  private readonly blockOf: Int32Array;
  private findBusy() {
    const { n } = this, wide = Math.ceil(n / BLOCK), tall = Math.ceil(this.rows / BLOCK), busy = this.busy.length ? this.busy.fill(0) : (this.busy = new Uint8Array(wide * tall)), here = new Uint8Array(wide * tall);
    const mark = (i: number) => {
      const b = ((i / n / BLOCK) | 0) * wide + (((i % n) / BLOCK) | 0);
      if (here[b]) return;
      here[b] = 1;
      const c = b % wide, r = (b / wide) | 0;
      for (let y = Math.max(0, r - 1); y <= Math.min(tall - 1, r + 1); y++) for (let x = Math.max(0, c - 1); x <= Math.min(wide - 1, c + 1); x++) busy[y * wide + x] = 1;
    };
    for (const i of this.flaming) mark(i);
    this.structures.forEach((s, k) => this.structState[k] === ON_FIRE && s.cells.forEach(mark));
    return { busy, mark };
  }

  private checkStructures() {
    const hits: [number, number, string][] = [], { busy, mark } = this.findBusy();
    for (let s = 0; s < this.structures.length; s++) {
      const b = this.structures[s];
      if (this.structState[s] >= ON_FIRE) {
        const age = this.t - this.structLitAt[s];
        if (age > this.set.homeBurns * MINUTE) this.structState[s] = LOST;
        // After a few minutes a burning building lights the ground around it.
        if (age >= 5 * MINUTE && age < 6 * MINUTE) {
          const from = this.flaming.length;
          this.lightAround(b.col, b.row, 14);
          for (let k = from; k < this.flaming.length; k++) mark(this.flaming[k]);
        }
        continue;
      }
      // Heat from flames and burning buildings within 30 m, stronger close by. Radiant heat rarely lights a wall from
      // further than that (Cohen 2004).
      let ground = 0, neighbours = 0, last = -1;
      const z = this.near[s];
      if (!busy[this.blockOf[s]]) {
        this.structState[s] = FINE;
        continue;
      }
      for (let k = 0; k < z.cells.length; k++) {
        const j = z.cells[k], o = this.structAt[j];
        if (this.state[j] === BURNING) ground += this.intensity[this.slot[j]] * z.w[k];
        if (o >= 0 && o !== s && o !== last && this.structState[o] === ON_FIRE) {
          neighbours += 1500 * z.w[k];
          last = o;
        }
      }
      const heat = ground + neighbours;
      this.structState[s] = heat > 50 ? THREATENED : FINE;
      if (heat > 0) hits.push([s, (this.weakness(s, "flames") * heat) / this.set.homeHeat, ground >= neighbours ? "flames nearby" : "a burning neighbour"]);
    }
    for (const [s, x, why] of hits) this.expose(s, x, why);
    if (!this.access || Math.round(this.t / MINUTE) % 2) return;
    const before = this.homesCut();
    const { n, rows } = this;
    this.access.cutOff((i) => {
      const c = i % n, r = (i / n) | 0;
      for (let rr = Math.max(0, r - 1); rr <= Math.min(rows - 1, r + 1); rr++) for (let cc = Math.max(0, c - 1); cc <= Math.min(n - 1, c + 1); cc++) {
        const j = rr * n + cc;
        if (this.state[j] === BURNING && this.intensity[this.slot[j]] > TOO_HOT_TO_PASS) return true;
      }
      return false;
    }, this.cutOff, busy);
    for (let s = 0; s < this.cutOff.length; s++) if (this.cutOff[s] && this.cutOffAt[s] === Infinity) this.cutOffAt[s] = this.t;
    const now = this.homesCut();
    if (now >= before + 5) this.events.push({ t: this.t, kind: "road", text: `Fire on the road: ${now} homes have no way out` });
  }

  private homesCut(): number {
    let k = 0;
    this.structures.forEach((b, s) => (k += b.kind === "home" && this.cutOff[s] ? 1 : 0));
    return k;
  }

  private lightAround(col: number, row: number, radius: number) {
    for (const j of this.disc(col, row, radius).cells) {
      if (this.state[j] !== UNBURNED || !this.burnable[j] || this.headRate(j) <= 0) continue;
      this.light(j, this.t, this.headRate(j));
      this.active.push(j);
    }
  }

  /** Tanks in the fire. Most vent a jet of flame; some burst. */
  private checkTanks() {
    this.hazards.forEach((h) => {
      const own = this.place(h.row * this.n + h.col);
      if (h.state === 0) {
        const hot = this.disc(h.col, h.row, 12).cells.some((j) => {
          const o = this.structAt[j];
          return (this.state[j] === BURNING && this.intensity[this.slot[j]] > 300) || (o >= 0 && this.structState[o] === ON_FIRE);
        });
        if (!hot) return;
        h.state = 1;
        h.failsAt = this.t + (h.kind === "propane" ? 240 : 420) + luck(this.seed, TANK, own) * 300;
      } else if (h.state === 1 && this.t >= h.failsAt) {
        h.state = 2;
        const burst = luck(this.seed, TANK, own, 1) < this.set.tankBursts;
        const reach = burst ? (h.kind === "propane" ? 30 : 35) : 12;
        const what = h.kind === "propane" ? "A propane tank" : "A fuel tank";
        this.events.push({ t: this.t, kind: "tank", text: burst ? `${what} burst and threw fire ${Math.round(reach * 3.281)} ft` : `${what} vented burning ${h.kind === "propane" ? "gas" : "fuel"}`, col: h.col, row: h.row });
        this.lightAround(h.col, h.row, reach);
        const seen = new Set<number>();
        for (const j of this.disc(h.col, h.row, reach).cells) {
          const o = this.structAt[j];
          if (o < 0 || seen.has(o)) continue;
          seen.add(o);
          this.expose(o, (burst ? 1.5 : 0.6) * this.weakness(o, "flames"), what.toLowerCase());
        }
      }
    });
  }

  stats(): Stats {
    let homes = 0, homesLost = 0, homesThreatened = 0, fastest = 0, tallest = 0;
    this.structures.forEach((b, s) => {
      if (b.kind !== "home") return;
      homes++;
      if (this.structState[s] >= ON_FIRE) homesLost++;
      else if (this.structState[s] === THREATENED) homesThreatened++;
    });
    for (const i of this.flaming) {
      this.work(i);
      const own = this.slot[i];
      fastest = Math.max(fastest, this.shape[4 * (i & AT)]);
      tallest = Math.max(tallest, flameLength(this.intensity[own], this.crowned[own]));
    }
    const ha = (this.cell * this.cell) / 10000, line = this.lineCells * this.cell;
    const open = this.lineCells ? (this.edges()[0]?.needs.size ?? 0) : 0;
    return {
      t: this.t, burnedHa: this.burnedCells * ha, crownHa: this.crownCells * ha, flamingCells: this.flaming.length, homes, homesLost,
      homesThreatened, homesCutOff: this.homesCut(), spotFires: this.spots, fastest, tallest, leftMap: this.leftMap,
      out: !this.active.length && !this.flaming.length && !this.structState.includes(ON_FIRE) && !this.hazards.some((h) => h.state === 1),
      line, contained: line ? this.lineCells / (this.lineCells + open) : 0,
    };
  }

  /** What fire would do at one spot right now. */
  inspect(col: number, row: number) {
    const i = row * this.n + col, at = i & AT, ros = this.headRate(i), { land } = this;
    const [u, v] = this.windOver(i);
    const bearing = (x: number, y: number) => ((90 - (Math.atan2(y, x) * 180) / Math.PI) % 360 + 360) % 360;
    const site = this.site[i];
    return {
      fuel: this.fuel[i], slope: land.tanSlope[i], tallCover: this.tallCover[i], tallHeight: this.tallHeight[i],
      wind: Math.hypot(u, v), windTowardDeg: bearing(u, v), rate: ros, rateTowardDeg: bearing(this.shape[4 * at + 2], this.shape[4 * at + 3]),
      flame: flameLength(this.heat[at] * ros, this.crown[at]) * (ros > 0 ? 1 : 0), crown: this.crown[at],
      fineMoisture: this.dead.m[3 * site], state: this.state[i], structure: this.structAt[i],
    };
  }

  /** The wind over the whole map right now, bent around the terrain, on the terrain wind's grid: [east, north], m/s. */
  windMap(): Float32Array {
    const { wind } = this.land, out = new Float32Array(2 * wind.m * wind.rows);
    for (let j = 0; j < wind.m * wind.rows; j++) {
      const at = (k: number) => k * wind.step + (wind.step >> 1);
      out.set(this.windOver(at((j / wind.m) | 0) * this.n + at(j % wind.m)), 2 * j);
    }
    return out;
  }

  /** Wind in the open right now, 20 ft up: m/s and map angle it blows toward. */
  windNow() {
    return { speed: this.speed, toward: this.toward };
  }
}
