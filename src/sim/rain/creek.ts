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
/** Seconds in a step. Half as long would make peaks 7% higher, and take twice the work: far less than the rest is off by. */
export const stepFor = (s: Storm) => (minutes(s) <= 720 ? 60 : 150);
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

/** The ground a storm falls on, by place in the drains' list, with no more kept than a run needs: phones have little room. */
export interface Ground {
  /** Next place down, or -1, and cells that feed each place, itself included. */
  down: Int32Array;
  area: Float32Array;
  /** Side of a cell, m. */
  size: number;
  /** Its curve number for ground of average wetness (soak.ts), plus 101 for each BAND_M of height; 0 for open water. */
  kind: Uint16Array;
  /** log2 of how fast it sheds 1 m³, 1/s: K is this times the seconds in a step, and grows as the 2/3 power of what it holds. */
  pull: Float32Array;
}

/** Work that ground out from its drains, the cover (soak.ts) of each place, its curve number and its height, m. */
export function groundOf(d: Drains, cover: Uint8Array, number: Uint8Array, height: (q: number) => number): Ground {
  const km2 = (d.size * d.size) / 1e6, pull = new Float32Array(d.cell.length);
  for (let q = 0; q < pull.length; q++) {
    const creek = d.area[q] >= CREEK_CELLS, rill = d.area[q] >= RILL_CELLS, w = creek ? creekWidth(d.area[q] * km2) : rill ? RILL_M : d.size;
    const rough = creek ? creekRoughness(d.slope[q]) : rill ? RILL_ROUGHNESS : SHEET_ROUGHNESS[cover[q]];
    pull[q] = Math.log2(Math.sqrt(d.slope[q]) / (rough * w ** (2 / 3) * d.run[q] ** (5 / 3)));
  }
  return { down: d.down, area: d.area, size: d.size, pull, kind: Uint16Array.from(cover, (c, q) => (c === WATER ? 0 : number[q] + 101 * Math.floor(height(q) / BAND_M))) };
}

// Solving x + K x^(5/3) = 1 for each cell and step is the whole cost, so the answers are kept in a table by log2 K.
const LOW = -24, HIGH = 24, PER = 32, SOLVED = new Float32Array((HIGH - LOW) * PER + 2);
for (let k = 0; k < SOLVED.length; k++) {
  const K = 2 ** (LOW + k / PER);
  let x = K > 1 ? K ** -0.6 : 1;
  for (let j = 0; j < 30; j++) x = Math.max(1e-12, x - (x + K * x ** (5 / 3) - 1) / (1 + (5 / 3) * K * x ** (2 / 3)));
  SOLVED[k] = x;
}
const MOST = SOLVED.length - 2, ADD = new Float64Array(65536), F = new Float32Array(1), I = new Int32Array(F.buffer);

export class Creeks {
  readonly g: Ground;
  /** Seconds since the rain began, and in a step. */
  t = 0;
  readonly dt: number;
  /** Water standing in each cell, m³, and leaving it, m³/s. */
  readonly water: Float32Array;
  readonly flow: Float32Array;
  /** Rain that ran off and water that left the map so far, m³. */
  ran = 0;
  left = 0;
  /** The curve numbers and heights there are. */
  private readonly kinds: { kind: number; cn: number; lift: number }[] = [];
  private readonly storm: Storm;
  /** First and last place that's run. */
  readonly from: number;
  readonly to: number;
  private readonly ponds: (Pond & { held: number })[];

  /** `part` runs only some of the list: a creek and all that feeds it (drains.ts, upstream). */
  constructor(g: Ground, storm: Storm, wet: Wetness, part?: { from: number; to: number }, ponds: Pond[] = []) {
    this.g = g;
    this.storm = storm;
    this.dt = stepFor(storm);
    this.from = part?.from ?? 0;
    this.to = part?.to ?? g.down.length - 1;
    this.ponds = ponds.map((p) => ({ ...p, held: 0 })).sort((a, b) => a.at - b.at);
    this.water = new Float32Array(this.to - this.from + 1);
    this.flow = new Float32Array(this.water.length);
    for (const kind of new Set(g.kind.subarray(this.from, this.to + 1))) if (kind) this.kinds.push({ kind, cn: wetter(kind % 101, wet), lift: liftAt(storm, (Math.floor(kind / 101) + 0.5) * BAND_M) });
  }
  /** Flow out of a place, m³/s. 0 for one that isn't run. */
  flowAt(q: number): number {
    return this.flow[q - this.from] ?? 0;
  }

  step() {
    const { from, water, flow, storm, dt } = this, n = water.length, t1 = this.t + dt, was = fallen(storm, this.t), now = fallen(storm, t1), cellArea = this.g.size ** 2, faster = Math.log2(dt);
    const down = this.g.down.subarray(from), pull = this.g.pull.subarray(from), kind = this.g.kind.subarray(from);
    ADD.fill(0);
    for (const k of this.kinds) ADD[k.kind] = ((runoff(now * k.lift, k.cn) - runoff(was * k.lift, k.cn)) / 1000) * cellArea;
    let ran = 0, left = 0;
    const p = this.ponds;
    let next = 0, dug = p.length ? p[0].at - from : -1;
    for (let q = 0; q < n; q++) {
      const own = ADD[kind[q]], has = water[q] + own;
      ran += own;
      if (has < 1e-7 && q !== dug) {
        water[q] = has;
        flow[q] = 0;
        continue;
      }
      // log2 K: how much of it could run off in this step. Reading log2 off the number's own bits is right to 0.005.
      F[0] = has;
      const bits = I[0], m = (bits & 0x7fffff) / 0x800000, at = (pull[q] + faster + (2 / 3) * ((bits >> 23) - 127 + m * (1.3465 - 0.3465 * m)) - LOW) * PER;
      const k = at <= 0 ? 0 : at >= MOST ? MOST : at | 0, keep = has * (at <= 0 ? 1 : SOLVED[k] + (SOLVED[k + 1] - SOLVED[k]) * (at >= MOST ? 0 : at - k));
      let gone = has - keep;
      if (q === dug) {
        const pond = p[next];
        pond.held += gone;
        gone = Math.min(pond.held, pond.out * dt);
        gone += Math.max(0, pond.held - gone - pond.room);
        pond.held -= gone;
        dug = ++next < p.length ? p[next].at - from : -1;
      }
      water[q] = keep;
      flow[q] = gone / dt;
      const to = down[q] - from;
      if (to > 0 && to < n) water[to] += gone; // always further along the list, so it goes on this step
      else left += gone;
    }
    this.ran += ran;
    this.left += left;
    this.t = t1;
  }

  /** Water on the ground and in ponds now, m³. */
  get standing(): number {
    return this.ponds.reduce((a, p) => a + p.held, 0) + this.water.reduce((a, w) => a + w, 0);
  }
}
