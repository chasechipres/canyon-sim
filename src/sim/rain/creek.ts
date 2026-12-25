// Rain that doesn't soak in, running off the slopes and down the creeks. Each cell passes its water to the next one down, at
// the speed Manning's formula gives for its depth, slope and roughness: the kinematic wave, solved in the implicit way
// that holds for any time step (Chow, Maidment and Mays 1988, chapter 9). Not a drop is lost or made.
// What it can't show: water backing up behind something, or going round it. Every culvert is taken to be open.
import type { Drains } from "./drains.ts";
import { SHEET_ROUGHNESS, WATER, runoff, wetter, type Wetness } from "./soak.ts";
import { fallen, liftAt, minutes, type Storm } from "./storm.ts";

/** Water that has gathered from this many cells (2 ha) runs in a channel. */
export const CREEK_CELLS = 200;
/** Runoff goes about 100 feet as a thin sheet before it gathers into rills (TR-55, chapter 3): ground fed by this many cells. */
export const RILL_CELLS = 4;
/** A rill is about a metre wide on each 10 m cell, with grass, stones and litter in it. Estimates: they give the 0.3 to 1 m/s NRCS
 * lists for steep grass and woods. */
const RILL_M = 1, RILL_ROUGHNESS = 0.1;
/** Seconds in a step: a short storm's creeks rise and fall in minutes, and a long one's take hours. */
export const stepFor = (s: Storm) => (minutes(s) <= 180 ? 30 : minutes(s) <= 720 ? 60 : 120);
/** Ground is sorted by height into bands this deep, m, for storms that rain more higher up. */
export const BAND_M = 100;

/** Width of a creek, m, from the ground that feeds it, km²: seven times the square root of its flow in a common flood, m³/s,
 * as rivers go. The flow is about 0.05 for a square kilometre here, by the USGS equations in usgs.ts. An estimate. */
export const creekWidth = (km2: number) => Math.min(30, Math.max(0.5, 7 * Math.sqrt(0.06 * km2 ** 0.85)));
/** How rough a steep mountain creek is: Jarrett 1984, for water a foot deep, on the slopes he measured. */
export const creekRoughness = (slope: number) => 0.39 * Math.min(0.04, Math.max(0.002, slope)) ** 0.38;

/** A small pond dug in a creek to hold a flood back: it lets a little out through a pipe, and the rest once it's full. */
export interface Pond {
  /** Place in the drains' list. */
  at: number;
  /** Water it holds, m³, and lets out, m³/s. */
  room: number;
  out: number;
}

export interface Ground {
  drains: Drains;
  /** Cover (soak.ts) of each place in the drains' list. */
  cover: Uint8Array;
  /** Its curve number for ground of average wetness (soak.ts), and its height in bands of BAND_M. */
  number: Uint8Array;
  band: Uint8Array;
}

// Solving x + K x^(5/3) = 1 for each cell and step is the whole cost, so the answers are kept in a table by log2 K.
const LOW = -24, HIGH = 24, PER = 32, SOLVED = new Float32Array((HIGH - LOW) * PER + 2);
for (let k = 0; k < SOLVED.length; k++) {
  const K = 2 ** (LOW + k / PER);
  let x = K > 1 ? K ** -0.6 : 1;
  for (let j = 0; j < 30; j++) x = Math.max(1e-12, x - (x + K * x ** (5 / 3) - 1) / (1 + (5 / 3) * K * x ** (2 / 3)));
  SOLVED[k] = x;
}
export function share(K: number): number {
  if (K <= 0) return 1;
  const at = (Math.log2(K) - LOW) * PER;
  if (at <= 0) return 1;
  const k = Math.min(SOLVED.length - 2, at | 0);
  return SOLVED[k] + (SOLVED[k + 1] - SOLVED[k]) * Math.min(1, at - k);
}

export class Creeks {
  readonly d: Drains;
  /** Seconds since the rain began. */
  t = 0;
  /** Water standing in each cell, m³, and leaving it, m³/s, by place in the drains' list. */
  readonly water: Float32Array;
  readonly flow: Float32Array;
  /** m³/s for each (m² of water across the flow)^(5/3). */
  readonly pull: Float32Array;
  /** Rain that ran off and water that left the map so far, m³. */
  ran = 0;
  left = 0;
  private readonly come: Float32Array;
  /** Curve number and band of each cell as one number, and what each makes run off: only the ones on the map. */
  private readonly kind: Uint16Array;
  private readonly kinds: { kind: number; cn: number; lift: number }[] = [];
  private readonly add = new Float64Array(65536);
  private readonly storm: Storm;
  readonly dt: number;
  private readonly from: number;
  private readonly to: number;
  private readonly ponds: (Pond & { held: number })[];

  /** `part` runs only some of the list: a creek and all that feeds it (drains.ts, upstream). */
  constructor(g: Ground, storm: Storm, wet: Wetness, part?: { from: number; to: number }, ponds: Pond[] = []) {
    const d = (this.d = g.drains), N = d.cell.length;
    this.storm = storm;
    this.ponds = ponds.map((p) => ({ ...p, held: 0 })).sort((a, b) => a.at - b.at);
    this.dt = stepFor(storm);
    // Lakes and rivers keep the rain that falls on them: their level isn't followed.
    this.kind = Uint16Array.from(g.cover, (c, q) => (c === WATER ? 0 : g.number[q] + g.band[q] * 101));
    for (const kind of new Set(this.kind)) if (kind) this.kinds.push({ kind, cn: wetter(kind % 101, wet), lift: liftAt(storm, (Math.floor(kind / 101) + 0.5) * BAND_M) });
    this.water = new Float32Array(N);
    this.flow = new Float32Array(N);
    this.come = new Float32Array(N);
    this.pull = new Float32Array(N);
    this.from = part?.from ?? 0;
    this.to = part?.to ?? N - 1;
    const km2 = (d.size * d.size) / 1e6;
    for (let q = this.from; q <= this.to; q++) {
      const creek = d.area[q] >= CREEK_CELLS, rill = d.area[q] >= RILL_CELLS, w = creek ? creekWidth(d.area[q] * km2) : rill ? RILL_M : d.size;
      this.pull[q] = Math.sqrt(d.slope[q]) / ((creek ? creekRoughness(d.slope[q]) : rill ? RILL_ROUGHNESS : SHEET_ROUGHNESS[g.cover[q]]) * w ** (2 / 3));
    }
  }

  step() {
    const { d, water, flow, come, pull, kind, add, dt } = this, cellArea = d.size * d.size, t1 = this.t + dt, was = fallen(this.storm, this.t), now = fallen(this.storm, t1);
    for (const k of this.kinds) add[k.kind] = ((runoff(now * k.lift, k.cn) - runoff(was * k.lift, k.cn)) / 1000) * cellArea;
    let ran = 0, left = 0, next = 0;
    for (let q = this.from; q <= this.to; q++) {
      const own = add[kind[q]], has = water[q] + come[q] * dt + own;
      come[q] = 0;
      ran += own;
      if (has < 1e-7) {
        water[q] = has;
        flow[q] = 0;
        continue;
      }
      const run = d.run[q], a = has / run, two = Math.cbrt(a), keep = has * share((dt / run) * pull[q] * two * two);
      let out = (has - keep) / dt;
      while (next < this.ponds.length && this.ponds[next].at < q) next++; // a dry cell may have been skipped
      const p = this.ponds[next];
      if (p?.at === q) {
        p.held += out * dt;
        out = Math.min(p.held / dt, p.out);
        out += Math.max(0, p.held / dt - out - p.room / dt);
        p.held -= out * dt;
      }
      water[q] = keep;
      flow[q] = out;
      const to = d.down[q];
      if (to >= 0 && to <= this.to) come[to] += out;
      else left += out * dt;
    }
    this.ran += ran;
    this.left += left;
    this.t = t1;
  }

  /** Water on the ground and in ponds now, m³. */
  get standing(): number {
    let s = this.ponds.reduce((a, p) => a + p.held, 0);
    for (let q = this.from; q <= this.to; q++) s += this.water[q];
    return s;
  }
}
