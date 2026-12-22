// What the simulated fire gives off, minute by minute: heat, smoke and soot over the box of air that smoke3d.ts moves.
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
/** A burning home: heat, kW, smoke, g/s, and flame height above the ground, m (estimates). They are drawn from the ground up, so taller, to clear the roof. */
const HOUSE = { kw: 12000, smoke: 90, tall: 18, drawn: 34 };

export interface Air {
  /** World x and z of the north-west corner, m. */
  x: number;
  z: number;
  cell: number;
  nx: number;
  nz: number;
}
interface Home {
  x: number;
  z: number;
  at: number;
}

export class Source {
  private readonly cells: { x: number; z: number; lit: number; flames: number; glow: number; perM2: number; front: number; tall: number; strong: number }[] = [];
  private readonly cell: number;
  private readonly homes: Home[];

  /** @param centre where building k stands, world x and z */
  constructor(frame: Frame, cell: number, size: number, centre: (k: number) => [number, number] | null) {
    this.cell = cell;
    const { lit, look, box } = frame;
    for (let i = 0; i < lit.length; i++) {
      if (lit[i] >= NEVER) continue;
      const c = i % box.w, r = (i / box.w) | 0;
      const near = (dc: number, dr: number) => (c + dc < 0 || r + dr < 0 || c + dc >= box.w || r + dr >= box.h ? NEVER : lit[(r + dr) * box.w + c + dc]);
      // How fast the front passed here: from how much later it reached one side than the other.
      const across = (a: number, b: number) => (a < NEVER && b < NEVER ? (b - a) / 2 : a < NEVER ? lit[i] - a : b < NEVER ? b - lit[i] : 0) / cell;
      const slow = Math.hypot(across(near(-1, 0), near(1, 0)), across(near(0, -1), near(0, 1)));
      const kw = 100 * (2 ** (look[4 * i] / 25.5) - 1);
      this.cells.push({
        x: (box.c + c + 0.5) * cell - size / 2, z: (box.r + r + 0.5) * cell - size / 2, lit: lit[i], flames: Math.max(20, look[4 * i + 1] * 8), glow: look[4 * i + 2] * 16,
        // The simulation counts from a cell's first flame to its last. A single spot flames for less: take off the time to cross.
        front: Math.max(8, look[4 * i + 1] * 8 - 0.5 * cell * slow),
        perM2: Math.min(PER_M2[1], Math.max(PER_M2[0], kw * slow)), tall: Math.min(45, flameLength(kw, look[4 * i + 3] / 85)), strong: look[4 * i] / 255,
      });
    }
    this.homes = [...frame.structLit].flatMap((at, k) => {
      const p = at < NEVER ? centre(k) : null;
      return p ? [{ x: p[0], z: p[1], at }] : [];
    });
  }

  /** Middle and reach of what has burned by t, m. */
  extent(t: number): { x0: number; x1: number; z0: number; z1: number } {
    const e = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (const c of this.cells) if (c.lit <= t) {
      e.x0 = Math.min(e.x0, c.x); e.x1 = Math.max(e.x1, c.x); e.z0 = Math.min(e.z0, c.z); e.z1 = Math.max(e.z1, c.z);
    }
    return e;
  }

  /** Heat now, kW, and smoke now, g/s, of the whole fire. */
  total(t: number): { kw: number; smoke: number } {
    let kw = 0, smoke = 0;
    for (const c of this.cells) {
      const g = this.gives(c, t);
      kw += g[0];
      smoke += g[1];
    }
    for (const h of this.homes) if (this.home(h, t)) {
      kw += HOUSE.kw;
      smoke += HOUSE.smoke;
    }
    return { kw, smoke };
  }

  private readonly out: [number, number, number] = [0, 0, 0];
  /** One cell's heat, kW, smoke, g/s, and the sooty part of it. Most of the heat comes just after it catches; the rest smoulders. */
  private gives(c: (typeof this.cells)[number], t: number): [number, number, number] {
    const age = t - c.lit, o = this.out;
    o[0] = o[1] = o[2] = 0;
    if (age < 0 || age > c.flames + c.glow) return o;
    const all = c.perM2 * this.cell * this.cell;
    if (age <= c.flames) {
      const kw = ((0.93 * all) / c.flames) * 2 * (1 - age / c.flames);
      o[0] = kw;
      o[1] = (kw / FUEL_KJ) * SMOKE.flames;
      o[2] = o[1] * Math.min(1, 0.25 + c.strong * 0.9);
    }
    if (c.glow > 0) {
      const kw = ((0.07 * all) / c.glow) * 2 * (1 - Math.max(0, age - c.flames) / c.glow);
      o[0] += kw;
      o[1] += (kw / FUEL_KJ) * SMOKE.embers;
    }
    return o;
  }
  private home(h: Home, t: number): boolean {
    return t >= h.at + 200 && t <= h.at + 4200;
  }

  /** For each column of air: warming, K/s, smoke and soot, mg/m3/s, if all of it went into one cell, and flame height in cells. */
  into(a: Air, t: number, out: Float32Array): void {
    out.fill(0);
    const room = a.cell ** 3;
    const add = (x: number, z: number, kw: number, smoke: number, soot: number, tall: number) => {
      const fx = (x - a.x) / a.cell - 0.5, fz = (z - a.z) / a.cell - 0.5, i = Math.floor(fx), j = Math.floor(fz);
      for (let k = 0; k < 4; k++) {
        const c = i + (k & 1), r = j + (k >> 1);
        if (c < 0 || r < 0 || c >= a.nx || r >= a.nz) continue;
        const w = (k & 1 ? fx - i : 1 - fx + i) * (k >> 1 ? fz - j : 1 - fz + j), o = 4 * (r * a.nx + c);
        out[o] += (w * kw * RISES) / (AIR * room);
        out[o + 1] += (w * smoke * 1000) / room;
        out[o + 2] += (w * soot * 1000) / room;
        out[o + 3] = Math.max(out[o + 3], tall / a.cell);
      }
    };
    for (const c of this.cells) {
      const g = this.gives(c, t);
      if (g[0] > 0) add(c.x, c.z, g[0], g[1], g[2], t - c.lit <= c.flames ? Math.max(1.5, c.tall) : 0);
    }
    for (const h of this.homes) if (this.home(h, t)) add(h.x, h.z, HOUSE.kw, HOUSE.smoke, HOUSE.smoke * 0.95, HOUSE.tall);
    // Flames lean into the next cell: give every column the tallest height around it.
    const was = Float32Array.from({ length: a.nx * a.nz }, (_, k) => out[4 * k + 3]);
    was.forEach((v, k) => {
      if (!v) return;
      const c = k % a.nx, r = (k / a.nx) | 0;
      for (let q = 0; q < 9; q++) {
        const i = c + (q % 3) - 1, j = r + ((q / 3) | 0) - 1, o = 4 * (j * a.nx + i) + 3;
        if (i >= 0 && j >= 0 && i < a.nx && j < a.nz) out[o] = Math.max(out[o], v);
      }
    });
  }

  /** For drawing flames, on a grid of `n` cells a side: when each spot caught, and its flame height, strength, flaming
   * time and the height of any burning home. */
  flames(a: { x: number; z: number; cell: number; nx: number; nz: number }, t: number, lit: Float32Array, look: Float32Array): void {
    lit.fill(NEVER);
    look.fill(0);
    const spot = (x: number, z: number) => {
      const c = Math.floor((x - a.x) / a.cell), r = Math.floor((z - a.z) / a.cell);
      return c < 0 || r < 0 || c >= a.nx || r >= a.nz ? -1 : r * a.nx + c;
    };
    for (const c of this.cells) {
      const k = spot(c.x, c.z);
      if (k < 0) continue;
      lit[k] = c.lit;
      look.set([c.tall, c.strong, c.front], 4 * k);
    }
    for (const h of this.homes) {
      const k = this.home(h, t) ? spot(h.x, h.z) : -1;
      if (k >= 0) look[4 * k + 3] = HOUSE.drawn;
    }
  }
}
