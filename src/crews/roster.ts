// Where each engine, crew, bulldozer and aircraft is, for showing them at work. The simulation says how many of each are
// there and which stretch of line each kind built, five minutes at a time. This shares those stretches out among them and
// fills in the rest: who does which bit, the drive in, walking between stretches, flights and where water comes from. Those
// are guesses, for show. Nothing here reaches the fire. It only looks back: people are seen at a stretch in the few minutes
// after the simulation built it, so any moment looks the same however you came to it.
import { KINDS, type Force, type Shift } from "../sim/response.ts";
import { Flight, type Air } from "./flight.ts";
import type { Roads, Spot } from "./roads.ts";

export type Craft = "engine" | "crew" | "dozer" | "helicopter" | "tanker";
export const CRAFT: Record<Craft, { one: string; many: string }> = {
  engine: { one: "Engine", many: "Engines" }, crew: { one: "Hand crew", many: "Hand crews" }, dozer: { one: "Bulldozer", many: "Bulldozers" },
  helicopter: { one: "Helicopter", many: "Helicopters" }, tanker: { one: "Airtanker", many: "Airtankers" },
};
/** By place in KINDS. */
const GROUND: Craft[] = ["engine", "crew", "dozer"];
export const flies = (c: Craft) => c === "helicopter" || c === "tanker";

/** What this needs to know of the land and the fire. */
export interface Land {
  /** Side of a fire cell, m. */
  cell: number;
  /** Middle of a cell in the world, x and z. */
  at(col: number, row: number): Spot;
  /** When a spot caught fire, s; huge if it hasn't. */
  litAt(x: number, z: number): number;
  height(x: number, z: number): number;
  /** Whether a building stands there. */
  built(x: number, z: number): boolean;
  /** The smoothed-out ground that flights are measured from. */
  calm(x: number, z: number): number;
  roads: Roads;
  /** Where helicopters fill up, with the water's height, if there's water on the map near enough. */
  water: { x: number; z: number; y: number } | null;
  /** Where the fire started. */
  start: Spot;
}

export interface Unit {
  craft: Craft;
  name: string;
  /** From when to when it's here, s. */
  from: number;
  until: number;
  /** Where people and engines have been: when, x, z, and metres gone since they came. Straight between. */
  way: { t: number; x: number; z: number; gone: number }[];
  flight: Flight | null;
  /** What it's doing, from when on. */
  doing: { t: number; text: string }[];
  /** Line it has built or held, m, by when. */
  built: { t: number; m: number }[];
  /** Loads dropped: when it begins and ends. */
  drops: { t: number; end: number }[];
  /** Times it has a full tank: from filling up to the drop. */
  full: { from: number; to: number }[];
  /** When it can take on something else. */
  free: number;
}
/** One piece of finished line, to draw on the ground. */
export interface Bit {
  t: number;
  /** Whose work it is. */
  by: Craft;
  a: Spot;
  b: Spot;
}

/** Seconds the simulation's stretches of work cover. */
export const SHIFT = 300;
/** Metres of the drive in that are shown. */
const DRIVE = 1500;
/** Metres a second over rough ground, and how close to flames people wait. All of these are estimates. */
const PACE: Record<"engine" | "crew" | "dozer", number> = { engine: 5, crew: 1.4, dozer: 2.2 }, CLEAR = 150;
/** Metres a second. */
export const SPEED = { helicopter: 42, tanker: 66 };
/** Metres above the ground at a drop. */
const LOW = { helicopter: 42, tanker: 60 };
/** Cells one helicopter load covers, at most. */
const BUCKET = 3;
/** Seconds of travel people avoid, and how long work there waits before they go anyway. */
const FAR = 120, PATIENCE = 1200;
/** Seconds an airtanker takes to land, load and come back. */
const RELOAD = 1500;
const NEVER = Infinity;

const dist = (a: Spot, b: Spot) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** The last entry at or before t. */
export function latest<T extends { t: number }>(list: readonly T[], t: number): T | undefined {
  let a = 0, b = list.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (list[m].t <= t) a = m + 1;
    else b = m;
  }
  return list[a - 1];
}

/** Cells in the order they were built, cut into unbroken stretches. */
export function stretches(cells: [number, number][]): [number, number][][] {
  const out: [number, number][][] = [];
  for (const c of cells) {
    // Line grows on both sides of the fire at once, so the next cell may carry on an earlier stretch.
    const on = out.find((s) => Math.max(Math.abs(s[s.length - 1][0] - c[0]), Math.abs(s[s.length - 1][1] - c[1])) <= 2);
    if (on) on.push(c);
    else out.push([c]);
  }
  return out;
}

export class Roster {
  readonly units: Unit[] = [];
  readonly bits: Bit[] = [];
  /** Loads falling: where from and to. */
  readonly falls: { t: number; end: number; a: Spot; b: Spot; craft: Craft }[] = [];
  private readonly land: Land;
  /** Those here now, by kind. */
  private readonly here: (Unit | null)[][] = KINDS.map(() => []);
  private seen = 0;
  private readonly lined = new Map<string, Spot>();
  private middle: Spot;
  private count = 0;
  private waiting: [number, number][][] = [];

  constructor(land: Land) {
    this.land = land;
    this.middle = land.start;
  }

  /** Take in what the simulation has worked out since last time. */
  hear(shifts: readonly Shift[]) {
    for (; this.seen < shifts.length; this.seen++) this.work(shifts[this.seen]);
  }

  private work(s: Shift) {
    const cells = KINDS.map((): [number, number][] => []);
    for (let k = 0; k < s.built.length; k += 3) cells[s.built[k]].push([s.built[k + 1], s.built[k + 2]]);
    for (const [c, r] of cells.flat()) {
      const [x, z] = this.land.at(c, r);
      this.count++;
      this.middle = [this.middle[0] + (x - this.middle[0]) / this.count, this.middle[1] + (z - this.middle[1]) / this.count];
    }
    KINDS.forEach((kind, k) => {
      this.muster(s, kind, k);
      if (kind === "aircraft") this.fly(s, cells[k]);
      else this.build(s, k, cells[k]);
    });
  }

  /** Bring in whoever has come since, and send home whoever has gone. */
  private muster(s: Shift, kind: keyof Force, k: number) {
    const here = this.here[k], many = Math.ceil(s.there[kind] - 1e-6);
    for (let i = 0; i < Math.max(many, here.length); i++) {
      const u = here[i];
      if (i < many && !u) {
        const craft: Craft = kind === "aircraft" ? (i % 3 === 1 ? "tanker" : "helicopter") : GROUND[k];
        const no = kind === "aircraft" ? (craft === "tanker" ? (i + 2) / 3 : i - Math.floor((i + 1) / 3) + 1) : i + 1;
        here[i] = { craft, name: `${CRAFT[craft].one} ${no}`, from: s.t, until: NEVER, way: [], flight: flies(craft) ? new Flight() : null, doing: [], built: [{ t: s.t, m: 0 }], drops: [], full: [], free: s.t };
        this.units.push(here[i]!);
        if (!flies(craft)) this.driveIn(here[i]!, s.t, i);
      } else if (i >= many && u) {
        u.until = s.t;
        if (u.flight) this.leave(u, Math.max(s.t, u.free));
        here[i] = null;
      }
    }
    here.length = many;
  }

  private say(u: Unit, t: number, text: string) {
    while (u.doing.length && u.doing[u.doing.length - 1].t >= t) u.doing.pop();
    if (u.doing[u.doing.length - 1]?.text !== text) u.doing.push({ t, text });
  }

  // ---------------------------------------------------------------- on the ground
  private step(u: Unit, t: number, [x, z]: Spot) {
    const w = u.way[u.way.length - 1];
    u.way.push({ t: Math.max(t, w ? w.t + 0.001 : t), x, z, gone: w ? w.gone + Math.hypot(x - w.x, z - w.z) : 0 });
  }
  private along(u: Unit, t: number, took: number, way: Spot[]) {
    const legs = way.slice(1).map((p, i) => dist(way[i], p)), all = legs.reduce((a, b) => a + b, 0) || 1;
    let gone = 0;
    legs.forEach((d, i) => this.step(u, t + (took * (gone += d)) / all, way[i + 1]));
  }
  private where(u: Unit): Spot {
    const w = u.way[u.way.length - 1];
    return [w.x, w.z];
  }
  private safe(t: number, room = CLEAR) {
    return ([x, z]: Spot) => {
      for (let a = 0; a < 8; a++) for (const r of [0, room / 2, room]) if (this.land.litAt(x + r * Math.cos((a * Math.PI) / 4), z + r * Math.sin((a * Math.PI) / 4)) <= t) return false;
      return true;
    };
  }
  /** Come in by road and wait there, each a few metres behind the one before. */
  private driveIn(u: Unit, t: number, i: number) {
    const { roads } = this.land, k = roads.near(this.middle, this.safe(t));
    let way: Spot[] = k < 0 ? [[this.middle[0] + 400, this.middle[1] + 400]] : roads.wayIn(k, DRIVE);
    const back = 14 * (i % 12);
    for (let left = back; way.length > 2 && left > 0; ) {
      const d = dist(way[way.length - 1], way[way.length - 2]);
      if (d > left) break;
      way = way.slice(0, -1);
      left -= d;
    }
    this.step(u, t, way[0]);
    this.along(u, t, 0.8 * SHIFT, way.length > 1 ? way : [way[0], way[0]]);
    this.say(u, t, u.craft === "crew" ? "Riding in" : "Driving in");
    this.say(u, t + 0.8 * SHIFT, "Waiting on the road");
  }

  /** Stretches of line nobody has been seen at yet, by kind. */
  private readonly owed: { t: number; run: [number, number][] }[][] = KINDS.map(() => []);
  /** The line itself appears when the simulation has it. The people get there when they can: each takes what's near, and goes
   * round to the far side of the fire once that has waited a while. */
  private build(s: Shift, k: number, cells: [number, number][]) {
    const here = this.here[k].filter((u): u is Unit => !!u), { land } = this, owed = this.owed[k];
    cells.forEach((c, i) => this.draw(s.t + (SHIFT * i) / cells.length, GROUND[k], c));
    if (!here.length) return;
    const most = Math.max(1, Math.ceil(cells.length / here.length));
    for (const run of stretches(cells)) for (let i = 0; i < run.length; i += most) owed.push({ t: s.t, run: run.slice(i, i + most) });
    const free = new Map(here.map((u) => [u, Math.max(s.t, u.way[u.way.length - 1].t)]));
    while (free.size) {
      const [u, t] = [...free].reduce((a, b) => (b[1] < a[1] ? b : a)), at = this.where(u), pace = PACE[u.craft as keyof typeof PACE];
      if (t >= s.t + SHIFT || !owed.length) {
        free.delete(u);
        if (t < s.t + SHIFT) this.idle(u, s, k, t);
        continue;
      }
      const need = (o: { run: [number, number][] }) => Math.min(dist(at, land.at(...o.run[0])), dist(at, land.at(...o.run[o.run.length - 1]))) / pace;
      let job = owed.reduce((a, b) => (need(b) < need(a) ? b : a));
      if (need(job) > FAR && s.t - owed[0].t < PATIENCE && u.built.length > 1) {
        free.delete(u);
        this.idle(u, s, k, t);
        continue;
      }
      if (need(job) > FAR) job = owed[0];
      owed.splice(owed.indexOf(job), 1);
      const line = job.run.map(([c, r]) => land.at(c, r));
      if (dist(at, line[line.length - 1]) < dist(at, line[0])) line.reverse();
      const to = this.round(at, line[0], s.t), far = to.slice(1).reduce((a, p, i) => a + dist(to[i], p), 0), travel = far / pace, work = Math.min(240, 60 * line.length);
      if (far > 40) this.say(u, t, u.craft === "crew" ? "Walking to the line" : "Driving to the line");
      this.step(u, t, at);
      this.along(u, t, travel, to);
      this.say(u, t + (far > 40 ? travel : 0), "Building line");
      const m0 = u.built[u.built.length - 1].m;
      line.forEach((p, i) => {
        const done = t + travel + (work * (i + 1)) / line.length;
        this.step(u, done, p);
        u.built.push({ t: done, m: m0 + (i + 1) * land.cell });
      });
      free.set(u, t + travel + work);
    }
  }
  private idle(u: Unit, s: Shift, k: number, t: number) {
    const at = this.where(u), worked = u.built.length > 1;
    // Flames have come to where they waited: back to a road that's clear. A finished line is as safe as it gets.
    if (!worked && !this.safe(s.t, 60)(at)) {
      const j = this.land.roads.near(at, this.safe(s.t));
      if (j >= 0) {
        this.say(u, t, "Falling back");
        this.step(u, t, at);
        this.along(u, t, SHIFT - 20, this.round(at, this.land.roads.at[j], s.t));
        this.say(u, t + SHIFT - 20, "Waiting on the road");
      }
      return;
    }
    if (!s.open) this.say(u, t, worked ? "Holding the line" : "Standing by: the line is finished");
    else if (s.stuck.includes(k)) this.say(u, t, "Waiting: too hot or steep to work");
    else this.say(u, t, worked ? "Holding the line" : "Waiting on the road");
  }

  /** A way from a to b that goes round buildings and what has burned, or straight if there's none. */
  private round(a: Spot, b: Spot, t: number): Spot[] {
    const { litAt } = this.land, far = dist(a, b), burned = (x: number, z: number) => litAt(x, z) <= t || this.land.built(x, z);
    let clear = true;
    for (let d = 6; d < far - 6 && clear; d += 6) clear = !burned(a[0] + ((b[0] - a[0]) * d) / far, a[1] + ((b[1] - a[1]) * d) / far);
    if (clear) return [a, b];
    const g = Math.max(12, far / 50), room = 25, w = Math.ceil(Math.abs(b[0] - a[0]) / g) + 2 * room, h = Math.ceil(Math.abs(b[1] - a[1]) / g) + 2 * room, x0 = Math.min(a[0], b[0]) - room * g, z0 = Math.min(a[1], b[1]) - room * g;
    const cell = (p: Spot) => Math.round((p[1] - z0) / g) * w + Math.round((p[0] - x0) / g), at = (i: number): Spot => [x0 + (i % w) * g, z0 + Math.floor(i / w) * g];
    const from = new Int32Array(w * h).fill(-1), goal = cell(a), queue = [cell(b)];
    from[queue[0]] = queue[0];
    for (let q = 0; q < queue.length && from[goal] < 0; q++) {
      const i = queue[q], c = i % w;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const j = i + dr * w + dc;
        if (c + dc < 0 || c + dc >= w || j < 0 || j >= w * h || from[j] >= 0 || (j !== goal && burned(...at(j)))) continue;
        from[j] = i;
        queue.push(j);
      }
    }
    if (from[goal] < 0) return [a, b];
    const way: Spot[] = [a];
    for (let i = from[goal]; from[i] !== i; i = from[i]) way.push(at(i));
    way.push(b);
    return way;
  }

  /** Lay a cell of line, joined to the cells beside it that are there already. */
  private draw(t: number, by: Craft, [c, r]: [number, number]) {
    const at = this.land.at(c, r), beside: Spot[] = [];
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const p = this.lined.get(`${c + dc} ${r + dr}`);
      if (p && beside.length < 2 && beside.every((q) => dist(p, q) > 1.2 * this.land.cell)) beside.push(p);
    }
    this.lined.set(`${c} ${r}`, at);
    if (!beside.length) beside.push([at[0] + 0.3 * this.land.cell, at[1]]);
    for (const p of beside) this.bits.push({ t, by, a: p, b: at });
  }

  // ---------------------------------------------------------------- in the air
  private fly(s: Shift, cells: [number, number][]) {
    const here = this.here[KINDS.indexOf("aircraft")].filter((u): u is Unit => !!u), { t } = s;
    for (const u of here) {
      const last = u.doing[u.doing.length - 1]?.text;
      if (!s.day) {
        if (last !== "On the ground until daylight") this.leave(u, Math.max(t, u.free), "On the ground until daylight");
      } else if (!last || last === "On the ground until daylight") this.rest(u, t, true);
      else if (u.free <= t) this.say(u, t, s.stuck.includes(KINDS.indexOf("aircraft")) ? "Waiting: too hot to slow with a drop" : this.resting(u));
    }
    this.waiting.push(...stretches(cells));
    if (!s.day) return;
    const ready = here.filter((u) => u.free <= t + 60).sort((a, b) => a.free - b.free);
    const heavy = ready.filter((u) => u.craft === "tanker"), light = ready.filter((u) => u.craft === "helicopter"), late = this.waiting.reduce((a, w) => a + w.length, 0) > 12;
    for (let turn = 0; this.waiting.length && (heavy.length || light.length); turn++) {
      const run = this.waiting.shift()!, big = heavy.length && (run.length > BUCKET || !light.length);
      if (big) this.drop(heavy.shift()!, t, run);
      else if (light.length) {
        const load = late ? 3 * BUCKET : BUCKET;
        if (run.length > load) this.waiting.unshift(run.slice(load));
        this.drop(light.shift()!, t + 12 * turn, run.slice(0, load));
      } else {
        this.waiting.unshift(run);
        break;
      }
    }
  }
  private resting(u: Unit): string {
    return u.craft === "tanker" ? "Circling above the fire" : this.land.water ? "Waiting by the water" : "Circling above the fire";
  }
  /** Somewhere off the map, on the side the unit comes from. */
  private outside(u: Unit): Air {
    const a = 2.2 + 0.7 * (u.name.charCodeAt(u.name.length - 1) % 3), v = SPEED[u.craft as keyof typeof SPEED];
    return { x: this.middle[0] + 5000 * Math.cos(a), z: this.middle[1] + 5000 * Math.sin(a), up: 600, vx: -v * Math.cos(a), vz: -v * Math.sin(a), vu: 0 };
  }
  private gap(a: { x: number; z: number }, b: { x: number; z: number }, u: Unit): number {
    return Math.hypot(a.x - b.x, a.z - b.z) / SPEED[u.craft as keyof typeof SPEED];
  }
  private rest(u: Unit, t: number, arriving = false) {
    const { water } = this.land, n = u.name.charCodeAt(u.name.length - 1) % 5, by = u.craft === "helicopter" && water;
    const c = by ? { x: water.x + 40 * n, z: water.z - 30 * n, r: 90 + 12 * n, up: 70 + 22 * n, speed: 13 } : { x: this.middle[0], z: this.middle[1], r: 900 + 170 * n, up: 420 + 60 * n, speed: 0.9 * SPEED[u.craft as keyof typeof SPEED] };
    const from = arriving ? this.outside(u) : u.flight!.at(t)!, took = Math.max(15, 1.35 * this.gap(from, c, u));
    if (arriving) this.say(u, t, "Flying in");
    u.free = u.flight!.circle(t, c, took, from);
    this.say(u, arriving ? u.free : t, this.resting(u));
    if (arriving) u.full.push({ from: t, to: NEVER });
  }
  private leave(u: Unit, t: number, why = "Flying home") {
    const from = u.flight!.at(t);
    if (!from) {
      if (why === "Flying home") u.until = t;
      return this.say(u, t, why);
    }
    const out = this.outside(u), took = Math.max(30, this.gap(from, out, u));
    u.free = u.flight!.curve(t, { ...out, vx: -out.vx, vz: -out.vz }, took);
    u.flight!.away(u.free);
    this.say(u, t, "Flying home");
    if (why === "Flying home") u.until = u.free;
    else this.say(u, u.free, why);
  }

  /** One load, laid along a stretch of the edge. */
  private drop(u: Unit, now: number, run: [number, number][]) {
    const { land } = this, f = u.flight!, craft = u.craft as "helicopter" | "tanker", v = SPEED[craft], t = Math.max(now, u.free), from = f.at(t)!;
    let a = land.at(...run[0]), b = land.at(...run[run.length - 1]);
    const tall = (p: Spot, up: number) => land.height(...p) + up - land.calm(...p);
    let dx = b[0] - a[0], dz = b[1] - a[1];
    if (Math.hypot(dx, dz) < land.cell) [dx, dz] = [a[0] - from.x, a[1] - from.z];
    let len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    len = Math.max(land.cell * run.length, craft === "tanker" ? 90 : 25);
    const mid: Spot = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // Pilots drop flying downhill where they can.
    if (land.height(mid[0] + 200 * dx, mid[1] + 200 * dz) > land.height(mid[0] - 200 * dx, mid[1] - 200 * dz)) [dx, dz] = [-dx, -dz];
    a = [mid[0] - (dx * len) / 2, mid[1] - (dz * len) / 2];
    b = [mid[0] + (dx * len) / 2, mid[1] + (dz * len) / 2];
    const slow = craft === "tanker" ? v : 14, at = (p: Spot, up: number, speed: number, vu = 0): Air => ({ x: p[0], z: p[1], up: tall(p, up), vx: dx * speed, vz: dz * speed, vu });
    this.say(u, t, "Flying to the fire");
    let on: number;
    if (craft === "tanker") {
      const line: Spot = [a[0] - 900 * dx, a[1] - 900 * dz];
      const turn = f.curve(t, { ...at(line, 0, v), up: Math.max(170, tall(line, 90)) }, Math.min(170, Math.max(35, 1.4 * this.gap(from, { x: line[0], z: line[1] }, u))));
      on = f.curve(turn, at(a, LOW.tanker, v), 900 / v);
    } else on = f.curve(t, at(a, LOW.helicopter, slow), Math.min(230, Math.max(20, 1.25 * this.gap(from, { x: a[0], z: a[1] }, u))));
    const off = f.curve(on, at(b, LOW[craft], slow), len / slow);
    this.say(u, on - 1, "Dropping");
    u.drops.push({ t: on, end: off });
    this.falls.push({ t: on, end: off, a, b, craft });
    if (!u.full.length) u.full.push({ from: u.from, to: NEVER });
    u.full[u.full.length - 1].to = off;
    u.built.push({ t: off, m: u.built[u.built.length - 1].m + run.length * land.cell });
    run.forEach((c, i) => this.draw(on + ((off - on) * i) / run.length + 2, craft, c));
    const { water } = land;
    if (craft === "helicopter" && water) {
      this.say(u, off + 3, "Going back for water");
      const there = f.curve(off, { x: water.x, z: water.z, up: water.y + 14 - land.calm(water.x, water.z), vx: 0, vz: 0, vu: 0 }, Math.max(20, 1.3 * this.gap({ x: b[0], z: b[1] }, water, u)));
      this.say(u, there - 2, "Filling its bucket");
      const filled = f.curve(there, { ...f.at(there)!, vu: 0 }, 35);
      u.full.push({ from: filled, to: NEVER });
      this.rest(u, filled);
      return;
    }
    this.say(u, off + 3, "Going back to load up");
    const climb: Spot = [b[0] + 900 * dx, b[1] + 900 * dz], out = this.outside(u);
    const up = f.curve(off, { ...at(climb, 0, v), up: 260, vu: 6 }, 900 / v), gone = f.curve(up, { ...out, vx: -out.vx, vz: -out.vz }, Math.max(40, this.gap({ x: climb[0], z: climb[1] }, out, u)));
    f.away(gone);
    this.say(u, gone, "Loading up, off the map");
    this.say(u, gone + RELOAD, "Flying back");
    u.full.push({ from: gone + RELOAD, to: NEVER });
    const c = { x: this.middle[0], z: this.middle[1], r: 1100, up: 460, speed: 0.9 * v };
    u.free = f.circle(gone + RELOAD, c, Math.max(30, 1.15 * this.gap(out, c, u)), out);
    this.say(u, u.free, this.resting(u));
  }
}

/** Where someone on the ground is at t: x, z, and which way they face, as x and z of a unit step. `behind` puts them that many
 * metres back along the way they came. */
export function stands(u: Unit, t: number, behind = 0): { x: number; z: number; dx: number; dz: number; pace: number } {
  const { way } = u;
  let a = 0, b = way.length - 1;
  while (a < b) {
    const m = (a + b + 1) >> 1;
    if (way[m].t <= t) a = m;
    else b = m - 1;
  }
  const p = way[a], q = way[Math.min(a + 1, way.length - 1)], share = q.t > p.t ? Math.min(1, Math.max(0, (t - p.t) / (q.t - p.t))) : 0;
  const gone = p.gone + (q.gone - p.gone) * share, pace = q.t > p.t && t <= q.t ? (q.gone - p.gone) / (q.t - p.t) : 0;
  // Turn over a few metres rather than on the spot: face from where they were a little while ago to a little ahead.
  const on = (g: number): Spot => {
    g = Math.min(way[way.length - 1].gone, Math.max(0, g));
    let k = a;
    while (k > 0 && way[k].gone > g) k--;
    while (k < way.length - 2 && way[k + 1].gone < g) k++;
    const v = way[k], w = way[Math.min(k + 1, way.length - 1)], s = w.gone > v.gone ? (g - v.gone) / (w.gone - v.gone) : 0;
    return [v.x + (w.x - v.x) * s, v.z + (w.z - v.z) * s];
  };
  const here = on(gone - behind), back = on(gone - behind - 6), ahead = on(gone - behind + (pace ? 4 : 0)), d = Math.hypot(ahead[0] - back[0], ahead[1] - back[1]);
  return { x: here[0], z: here[1], dx: d > 0.01 ? (ahead[0] - back[0]) / d : 0, dz: d > 0.01 ? (ahead[1] - back[1]) / d : 1, pace };
}
