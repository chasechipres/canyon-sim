// The canyon's animals: fetches the ground around the camera, puts herds where they'd suit, and moves and draws the ones close enough
// to see. Nothing is fetched until the camera comes down near the ground.
import { MathUtils, Matrix4, Vector3 } from "three";
import { air } from "../scene/air.ts";
import { Chase } from "./chase.ts";
import { past } from "../map/around.ts";
import { loadGrids, loadSquare } from "../map/load.ts";
import type { Pictures } from "../scene/models.ts";
import { Beasts } from "./beasts.ts";
import { antlers, flyersIn, groups, groupsIn, momentAt, readGround, youngSize, type Ground, type Moment } from "./habitat.ts";
import { Herd, type Animal, type Threat } from "./herd.ts";
import { flies, NAMES, type Anyone, type Kind } from "./kinds.ts";
import type { Land } from "./open.ts";
import { inSight, type Crown } from "./sight.ts";
import { Soarer } from "./soar.ts";

/** Squares whose herds are out are this close, m, once the camera is lower than LOW above the ground. */
const REACH = 1100, LOW = 900;
/** How strong the flashlight is, next to the headlights' 26: by eye. */
const TORCH = 1.6;
/** How far off to stand from the nearest of each to see it well, m, and how far behind a bird to fly. */
const CLOSE: Record<Kind, number> = { deer: 6.5, elk: 7.5, moose: 7.5, coyote: 5.2, fox: 4.4, bear: 6.5, lion: 5.8, crane: 5 }, BEHIND = 4.2;
const NOTHING = new Matrix4().multiplyScalar(0);
/** The hour can move on this long, ms, before everyone is put out afresh. */
const STALE = 45 * 60e3;

/** How far around a herd its trees are known, m. */
const WOOD = 100, FINE = 2, ACROSS = (2 * WOOD) / FINE;
class Wood {
  x = 0;
  z = 0;
  known = false;
  private readonly full = new Uint8Array(ACROSS * ACROSS);
  move(x: number, z: number) {
    Object.assign(this, { x, z, known: false });
    this.full.fill(0);
  }
  private cell = (v: number, mid: number) => Math.floor((v - mid + WOOD) / FINE);
  add(x: number, z: number, r: number) {
    this.known = true;
    for (let j = Math.max(0, this.cell(z - r, this.z)); j <= Math.min(ACROSS - 1, this.cell(z + r, this.z)); j++) for (let i = Math.max(0, this.cell(x - r, this.x)); i <= Math.min(ACROSS - 1, this.cell(x + r, this.x)); i++) {
      if (((i + 0.5) * FINE - WOOD + this.x - x) ** 2 + ((j + 0.5) * FINE - WOOD + this.z - z) ** 2 < r * r) this.full[j * ACROSS + i] = 1;
    }
  }
  at(x: number, z: number): boolean {
    const i = this.cell(x, this.x), j = this.cell(z, this.z);
    return this.known && i >= 0 && j >= 0 && i < ACROSS && j < ACROSS && !!this.full[j * ACROSS + i];
  }
}

type Kept = Pick<Ground, "n" | "cell" | "free"> & { shade: Uint8Array };

export class Wild {
  /** By square, once its ground has arrived. */
  private readonly squares = new Map<string, Herd[] | "coming" | { again: number }>();
  /** What's worth keeping of the ground once the herds are placed: phones have little memory to spare. */
  private readonly grounds = new Map<string, Kept>();
  /** The birds over each square. */
  private readonly skies = new Map<string, Soarer[]>();
  private readonly chase: Chase;
  /** The bird someone flies along with. */
  private after: Soarer | null = null;
  /** They stopped flying along. */
  onLeave: () => void = () => {};
  readonly beasts: Beasts;

  constructor(private readonly land: Land, from: Pictures) {
    this.beasts = new Beasts(land.view.light, from);
    land.view.add(this.beasts.group);
    this.beasts.warm = () => land.view.warm(this.beasts.group);
    this.chase = new Chase(land.view);
    [this.chase.near, this.chase.most] = [3, 60];
  }

  private at = NaN;
  private when: Moment = { day: 0, sun: 0 };
  /** The day and the sun. When either has moved on, everyone is somewhere else. */
  get now(): Moment {
    const { date, meta } = this.land;
    if (date !== this.at) {
      if (Math.abs(date - this.at) < STALE) return this.when;
      this.at = date;
      this.when = momentAt(date, meta.center);
      for (const [s, was] of this.squares) if (was !== "coming") this.squares.delete(s);
      this.skies.clear();
      this.woods.clear();
      this.leave();
    }
    return this.when;
  }
  get herds(): Herd[] {
    return [...this.squares.values()].filter(Array.isArray).flat();
  }

  private spot(x: number, z: number): { name: string; left: number; top: number } | null {
    const { meta } = this.land, q = meta.square_m, [e, n] = this.land.place(x, z), c = Math.floor((e - meta.whole[0]) / q), r = Math.floor((meta.whole[3] - n) / q);
    if (e < meta.whole[0] || n >= meta.whole[3] || e >= meta.whole[2] || n < meta.whole[1]) return null;
    return { name: `${c}-${r}`, left: meta.whole[0] + c * q, top: meta.whole[3] - r * q };
  }
  /** A layer of the 10 m ground at a spot, or null where it isn't known yet. */
  private ground(x: number, z: number, what: (g: Kept, i: number) => number): number | null {
    const s = this.spot(x, z), g = s && this.grounds.get(s.name);
    if (!s || !g) return null;
    const [e, n] = this.land.place(x, z);
    return what(g, Math.min(g.n - 1, Math.floor((s.top - n) / g.cell)) * g.n + Math.min(g.n - 1, Math.floor((e - s.left) / g.cell)));
  }
  /** The trees near each herd, once they've loaded, on squares 2 m across: true where one stands. */
  private readonly woods = new Map<Herd, Wood>();
  /** The herd someone has gone to see. */
  private visiting: { h: Herd; to: Vector3; until: number } | null = null;
  /** Know the trees around a herd, and step out of any it was put in. */
  private clear(h: Herd) {
    const [x, z] = h.home, was = this.woods.get(h)!;
    const before = was.known;
    if (before && Math.hypot(was.x - x, was.z - z) < WOOD * 0.3) return;
    was.move(x, z);
    this.land.view.forest.crowns(x, z, WOOD, (a, b, r) => was.add(a, b, r + 0.7));
    if (was.known && !before) {
      h.settle();
      // Its trees weren't known on setting off: go round to where none is in the way, unless they've looked elsewhere since.
      const { view } = this.land, went = this.visiting;
      if (went?.h !== h || h.steps > went.until || (!view.flying && view.controls.target.distanceTo(went.to) > 2)) return;
      const { from, to } = this.stand(h);
      view.flyTo(new Vector3(...from), new Vector3(...to), matchMedia("(prefers-reduced-motion: reduce)").matches);
    }
  }

  /** Get a square's herds ready. */
  private async bring(s: { name: string; left: number; top: number }): Promise<void> {
    const was = this.squares.get(s.name), { land } = this, { now } = this, { meta } = land, q = meta.square_m;
    if (Array.isArray(was) || was === "coming" || (was && performance.now() < was.again)) return;
    this.squares.set(s.name, "coming");
    try {
      const [{ grids, elev }, file] = await Promise.all([loadGrids(meta, { x: s.left, y: s.top - q, wide: q, tall: q }), loadSquare(s.name)]);
      const local = (line: [number, number][]) => line.map(([x, y]): [number, number] => [x - s.left, y - s.top + q]);
      const g = readGround(q, meta.grid.cell_m, grids, elev, file.roads.map((r) => ({ width: r.width, line: local(r.line) })), file.buildings.map((b) => ({ ring: local(b.ring) })), [...file.streams.map((o) => local(o.line)), ...(file.water ?? []).map((o) => local(o.ring))]);
      this.grounds.set(s.name, { n: g.n, cell: g.cell, free: g.free, shade: g.grids.tallCover.slice() });
      this.squares.set(s.name, groupsIn(g, s.name, now).filter((o) => this.near(s.left + o.x, s.top - o.y)).map((o) => {
        const wood = new Wood(), h = new Herd(o, ...land.world(s.left + o.x, s.top - o.y), (x, z) => !!this.ground(x, z, (f, i) => f.free[i]) && !wood.at(x, z));
        this.woods.set(h, wood);
        return h;
      }));
    } catch (e) {
      console.warn(`no animals for square ${s.name}: ${(e as Error).message}`);
      this.squares.set(s.name, { again: performance.now() + 15000 });
    }
  }

  /** Whether that's where people can go. Nobody would get to see an animal further out. */
  private near = (e: number, n: number) => past(e, n).by < -50;
  /** The squares around a place that people can go to, nearest first. */
  private around(x: number, z: number): { name: string; left: number; top: number }[] {
    const q = this.land.meta.square_m, out = new Map<string, { s: { name: string; left: number; top: number }; off: number }>();
    for (let j = -9; j <= 9; j++) for (let i = -9; i <= 9; i++) {
      const s = this.spot(x + i * q, z + j * q);
      if (!s || out.has(s.name) || past(s.left + q / 2, s.top - q / 2).by > q * Math.SQRT1_2) continue;
      const [e, n] = this.land.place(x, z);
      out.set(s.name, { s, off: Math.hypot(s.left + q / 2 - e, s.top - q / 2 - n) });
    }
    return [...out.values()].sort((a, b) => a.off - b.off).map((o) => o.s);
  }
  private sky(s: { name: string; left: number; top: number }): Soarer[] {
    const { land } = this, { now } = this;
    let birds = this.skies.get(s.name);
    if (!birds) {
      birds = flyersIn(s.name, land.meta.square_m, now).filter((b) => this.near(s.left + b.x, s.top - b.y)).map((b) => new Soarer(b, ...land.world(s.left + b.x, s.top - b.y), (x, z) => land.view.terrain.heightAt(x, z)));
      this.skies.set(s.name, birds);
    }
    return birds;
  }

  /** The nearest of a kind, for someone who'd like to see one. Not one they've `been` to. */
  async find(kind: Anyone, been: ReadonlySet<Herd | Soarer> = new Set()): Promise<Herd | Soarer | null> {
    const { x, z } = this.land.view.controls.target, near = this.around(x, z), { day } = this.now;
    await this.beasts.want(kind);
    if (flies(kind)) {
      for (const s of near) {
        const mine = this.sky(s).filter((b) => b.bird.kind === kind && !been.has(b)).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z));
        if (mine.length) return mine[0];
      }
      return null;
    }
    // The square they're over and the three nearest it at once, then further out, one by one. Only where there would be any.
    const has = near.filter((s) => groups(kind, s.name, day) > 0), off = (h: Herd) => Math.hypot(h.home[0] - x, h.home[1] - z);
    for (let k = 0; k < has.length; k += k ? 1 : 3) {
      const some = has.slice(k, k ? k + 1 : 3);
      await Promise.all(some.map((s) => this.bring(s)));
      const mine = some.flatMap((s) => { const h = this.squares.get(s.name); return Array.isArray(h) ? h : []; }).filter((h) => h.group.kind === kind && !been.has(h)).sort((a, b) => off(a) - off(b));
      if (mine.length) return mine[0];
    }
    return null;
  }

  /** What to call a herd, and whether trees or a hill hide most of it from a spot. */
  called(h: Herd): string {
    const n = h.animals.length, name = NAMES[h.group.kind];
    return n === 1 ? `${/^[aeiou]/.test(name[0]) ? "An" : "A"} ${name[0]}` : `${n} ${name[1]}`;
  }
  hides(h: Herd, x: number, z: number): boolean {
    const { terrain, forest } = this.land.view, eye = terrain.heightAt(x, z) + 2, [hx, hz] = h.home, half = 0.5 * Math.hypot(hx - x, hz - z), crowns: Crown[] = [];
    const seen = h.animals.map((a): [number, number, number] => [a.x, terrain.heightAt(a.x, a.z) + 1, a.z]).filter(([ax, ay, az]) => {
      for (let t = 0.1; t < 0.95; t += 0.05) if (terrain.heightAt(x + (ax - x) * t, z + (az - z) * t) > eye + (ay - eye) * t + 0.3) return false;
      return true;
    });
    if (seen.length) forest.crowns((x + hx) / 2, (z + hz) / 2, half + 10, (cx, cz, r, tall, kind) => {
      if (Math.abs((cx - x) * (hz - z) - (cz - z) * (hx - x)) < 2 * half * (h.spread + r + 3)) crowns.push({ x: cx, z: cz, r, tall, kind, foot: terrain.heightAt(cx, cz) });
    });
    return seen.filter((at) => inSight(crowns, [x, eye, z], at)).length < 0.3 * h.animals.length;
  }

  /** Fly along with a bird until someone has had enough. */
  follow(b: Soarer) {
    this.leave(false);
    this.after = b;
    this.chase.begin(0.45, 0.38, BEHIND, true);
    this.land.view.eyeUp = 1;
  }
  get following(): boolean {
    return !!this.after;
  }
  /** @param back whether to go back to where they were before */
  leave(back = true) {
    if (!this.after) return;
    this.after = null;
    this.chase.end(back);
    this.land.view.eyeUp = 4;
    this.land.view.film?.keep.copy(NOTHING);
    this.onLeave();
  }

  /** Where to look at a herd from: low, a little way off, with as few trees and as little hill in between as can be. */
  stand(h: Herd): { from: [number, number, number]; to: [number, number, number] } {
    h.stay(25); // seconds, by eye
    // By one of them, the most worth looking at: on its feet, grown, with antlers if any has them, and near the others.
    const worth = (a: Animal) => (a.down > 0.5 ? 2 : 0) + (a.young ? 1.5 : 0) - (a.male ? 0.8 : 0) + Math.hypot(a.x - h.home[0], a.z - h.home[1]) / (h.spread + 5);
    const { terrain } = this.land.view, one = h.animals.reduce((a, b) => (worth(b) < worth(a) ? b : a)), { x, z } = one, close = CLOSE[h.group.kind], far = close + 0.06 * h.spread, up = 0.2 * far, y = terrain.heightAt(x, z) + 1;
    let best = 0, least = Infinity;
    for (let k = 0; k < 24; k++) {
      const a = (k * Math.PI) / 12;
      let cost = 0;
      for (const t of [0.3, 0.5, 0.7, 0.85, 1, 1.15]) {
        const px = x + Math.cos(a) * far * t, pz = z + Math.sin(a) * far * t;
        cost += (this.ground(px, pz, (g, i) => g.shade[i]) ?? 50) / 25 + Math.max(0, terrain.heightAt(px, pz) + 2 - y - up * t) * 2;
        if (this.woods.get(h)?.at(px, pz)) cost += 3;
      }
      // Trees between here and each of them.
      const ex = x + Math.cos(a) * far, ez = z + Math.sin(a) * far;
      for (const o of h.animals) if ([0.35, 0.5, 0.65, 0.75, 0.85, 0.93].some((t) => this.woods.get(h)?.at(ex + (o.x - ex) * t, ez + (o.z - ez) * t))) cost += 12 / h.animals.length + (o === one ? 6 : 0);
      if (h.animals.some((o) => Math.hypot(o.x - ex, o.z - ez) < 0.8 * close)) cost += 6; // not so close that they'd go
      cost += 1.2 * Math.abs(Math.cos(a + one.yaw)); // from its side more than its front or back
      if (h.animals.length > 1) cost += 1.5 * (1 + Math.cos(a - Math.atan2(h.home[1] - z, h.home[0] - x))); // and the others behind it
      cost += 0.6 * (1 - Math.cos(a - Math.atan2(this.land.view.camera.position.z - z, this.land.view.camera.position.x - x))); // and not spinning round for nothing
      if (cost < least) [least, best] = [cost, a];
    }
    const px = x + Math.cos(best) * far, pz = z + Math.sin(best) * far;
    const to: [number, number, number] = [x, matchMedia("(max-height: 480px)").matches ? y : y - Math.min(1.6, 0.14 * far), z]; // a little below them: the words are at the bottom, but on a phone held sideways
    this.visiting = { h, to: new Vector3(...to), until: h.steps + 900 };
    return { from: [px, Math.max(y + up, terrain.heightAt(px, pz) + Math.min(3, 0.2 * far)), pz], to };
  }

  private readonly seat = new Vector3();
  private readonly ahead = new Vector3();
  tick(dt: number, threat: Threat | null) {
    const { view } = this.land, { camera, terrain } = view, p = camera.position, over = p.y - terrain.heightAt(p.x, p.z), { group } = this.beasts;
    group.visible = over < LOW || !!this.after;
    // On foot at night, a flashlight. In the car it has headlights.
    if (!threat) air.lamps.set([p.x, p.y, p.z, TORCH * view.sky.dark * (1 - MathUtils.smoothstep(over, 25, 60)), ...camera.getWorldDirection(this.ahead).toArray(), 0]);
    if (!group.visible) return;
    // More at night than snow really does: dark coats would stand on it as black shapes. By eye.
    this.beasts.below.value = terrain.uniforms.uSnow.value * (0.5 + 1.1 * view.sky.dark);
    // One square at a time, nearest first, so that never more than one is unpacked between two pictures.
    if (![...this.squares.values()].includes("coming")) for (const [i, j] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const s = this.spot(p.x + i * REACH * 0.7, p.z + j * REACH * 0.7);
      const was = s && this.squares.get(s.name);
      if (!s || Array.isArray(was) || (was && was !== "coming" && performance.now() < was.again)) continue;
      void this.bring(s);
      break;
    }
    // The day first: when it has moved on, the herds there were are gone.
    const { day } = this.now, { herds } = this, close = herds.filter((h) => Math.hypot(h.home[0] - p.x, h.home[1] - p.z) < REACH);
    // Someone hanging in the air close by is a small worry.
    const eye: Threat | null = threat ?? (over < 40 ? { x: p.x, z: p.z, heard: 45, feared: 3 } : null);
    for (const h of close) {
      if (h.steps++ % 60 === 0 && Math.hypot(h.home[0] - p.x, h.home[1] - p.z) < 450) this.clear(h);
      // Whoever they've come to see doesn't run from them on arriving.
      const calm = !threat && eye && this.visiting?.h === h && h.steps < this.visiting.until;
      h.step(dt, calm ? { ...eye, feared: 0 } : eye);
    }
    const birds: Soarer[] = [];
    for (const [i, j] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const s = this.spot(p.x + i * REACH, p.z + j * REACH);
      if (s) for (const b of this.sky(s)) if (!birds.includes(b)) birds.push(b);
    }
    if (this.after && !birds.includes(this.after)) birds.push(this.after);
    for (const b of birds) b.step(dt);
    if (this.after) {
      this.chase.hold(this.seat.set(this.after.x, this.after.y, this.after.z), this.after.yaw, dt);
      // It stays sharp while the land goes by.
      view.film?.keep.makeScale(1.3, 1.3, 1.3).setPosition(this.seat).invert();
    }
    this.beasts.draw(close, birds, camera, (x, z) => terrain.drawnAt(x, z), { deer: antlers("deer", day), elk: antlers("elk", day), moose: antlers("moose", day) }, youngSize(day));
  }
}
