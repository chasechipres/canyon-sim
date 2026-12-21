// Wildfire spread over the canyon grid. Each cell carries a Rothermel head fire rate, direction and ellipse
// (rothermel.ts) worked out from its fuel, slope and local wind; fire moves cell to cell along 16 directions
// at the elliptical rate for that direction, so fronts take the familiar egg shape and race up draws.
// On top of surface spread: spotting (embers carried downwind), homes and other structures that ignite from
// nearby flames and embers, and hazards from private map tags such as propane tanks.
//
// Pure TypeScript with no DOM, so it runs in a Web Worker in the app and under node in tests.

import { fuelModel } from "./fuelModels.ts";
import { prepareFuelbed, surfaceSpread, rosAtAngle, type Fuelbed, FT_PER_MIN_TO_M_PER_S, BTU_FT_S_TO_KW_M } from "./rothermel.ts";
import { type Weather, deadMoisture, windAdjustmentFactor, TEN_M_TO_20_FT, ignitionProbability } from "./weather.ts";

export const UNBURNED = 0;
export const BURNING = 1;
export const BURNED = 2;

export interface Structure {
  id: number;
  /** "home" counts toward homes saved or lost; anything else (shed, garage, vehicle) is just fuel. */
  kind: "home" | "outbuilding" | "vehicle";
  /** Grid cells the footprint covers. */
  cells: number[];
  /** Footprint centre, grid units (col, row). */
  col: number;
  row: number;
  /** Ember-resistant vents, Class A roof, enclosed eaves and the like: much lower chance to ignite. */
  hardened: boolean;
}

export interface Hazard {
  kind: "propane" | "fuel-tank";
  col: number;
  row: number;
  /** Radius it throws fire when it fails, m. */
  radius: number;
  label?: string;
}

export interface SimInput {
  n: number;
  /** Cell size, m. */
  cell: number;
  /** Elevation at cell centres, m. Row 0 is the north edge. */
  elev: Float32Array;
  /** Fuel model code per cell (Scott & Burgan numbers). */
  fuel: Uint8Array;
  /** Canopy cover %, per cell. */
  canopyCover: Uint8Array;
  /** Canopy height m, per cell. */
  canopyHeight: Uint8Array;
  structures: Structure[];
  hazards: Hazard[];
  seed?: number;
}

export interface SimEvent {
  t: number;
  kind: "ignition" | "spot" | "structure" | "hazard" | "weather";
  text: string;
  col?: number;
  row?: number;
}

export interface SimStats {
  t: number;
  burnedHa: number;
  burningCells: number;
  homesTotal: number;
  homesLost: number;
  homesThreatened: number;
  spotFires: number;
  headRosMs: number;
  maxFlameM: number;
}

// 16 directions: 8 neighbours plus the knight's moves, so spread angles aren't locked to 45 degrees.
const OFFSETS: [number, number][] = [
  [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1], [0, 1], [1, 1],
  [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2], [1, 2], [2, 1],
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class FireSim {
  readonly n: number;
  readonly cell: number;
  t = 0;
  weather: Weather | null = null;
  readonly events: SimEvent[] = [];
  spotting = true;

  // Static terrain.
  private elev: Float32Array;
  private tanSlope: Float32Array;
  private upslope: Float32Array; // map angle (radians, 0 = east, counter-clockwise) of steepest ascent
  private grad: Float32Array; // dz/dx, dz/dy interleaved
  private tpi: Float32Array; // topographic position, -1 (valley) .. 1 (ridge)
  private waf: Float32Array;
  private canopyCover: Uint8Array;
  private canopyHeight: Uint8Array;

  // Fuel (can change with treatments and tags).
  fuel: Uint8Array;
  private burnable: Uint8Array;

  // Spread parameters for the current weather.
  ros: Float32Array; // head rate, m/s
  private dir: Float32Array; // map angle of head
  private ecc: Float32Array;
  private hpa: Float32Array; // heat per unit area, kJ/m^2
  private resid: Float32Array; // flaming residence time, s
  private flameDur: Float32Array; // s, fixed when the cell catches
  private smolderDur: Float32Array; // s, fixed when the cell catches
  private version = 0;
  private cellVer: Int32Array;
  private beds = new Map<number, Fuelbed>();
  private moisture = { d1: 0.1, d10: 0.1, d100: 0.1, herb: 1, woody: 1 };
  private snow = false;

  // Fire state.
  state: Uint8Array;
  ignTime: Float32Array;
  /** Fireline intensity when the cell caught, kW/m. */
  intensity: Float32Array;
  private active: number[] = [];
  private flaming: number[] = [];

  // Structures and hazards.
  structures: Structure[];
  /** 0 fine, 1 threatened (flames nearby), 2 burning, 3 destroyed. */
  structState: Uint8Array;
  private structIgnT: Float32Array;
  private structZone: { cells: Int32Array; w: Float32Array }[];
  private cellStruct: Int32Array;
  hazards: (Hazard & { state: 0 | 1 | 2; triggerT: number })[];

  private rand: () => number;
  private gust = 1;
  private nextGustT = 0;
  private spots = 0;
  private slowDt = 0;
  private lastSpotNote = -Infinity;
  private wind20 = 0; // m/s at 20 ft
  private windTo = 0; // map angle the wind blows toward

  constructor(input: SimInput) {
    const { n, cell } = input;
    this.n = n;
    this.cell = cell;
    this.elev = input.elev;
    this.fuel = input.fuel.slice();
    this.canopyCover = input.canopyCover;
    this.canopyHeight = input.canopyHeight;
    const N = n * n;
    this.tanSlope = new Float32Array(N);
    this.upslope = new Float32Array(N);
    this.grad = new Float32Array(2 * N);
    this.tpi = new Float32Array(N);
    this.waf = new Float32Array(N);
    this.burnable = new Uint8Array(N);
    this.ros = new Float32Array(N);
    this.dir = new Float32Array(N);
    this.ecc = new Float32Array(N);
    this.hpa = new Float32Array(N);
    this.resid = new Float32Array(N);
    this.cellVer = new Int32Array(N).fill(-1);
    this.flameDur = new Float32Array(N);
    this.smolderDur = new Float32Array(N);
    this.state = new Uint8Array(N);
    this.ignTime = new Float32Array(N).fill(Infinity);
    this.intensity = new Float32Array(N);
    this.rand = mulberry32(input.seed ?? 1);
    this.terrain();
    this.structures = input.structures;
    this.structState = new Uint8Array(this.structures.length);
    this.structIgnT = new Float32Array(this.structures.length).fill(Infinity);
    this.cellStruct = new Int32Array(N).fill(-1);
    this.structZone = this.structures.map((s, k) => {
      for (const c of s.cells) this.cellStruct[c] = k;
      return this.zone(s.col, s.row, 30);
    });
    this.hazards = input.hazards.map((h) => ({ ...h, state: 0, triggerT: Infinity }));
    this.refuel();
  }

  private terrain() {
    const { n, cell, elev } = this;
    const at = (c: number, r: number) => elev[Math.min(n - 1, Math.max(0, r)) * n + Math.min(n - 1, Math.max(0, c))];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const i = r * n + c;
        const dzdx = (at(c + 1, r) - at(c - 1, r)) / (2 * cell);
        const dzdy = (at(c, r - 1) - at(c, r + 1)) / (2 * cell); // row 0 is north
        this.grad[2 * i] = dzdx;
        this.grad[2 * i + 1] = dzdy;
        this.tanSlope[i] = Math.hypot(dzdx, dzdy);
        this.upslope[i] = Math.atan2(dzdy, dzdx);
      }
    }
    // Topographic position: height above the mean of the surrounding ~150 m (summed-area table).
    const R = Math.max(2, Math.round(150 / cell));
    const sat = new Float64Array((n + 1) * (n + 1));
    for (let r = 0; r < n; r++) {
      let row = 0;
      for (let c = 0; c < n; c++) {
        row += elev[r * n + c];
        sat[(r + 1) * (n + 1) + c + 1] = sat[r * (n + 1) + c + 1] + row;
      }
    }
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const r0 = Math.max(0, r - R), r1 = Math.min(n, r + R + 1), c0 = Math.max(0, c - R), c1 = Math.min(n, c + R + 1);
        const sum = sat[r1 * (n + 1) + c1] - sat[r0 * (n + 1) + c1] - sat[r1 * (n + 1) + c0] + sat[r0 * (n + 1) + c0];
        const mean = sum / ((r1 - r0) * (c1 - c0));
        this.tpi[r * n + c] = Math.max(-1, Math.min(1, (elev[r * n + c] - mean) / 40));
      }
    }
  }

  private zone(col: number, row: number, radiusM: number) {
    const { n, cell } = this;
    const R = Math.ceil(radiusM / cell);
    const cells: number[] = [];
    const w: number[] = [];
    for (let dr = -R; dr <= R; dr++) {
      for (let dc = -R; dc <= R; dc++) {
        const c = Math.round(col) + dc, r = Math.round(row) + dr;
        if (c < 0 || r < 0 || c >= n || r >= n) continue;
        const d = Math.hypot(dc, dr) * cell;
        if (d > radiusM) continue;
        cells.push(r * n + c);
        w.push(1 / (1 + (d / 8) ** 2));
      }
    }
    return { cells: Int32Array.from(cells), w: Float32Array.from(w) };
  }

  /** Call after changing `fuel` (treatments, tags). */
  refuel() {
    const N = this.n * this.n;
    for (let i = 0; i < N; i++) {
      const m = fuelModel(this.fuel[i]);
      this.burnable[i] = m.burnable && this.cellStruct[i] < 0 ? 1 : 0;
      this.waf[i] = windAdjustmentFactor(m.depth, this.canopyCover[i] / 100, this.canopyHeight[i] * 3.2808);
    }
    if (this.weather) this.setWeather(this.weather, false);
  }

  /** Wind speed multiplier from the terrain for the current wind (ridges and windward slopes speed it up). */
  terrainWindFactor(i: number): number {
    const along = this.grad[2 * i] * Math.cos(this.windTo) + this.grad[2 * i + 1] * Math.sin(this.windTo);
    const f = 1 + 0.35 * this.tpi[i] + 0.8 * Math.max(-0.5, Math.min(0.5, along));
    return Math.max(0.35, Math.min(1.7, f));
  }

  setWeather(w: Weather, log = true) {
    const prev = this.weather;
    this.weather = { ...w };
    if (log && prev && (Math.abs(prev.windSpeed - w.windSpeed) > 1 || Math.abs(prev.windFromDeg - w.windFromDeg) > 15)) {
      this.events.push({ t: this.t, kind: "weather", text: `Wind now ${Math.round(w.windSpeed * 2.237)} mph from ${compass(w.windFromDeg)}` });
    }
    this.windTo = ((90 - w.windFromDeg - 180) * Math.PI) / 180; // forecast "from" bearing to map angle "toward"
    this.recompute();
  }

  /** Weather or fuel changed: cells work out their spread again the next time the fire needs them. */
  private recompute() {
    const w = this.weather!;
    this.version++;
    this.beds.clear();
    const dead = deadMoisture(w);
    this.moisture = { ...dead, herb: w.liveHerb / 100, woody: w.liveWoody / 100 };
    this.snow = w.snowDepth > 0.02;
    this.wind20 = w.windSpeed * this.gust * TEN_M_TO_20_FT;
  }

  /** Make sure cell i's spread numbers are for the current weather. */
  private ensure(i: number) {
    if (this.cellVer[i] !== this.version) this.computeCell(i);
  }

  private computeCell(i: number) {
    this.cellVer[i] = this.version;
    if (!this.burnable[i] || this.snow) {
      this.ros[i] = 0;
      return;
    }
    const code = this.fuel[i];
    let bed = this.beds.get(code);
    if (!bed) this.beds.set(code, (bed = prepareFuelbed(fuelModel(code), this.moisture)));
    const mid = this.wind20 * this.terrainWindFactor(i) * this.waf[i] * 196.85; // m/s to ft/min
    const sp = surfaceSpread(bed, mid, this.windTo - this.upslope[i], this.tanSlope[i]);
    this.ros[i] = sp.ros * FT_PER_MIN_TO_M_PER_S;
    this.dir[i] = this.upslope[i] + sp.dir;
    this.ecc[i] = sp.ecc;
    this.hpa[i] = bed.heatPerArea * 11.357; // BTU/ft^2 to kJ/m^2
    this.resid[i] = bed.residenceTime * 60;
  }

  /** Head fire spread rate at cell i under the current weather, m/s. */
  rosAt(i: number): number {
    this.ensure(i);
    return this.ros[i];
  }

  ignite(col: number, row: number, kind: SimEvent["kind"] = "ignition"): boolean {
    const { n } = this;
    if (col < 0 || row < 0 || col >= n || row >= n) return false;
    const i = row * n + col;
    if (this.state[i] !== UNBURNED || !this.burnable[i]) {
      // Search a few cells around for something that burns (a tap on a road should still light the verge).
      for (let r = 1; r <= 3; r++) {
        for (let dr = -r; dr <= r; dr++) {
          for (let dc = -r; dc <= r; dc++) {
            const c = col + dc, rr = row + dr;
            if (c < 0 || rr < 0 || c >= n || rr >= n) continue;
            const j = rr * n + c;
            if (this.state[j] === UNBURNED && this.burnable[j]) return this.ignite(c, rr, kind);
          }
        }
      }
      return false;
    }
    this.light(i, this.t, this.rosAt(i) * 0.5);
    if (kind === "ignition") this.events.push({ t: this.t, kind, text: "Fire started", col, row });
    return true;
  }

  private light(i: number, t: number, rateMs: number, queue = true) {
    this.ensure(i);
    this.state[i] = BURNING;
    this.flameDur[i] = Math.min(1800, Math.max(45, this.resid[i] + (0.5 * this.cell) / Math.max(this.ros[i], 1e-3)));
    const m = fuelModel(this.fuel[i]);
    this.smolderDur[i] = m.load100h + m.load10h > 0.05 ? 3600 : 900;
    this.ignTime[i] = t;
    this.intensity[i] = this.hpa[i] * rateMs; // kJ/m^2 * m/s = kW/m
    if (queue) this.active.push(i);
    this.flaming.push(i);
  }

  /**
   * Step length. Arrival times are worked out exactly within a step, so the step only limits how often gusts,
   * embers and buildings update and how far a front can run before its timing gets coarse (about 3 cells).
   */
  maxStep(): number {
    let m = 1e-6;
    for (const i of this.active) if (this.rosAt(i) > m) m = this.ros[i];
    return Math.min(30, (3 * this.cell) / m);
  }

  /** Advance by `dt` seconds (split into stable sub-steps). */
  advance(dt: number) {
    let left = dt;
    while (left > 1e-6) {
      const h = Math.min(left, this.maxStep());
      this.step(h);
      left -= h;
    }
  }

  private step(dt: number) {
    const { n, cell } = this;
    const t1 = this.t + dt;
    this.updateGust(t1);
    // Minimum travel time: a cell catches at the earliest time any burning neighbour's fire could reach it,
    // ignition time + distance / rate in that direction. Cells lit during this step are processed too.
    const queue = this.active;
    const nextActive: number[] = [];
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      this.ensure(i);
      const c = i % n, r = (i / n) | 0;
      let open = false;
      for (let k = 0; k < 16; k++) {
        const [dc, dr] = OFFSETS[k];
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= n || rr >= n) continue;
        const j = rr * n + cc;
        if (!this.burnable[j]) continue;
        // A cell lit earlier in this same step may have a faster route; anything older is settled.
        if (this.state[j] !== UNBURNED && this.ignTime[j] <= this.t) continue;
        // Diagonal and knight moves need both cells they pass between to burn, so a line of road or a
        // cleared break one cell wide stops surface fire.
        if (k !== 0 && k !== 2 && k !== 4 && k !== 6) {
          const sx = Math.sign(dc), sy = Math.sign(dr);
          let a: number, b: number;
          if (Math.abs(dc) === Math.abs(dr)) {
            a = r * n + (c + sx);
            b = (r + sy) * n + c;
          } else if (Math.abs(dc) === 2) {
            a = r * n + (c + sx);
            b = (r + sy) * n + (c + sx);
          } else {
            a = (r + sy) * n + c;
            b = (r + sy) * n + (c + sx);
          }
          if (!this.burnable[a] || !this.burnable[b]) continue;
        }
        this.ensure(j);
        const ang = Math.atan2(-dr, dc);
        const ri = this.ros[i] > 0 ? (this.ros[i] * (1 - this.ecc[i])) / (1 - this.ecc[i] * Math.cos(ang - this.dir[i])) : 0;
        const rj = this.ros[j] > 0 ? (this.ros[j] * (1 - this.ecc[j])) / (1 - this.ecc[j] * Math.cos(ang - this.dir[j])) : 0;
        const rate = Math.sqrt(ri * rj);
        if (rate <= 0) continue;
        open = true;
        const arrive = this.ignTime[i] + (Math.hypot(dc, dr) * cell) / rate;
        if (arrive <= t1) {
          const at = Math.max(arrive, this.ignTime[i]);
          if (this.state[j] === UNBURNED) {
            this.light(j, at, rate, false);
            queue.push(j);
          } else if (at < this.ignTime[j] - 1e-3) {
            this.ignTime[j] = at;
            this.intensity[j] = this.hpa[j] * rate;
            queue.push(j);
          }
        }
      }
      if (open) nextActive.push(i);
    }
    this.active = nextActive;
    this.t = t1;
    this.updateFlaming();
    if (this.spotting) this.spot(dt);
    // Buildings and tanks change on a scale of minutes; check them every 10 s of fire time.
    this.slowDt += dt;
    if (this.slowDt >= 10) {
      this.updateStructures(this.slowDt);
      this.updateHazards();
      this.slowDt = 0;
    }
  }

  private updateGust(t: number) {
    const w = this.weather;
    if (!w || w.windGust <= w.windSpeed + 0.5) return;
    if (t < this.nextGustT) return;
    // Wind wanders between the mean and the gust speed every couple of minutes.
    this.nextGustT = t + 60 + this.rand() * 120;
    const g = 1 + (this.rand() ** 2) * (w.windGust / w.windSpeed - 1);
    if (Math.abs(g - this.gust) > 0.08) {
      this.gust = g;
      this.recompute();
    }
  }

  private updateFlaming() {
    const keep: number[] = [];
    for (const i of this.flaming) {
      if (this.t - this.ignTime[i] < this.flameDur[i]) keep.push(i);
      else this.state[i] = BURNED;
    }
    this.flaming = keep;
  }

  /** Cells currently in flames. */
  flamingCells(): readonly number[] {
    return this.flaming;
  }

  private spot(dt: number) {
    const w = this.weather;
    if (!w) return;
    const { n, cell } = this;
    const u10 = w.windSpeed * this.gust;
    const pig = ignitionProbability(w.tempC, deadMoisture(w).d1 * 100);
    for (const i of this.flaming) {
      const I = this.intensity[i];
      if (I < 2000) continue;
      // Firebrands that survive the flight and are big enough to matter: rare from a single 10 m cell, more
      // from hotter fire (roughly 1 every 16 minutes at 5000 kW/m, a long-flame shrub fire).
      const lambda = (dt / 60) * Math.min(0.25, I / 80000);
      let k = lambda;
      while (k > 0) {
        if (this.rand() > Math.min(1, k)) break;
        k -= 1;
        const flame = 0.0775 * Math.pow(I, 0.46); // m, Byram
        const mean = 25 + 7 * u10 * Math.sqrt(flame);
        const dist = Math.min(1500, mean * Math.exp(0.6 * gauss(this.rand)));
        if (dist < 3 * cell) continue; // lands in the fire's own flames
        const ang = this.windTo + 0.25 * gauss(this.rand);
        const c = Math.round((i % n) + (Math.cos(ang) * dist) / cell);
        const r = Math.round(((i / n) | 0) - (Math.sin(ang) * dist) / cell);
        if (c < 0 || r < 0 || c >= n || r >= n) continue;
        const j = r * n + c;
        const s = this.cellStruct[j];
        if (s >= 0) {
          if (this.structState[s] < 2 && this.rand() < pig * (this.structures[s].hardened ? 0.08 : 0.5)) this.igniteStructure(s, "embers");
          continue;
        }
        if (this.state[j] !== UNBURNED || !this.burnable[j]) continue;
        if (this.rand() < pig * 0.5) {
          this.light(j, this.t, this.rosAt(j) * 0.5);
          this.spots++;
          if (dist > 150 && this.t - this.lastSpotNote > 600) {
            this.lastSpotNote = this.t;
            this.events.push({ t: this.t, kind: "spot", text: `Embers started a spot fire ${Math.round(dist * 3.28)} ft ahead`, col: c, row: r });
          }
        }
      }
    }
  }

  private igniteStructure(s: number, why: string) {
    if (this.structState[s] >= 2) return;
    this.structState[s] = 2;
    this.structIgnT[s] = this.t;
    const st = this.structures[s];
    const what = st.kind === "home" ? "A home" : st.kind === "vehicle" ? "A vehicle" : "An outbuilding";
    this.events.push({ t: this.t, kind: "structure", text: `${what} caught fire (${why})`, col: st.col, row: st.row });
  }

  private updateStructures(dt: number) {
    const { n } = this;
    for (let s = 0; s < this.structures.length; s++) {
      const st = this.structures[s];
      if (this.structState[s] >= 2) {
        const age = this.t - this.structIgnT[s];
        if (this.structState[s] === 2 && age > 75 * 60) this.structState[s] = 3;
        // A burning building lights the ground fuel right around it after a few minutes.
        if (age > 300 && age - dt <= 300) {
          const z = this.zone(st.col, st.row, 12);
          for (const j of z.cells) if (this.state[j] === UNBURNED && this.burnable[j]) this.light(j, this.t, Math.max(this.rosAt(j), 0.02));
        }
        continue;
      }
      // Heat from flames and burning buildings within 30 m.
      const z = this.structZone[s];
      let heat = 0;
      for (let k = 0; k < z.cells.length; k++) {
        const j = z.cells[k];
        if (this.state[j] === BURNING && this.t - this.ignTime[j] < this.flameDur[j]) heat += this.intensity[j] * z.w[k];
        const o = this.cellStruct[j];
        if (o >= 0 && o !== s && this.structState[o] === 2) heat += 600 * z.w[k];
      }
      this.structState[s] = heat > 50 ? 1 : 0;
      if (heat <= 0) continue;
      const vuln = st.hardened ? 0.15 : 1;
      const p = 1 - Math.exp(-(dt / 60) * vuln * (heat / 6000));
      if (this.rand() < p) this.igniteStructure(s, "flames nearby");
    }
    void n;
  }

  private updateHazards() {
    const { n, cell } = this;
    for (const h of this.hazards) {
      if (h.state === 2) continue;
      if (h.state === 0) {
        // Starts heating when flames or a burning building get within ~10 m.
        const z = this.zone(h.col, h.row, 10);
        let hot = false;
        for (const j of z.cells) {
          if (this.state[j] === BURNING && this.intensity[j] > 300) hot = true;
          const o = this.cellStruct[j];
          if (o >= 0 && this.structState[o] === 2) hot = true;
        }
        if (hot) {
          h.state = 1;
          h.triggerT = this.t + (h.kind === "propane" ? 240 : 420) + this.rand() * 300;
        }
        continue;
      }
      if (this.t < h.triggerT) continue;
      h.state = 2;
      const what = h.kind === "propane" ? "A propane tank" : "A fuel tank";
      this.events.push({ t: this.t, kind: "hazard", text: `${what} failed and threw fire ${h.radius} m around`, col: h.col, row: h.row });
      const z = this.zone(h.col, h.row, h.radius);
      for (const j of z.cells) {
        if (this.state[j] === UNBURNED && this.burnable[j]) this.light(j, this.t, Math.max(this.rosAt(j), 0.05));
        const o = this.cellStruct[j];
        if (o >= 0 && this.structState[o] < 2 && this.rand() < (this.structures[o].hardened ? 0.35 : 0.8)) this.igniteStructure(o, `${h.kind === "propane" ? "propane" : "fuel"} tank failure`);
      }
      void n;
      void cell;
    }
  }

  stats(): SimStats {
    let burned = 0;
    for (let i = 0; i < this.state.length; i++) if (this.state[i] !== UNBURNED) burned++;
    let homesTotal = 0, homesLost = 0, threatened = 0;
    this.structures.forEach((s, k) => {
      if (s.kind !== "home") return;
      homesTotal++;
      if (this.structState[k] >= 2) homesLost++;
      else if (this.structState[k] === 1) threatened++;
    });
    let head = 0, maxI = 0;
    for (const i of this.flaming) {
      if (this.rosAt(i) > head) head = this.ros[i];
      if (this.intensity[i] > maxI) maxI = this.intensity[i];
    }
    return {
      t: this.t,
      burnedHa: (burned * this.cell * this.cell) / 10000,
      burningCells: this.flaming.length,
      homesTotal,
      homesLost,
      homesThreatened: threatened,
      spotFires: this.spots,
      headRosMs: head,
      maxFlameM: maxI > 0 ? 0.0775 * Math.pow(maxI, 0.46) : 0,
    };
  }

  /**
   * Per-cell picture for the renderer, RGBA (each channel blends smoothly when filtered):
   * R flames (255 = in flames), G fireline intensity on a log scale, B scorched ground (255 = burned or
   * burning), A embers glowing after the flames pass (fades out as the cell cools).
   */
  paint(out: Uint8Array) {
    const N = this.n * this.n;
    for (let i = 0; i < N; i++) {
      const o = 4 * i;
      if (this.state[i] === UNBURNED) {
        out[o] = out[o + 1] = out[o + 2] = out[o + 3] = 0;
        continue;
      }
      const age = this.t - this.ignTime[i];
      const fd = this.flameDur[i];
      const flaming = age < fd;
      out[o] = flaming ? 255 : 0;
      out[o + 1] = Math.min(255, Math.round(Math.log10(1 + this.intensity[i]) * 60));
      out[o + 2] = flaming ? Math.min(255, Math.round(140 + (115 * age) / fd)) : 255;
      const s = (age - fd) / this.smolderDur[i];
      out[o + 3] = flaming ? 0 : s < 1 ? Math.round(255 * (1 - s) * (1 - s)) : 0;
    }
  }

  // Unused by the sim itself; handy for tests and the inspector.
  rosToward(i: number, angle: number): number {
    if (this.rosAt(i) <= 0) return 0;
    return rosAtAngle({ ros: this.ros[i], dir: this.dir[i], ecc: this.ecc[i], lw: 1, effectiveWindMph: 0, intensity: 0 }, angle - this.dir[i]);
  }

  /** What's going on at one cell, for the inspector. */
  inspect(col: number, row: number) {
    const i = row * this.n + col;
    this.ensure(i);
    const flame = this.ros[i] > 0 ? 0.0775 * Math.pow(this.hpa[i] * this.ros[i], 0.46) : 0;
    return {
      fuel: this.fuel[i],
      slopePct: this.tanSlope[i] * 100,
      upslopeDeg: (((90 - (this.upslope[i] * 180) / Math.PI) % 360) + 360) % 360,
      canopyCover: this.canopyCover[i],
      windFactor: this.terrainWindFactor(i) * this.waf[i],
      headRos: this.ros[i],
      headDirDeg: (((90 - (this.dir[i] * 180) / Math.PI) % 360) + 360) % 360,
      flameM: flame,
      state: this.state[i],
      structure: this.cellStruct[i],
    };
  }

  /** Swap in new fuel mid-fire (a fuel break cut ahead of the front, say). Burned cells stay burned. */
  setFuel(fuel: Uint8Array) {
    this.fuel.set(fuel);
    this.refuel();
  }

  windAt20ft(): { speed: number; toward: number } {
    return { speed: this.wind20, toward: this.windTo };
  }
}

function gauss(rand: () => number): number {
  const u = Math.max(1e-9, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

export function compass(deg: number): string {
  const names = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export { BTU_FT_S_TO_KW_M };
