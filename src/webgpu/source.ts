// What the simulated fire gives off, moment by moment: heat, smoke and soot over the box of air that smoke3d.ts moves.
// Everything comes from the simulation's own frame (when each cell caught, how strongly, for how long). No browser needed.
import { flameLength } from "../sim/crown.ts";
import { NEVER, type Frame } from "../sim/messages.ts";

/** Heat in a kilogram of dry fuel, kJ (8000 Btu/lb, Rothermel 1972). */
const FUEL_KJ = 18600;
/** Fine smoke per kilogram burned, g: with flames, and smouldering (estimates, within the ranges in Andreae 2019). */
const SMOKE = { flames: 9, embers: 14 };
/** Share of the heat that goes up in the air rather than away as light (estimate; 0.6 to 0.8 is usual). */
const RISES = 0.7;
/** Warmth of a cubic metre of air at about 2 km above sea level, kJ/K. */
const AIR = 0.98;
/** Heat per burned area, kJ/m2: kept between a thin grass fire and a heavy forest fire. */
const PER_M2 = [1500, 40000];
/** A burning home: heat, kW, smoke, g/s, and flames above its roof, m (estimates). */
const HOUSE = { kw: 12000, smoke: 60, tall: 16 };
/** It burns from about when its roof is alight until it has fallen in, seconds after it caught, as the app draws it. */
const HOUSE_BURNS = [200, 4200];

/** A square of ground: world x and z of its north-west corner, m, the side of a cell, and how many. */
export interface Air {
  x: number;
  z: number;
  cell: number;
  nx: number;
  nz: number;
}
/** A building, by its place in the simulation's list: world x and z, roof height above the ground and reach, m. */
export interface Home {
  x: number;
  z: number;
  roof: number;
  wide: number;
}
/** Where the fire window is: its middle in the world, its size and the side of a fire cell, m. */
export interface Where {
  x: number;
  z: number;
  wide: number;
  tall: number;
  cell: number;
}

/** The frame's strength, 0 to 255, as kW per metre of front; and flame length, m, by strength and by how much of the crown burns. */
const KW = Float32Array.from({ length: 256 }, (_, v) => 100 * (2 ** (v / 25.5) - 1));
const TALL = Float32Array.from({ length: 1024 }, (_, v) => Math.min(45, flameLength(KW[v >> 2], v & 3)));

const FIELDS = ["x", "z", "lit", "flaming", "glow", "front", "perM2", "tall", "strong", "cold"] as const;

export class Source {
  /** How far the fire had got when this last heard. */
  t = 0;
  readonly run: number;
  readonly at: Where;
  private readonly cell: number;
  /** How many cells have burned, and one number for each, in the order they caught, with room for more. */
  private n = 0;
  private x = new Float32Array(1024);
  private z = new Float32Array(1024);
  private lit = new Float32Array(1024);
  /** Seconds with flames, seconds of glowing after, and how long one spot flames. */
  private flaming = new Float32Array(1024);
  private glow = new Float32Array(1024);
  private front = new Float32Array(1024);
  private perM2 = new Float32Array(1024);
  private tall = new Float32Array(1024);
  private strong = new Float32Array(1024);
  /** By when this one and all that caught before it are cold: old ground needn't be looked at again. */
  private cold = new Float32Array(1024);
  /** Which of them each cell of the window is, plus one. */
  private readonly place: Int32Array;
  /** The ones that are new or changed since whoever draws the flames last looked. */
  private changed: number[] = [];
  private homes: (Home & { at: number })[] = [];

  constructor(frame: Frame, at: Where, home: (k: number) => Home | null) {
    this.at = at;
    this.cell = at.cell;
    this.run = frame.run;
    this.place = new Int32Array(frame.n * frame.rows);
    this.extend(frame, home);
  }
  /** When the first of it caught. */
  get began(): number {
    return this.n ? this.lit[0] : 0;
  }

  /** The same fire has run on. */
  extend(frame: Frame, home: (k: number) => Home | null) {
    const { at, cell, place } = this, { lit, look, order, n: wide } = frame, from = this.n;
    this.t = frame.t;
    this.n = frame.count;
    if (this.n > this.x.length) for (const f of FIELDS) {
      const more = new Float32Array(Math.max(2 * this.x.length, this.n));
      more.set(this[f]);
      this[f] = more;
    }
    for (let k = from; k < this.n; k++) {
      const i = order[k];
      place[i] = k + 1;
      this.x[k] = at.x + ((i % wide) + 0.5) * cell - at.wide / 2;
      this.z[k] = at.z + (((i / wide) | 0) + 0.5) * cell - at.tall / 2;
      this.lit[k] = lit[i];
      this.flaming[k] = Math.max(20, look[4 * i + 1] * 8);
      this.glow[k] = look[4 * i + 2] * 16;
      this.tall[k] = TALL[4 * look[4 * i] + Math.min(3, Math.round(look[4 * i + 3] / 85))];
      this.strong[k] = look[4 * i] / 255;
      this.cold[k] = Math.max(k ? this.cold[k - 1] : 0, this.lit[k] + this.flaming[k] + this.glow[k]);
    }
    for (let k = from; k < this.n; k++) {
      const i = order[k];
      this.pass(frame, i, k);
      // The front's speed over a cell that burned before shows in when this one caught.
      for (const j of [i - 1, i + 1, i - wide, i + wide]) if (place[j] && place[j] <= from) this.pass(frame, j, place[j] - 1);
    }
    this.homes = [];
    frame.structLit.forEach((t, k) => {
      const h = t < NEVER ? home(k) : null;
      if (h) this.homes.push({ ...h, at: t });
    });
  }
  /** How fast the front passed a cell: from how much later it reached one side than the other. */
  private pass({ lit, look, n: wide }: Frame, i: number, k: number) {
    const { cell } = this, here = lit[i];
    const across = (a: number, b: number) => (a < NEVER && b < NEVER ? (b - a) / 2 : a < NEVER ? here - a : b < NEVER ? b - here : 0) / cell;
    const dx = across(lit[i - 1], lit[i + 1]), dz = across(lit[i - wide], lit[i + wide]), slow = Math.sqrt(dx * dx + dz * dz); // a window's outermost cells never burn
    // The simulation counts from a cell's first flame to its last. One spot flames for less: take off the time to cross.
    this.front[k] = Math.max(8, look[4 * i + 1] * 8 - 0.5 * cell * slow);
    this.perM2[k] = Math.min(PER_M2[1], Math.max(PER_M2[0], KW[look[4 * i]] * slow));
    this.changed.push(k);
  }

  /** The first that may still be warm at t. */
  private warm(t: number): number {
    let a = 0, b = this.n;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (this.cold[mid] < t) a = mid + 1;
      else b = mid;
    }
    return a;
  }

  /** How far what's flaming at t reaches, m, or null if nothing is. */
  extent(t: number): { x0: number; x1: number; z0: number; z1: number } | null {
    const e = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    const add = (x: number, z: number) => {
      e.x0 = Math.min(e.x0, x); e.x1 = Math.max(e.x1, x); e.z0 = Math.min(e.z0, z); e.z1 = Math.max(e.z1, z);
    };
    for (let k = this.warm(t); k < this.n && this.lit[k] <= t; k++) if (t - this.lit[k] < this.flaming[k]) add(this.x[k], this.z[k]);
    for (const h of this.homes) if (burns(h, t)) add(h.x, h.z);
    return e.x1 >= e.x0 ? e : null;
  }

  /** Heat now, kW, and smoke now, g/s, of the whole fire. */
  total(t: number): { kw: number; smoke: number } {
    let kw = 0, smoke = 0;
    for (let k = this.warm(t); k < this.n && this.lit[k] <= t; k++) {
      const g = this.gives(k, t);
      kw += g[0];
      smoke += g[1];
    }
    for (const h of this.homes) if (burns(h, t)) {
      kw += HOUSE.kw;
      smoke += HOUSE.smoke;
    }
    return { kw, smoke };
  }

  private readonly out: [number, number, number] = [0, 0, 0];
  /** One cell's heat, kW, smoke, g/s, and the sooty part of it. Most of the heat comes just after it catches; the rest smoulders. */
  private gives(k: number, t: number): [number, number, number] {
    const age = t - this.lit[k], o = this.out, flames = this.flaming[k], glow = this.glow[k];
    o[0] = o[1] = o[2] = 0;
    if (age < 0 || age > flames + glow) return o;
    const all = this.perM2[k] * this.cell * this.cell;
    if (age <= flames) {
      const kw = ((0.93 * all) / flames) * 2 * (1 - age / flames);
      o[0] = kw;
      o[1] = (kw / FUEL_KJ) * SMOKE.flames;
      o[2] = o[1] * Math.min(1, 0.25 + this.strong[k] * 0.9);
    }
    if (glow > 0) {
      const kw = ((0.07 * all) / glow) * 2 * (1 - Math.max(0, age - flames) / glow);
      o[0] += kw;
      o[1] += (kw / FUEL_KJ) * SMOKE.embers;
    }
    return o;
  }

  /** For each column of air: warming, K/s, smoke and soot, mg/m3/s, if all of it went into one cell, and the tallest
   * flames in it or beside it, in cells. */
  into(a: Air, t: number, out: Float32Array): void {
    out.fill(0);
    const room = a.cell ** 3, high = new Float32Array(a.nx * a.nz);
    const add = (x: number, z: number, kw: number, smoke: number, soot: number, tall: number) => {
      const fx = (x - a.x) / a.cell - 0.5, fz = (z - a.z) / a.cell - 0.5, i = Math.floor(fx), j = Math.floor(fz);
      for (let k = 0; k < 4; k++) {
        const c = i + (k & 1), r = j + (k >> 1);
        if (c < 0 || r < 0 || c >= a.nx || r >= a.nz) continue;
        const w = (k & 1 ? fx - i : 1 - fx + i) * (k >> 1 ? fz - j : 1 - fz + j), at = r * a.nx + c, o = 4 * at;
        out[o] += (w * kw * RISES) / (AIR * room);
        out[o + 1] += (w * smoke * 1000) / room;
        out[o + 2] += (w * soot * 1000) / room;
        high[at] = Math.max(high[at], tall / a.cell);
      }
    };
    for (let k = this.warm(t); k < this.n && this.lit[k] <= t; k++) {
      const g = this.gives(k, t);
      if (g[0] > 0) add(this.x[k], this.z[k], g[0], g[1], g[2], t - this.lit[k] <= this.flaming[k] ? Math.max(1.5, this.tall[k]) : 0);
    }
    for (const h of this.homes) if (burns(h, t)) add(h.x, h.z, HOUSE.kw, HOUSE.smoke, HOUSE.smoke * 0.95, h.roof + HOUSE.tall * 1.5);
    high.forEach((v, k) => {
      if (!v) return;
      const c = k % a.nx, r = (k / a.nx) | 0;
      for (let q = 0; q < 9; q++) {
        const i = c + (q % 3) - 1, j = r + ((q / 3) | 0) - 1, o = 4 * (j * a.nx + i) + 3;
        if (i >= 0 && j >= 0 && i < a.nx && j < a.nz) out[o] = Math.max(out[o], v);
      }
    });
  }

  /** For drawing flames, each burned cell of `a` that's new or changed since this was last asked, or every one: which it is
   * of a's cells, when it caught, flame height, m, strength, and how long a spot flames. */
  flames(a: Air, every: boolean, tell: (i: number, lit: number, tall: number, strong: number, front: number) => void): void {
    const { changed } = this, count = every ? this.n : changed.length;
    for (let q = 0; q < count; q++) {
      const k = every ? q : changed[q], c = Math.floor((this.x[k] - a.x) / a.cell), r = Math.floor((this.z[k] - a.z) / a.cell);
      if (c >= 0 && r >= 0 && c < a.nx && r < a.nz) tell(r * a.nx + c, this.lit[k], this.tall[k], this.strong[k], this.front[k]);
    }
    this.changed = [];
  }

  /** Homes burning at t, for each fire cell of `a` they stand on: height of the roof and of the flames above it, m. */
  roofs(a: Air, t: number, out: Float32Array): number {
    out.fill(0);
    let count = 0;
    for (const h of this.homes) {
      if (!burns(h, t)) continue;
      count++;
      const reach = Math.max(1.1 * a.cell, h.wide + 0.35 * a.cell), grow = Math.min(1, (t - h.at - HOUSE_BURNS[0]) / 120, (h.at + HOUSE_BURNS[1] - t) / 900);
      const far = reach + a.cell, first = (v: number) => Math.floor((v - far) / a.cell), last = (v: number) => Math.floor((v + far) / a.cell);
      for (let r = first(h.z - a.z); r <= last(h.z - a.z); r++) for (let c = first(h.x - a.x); c <= last(h.x - a.x); c++) {
        if (c < 0 || r < 0 || c >= a.nx || r >= a.nz) continue;
        const d = Math.hypot(a.x + (c + 0.5) * a.cell - h.x, a.z + (r + 0.5) * a.cell - h.z) / reach, o = 4 * (r * a.nx + c);
        out[o] = Math.max(out[o], h.roof); // a cell further than the flames, so they don't slide down to the ground at the edges
        if (d >= 1) continue;
        out[o + 1] = Math.max(out[o + 1], HOUSE.tall * (0.5 + 0.5 * Math.max(0, grow)) * Math.min(1, 3.5 * (1 - d)));
      }
    }
    return count;
  }
}

const burns = (h: { at: number }, t: number) => t >= h.at + HOUSE_BURNS[0] && t <= h.at + HOUSE_BURNS[1];
