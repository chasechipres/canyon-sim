// The canyon's animals: fetches the ground around the camera, puts herds where they'd suit, and moves and draws the ones close enough
// to see. Nothing is fetched until the camera comes down near the ground.
import { loadGrids, loadSquare } from "../map/load.ts";
import type { Pictures } from "../scene/models.ts";
import { Beasts } from "./beasts.ts";
import { antlers, groupsIn, readGround, youngSize, type Ground, type Kind } from "./habitat.ts";
import { Herd, type Threat } from "./herd.ts";
import type { Land } from "./open.ts";

/** Squares whose herds are out are this close, m, once the camera is lower than LOW above the ground. */
const REACH = 1100, LOW = 900;
export const NAMES: Record<Kind, [string, string]> = { deer: ["Mule deer", "mule deer"], elk: ["Elk", "elk"], moose: ["Moose", "moose"] };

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
  private last: Kind | null = null;

  private constructor(private readonly land: Land, readonly beasts: Beasts) {
    land.view.add(beasts.group);
  }
  static async load(land: Land, from: Pictures): Promise<Wild> {
    return new Wild(land, await Beasts.load(land.view.light, from));
  }

  get day(): number {
    const d = new Date(this.land.date);
    return (d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400e3;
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
  /** Know the trees around a herd, and step out of any it was put in. */
  private clear(h: Herd) {
    const [x, z] = h.home, was = this.woods.get(h)!;
    const before = was.known;
    if (before && Math.hypot(was.x - x, was.z - z) < WOOD * 0.3) return;
    was.move(x, z);
    this.land.view.forest.crowns(x, z, WOOD, (a, b, r) => was.add(a, b, r + 0.7));
    if (was.known && !before) h.settle();
  }

  /** Get a square's herds ready. */
  private async bring(s: { name: string; left: number; top: number }): Promise<void> {
    const was = this.squares.get(s.name), { land, day } = this, { meta } = land, q = meta.square_m;
    if (Array.isArray(was) || was === "coming" || (was && performance.now() < was.again)) return;
    this.squares.set(s.name, "coming");
    try {
      const [{ grids, elev }, file] = await Promise.all([loadGrids(meta, { x: s.left, y: s.top - q, wide: q, tall: q }), loadSquare(s.name)]);
      const local = (line: [number, number][]) => line.map(([x, y]): [number, number] => [x - s.left, y - s.top + q]);
      const g = readGround(q, meta.grid.cell_m, grids, elev, file.roads.map((r) => ({ width: r.width, line: local(r.line) })), file.buildings.map((b) => ({ ring: local(b.ring) })), [...file.streams.map((o) => local(o.line)), ...(file.water ?? []).map((o) => local(o.ring))]);
      this.grounds.set(s.name, { n: g.n, cell: g.cell, free: g.free, shade: g.grids.tallCover.slice() });
      this.squares.set(s.name, groupsIn(g, s.name, day).map((o) => {
        const wood = new Wood(), h = new Herd(o, ...land.world(s.left + o.x, s.top - o.y), (x, z) => !!this.ground(x, z, (f, i) => f.free[i]) && !wood.at(x, z));
        this.woods.set(h, wood);
        return h;
      }));
    } catch (e) {
      console.warn(`no animals for square ${s.name}: ${(e as Error).message}`);
      this.squares.set(s.name, { again: performance.now() + 15000 });
    }
  }

  /** The nearest herd of the next kind, for someone who'd like to see one. */
  async find(): Promise<Herd | null> {
    const { x, z } = this.land.view.controls.target, q = this.land.meta.square_m;
    const around = [-1, 0, 1].flatMap((j) => [-1, 0, 1].map((i) => this.spot(x + i * q * 0.6, z + j * q * 0.6))).filter((s) => !!s);
    await Promise.all([...new Map(around.map((s) => [s.name, s])).values()].map((s) => this.bring(s)));
    const order: Kind[] = ["elk", "deer", "moose"], from = this.last ? order.indexOf(this.last) + 1 : 0, off = (h: Herd) => Math.hypot(h.home[0] - x, h.home[1] - z);
    for (let k = 0; k < 3; k++) {
      const kind = order[(from + k) % 3], best = this.herds.filter((h) => h.group.kind === kind).sort((a, b) => off(a) - off(b))[0];
      if (!best) continue;
      this.last = kind;
      return best;
    }
    return null;
  }

  /** Where to look at a herd from: low, a little way off, with as few trees and as little hill in between as can be. */
  stand(h: Herd): { from: [number, number, number]; to: [number, number, number] } {
    const { terrain } = this.land.view, [x, z] = h.home, far = 0.5 * h.spread + 13, up = 0.3 * far, y = terrain.heightAt(x, z) + 1;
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
      for (const o of h.animals) if ([0.35, 0.5, 0.65, 0.75, 0.85, 0.93].some((t) => this.woods.get(h)?.at(ex + (o.x - ex) * t, ez + (o.z - ez) * t))) cost += 12 / h.animals.length;
      if (h.animals.some((o) => Math.hypot(o.x - ex, o.z - ez) < 12)) cost += 6; // not so close that they'd go
      cost += 0.6 * (1 - Math.cos(a - Math.atan2(this.land.view.camera.position.z - z, this.land.view.camera.position.x - x))); // and not spinning round for nothing
      if (cost < least) [least, best] = [cost, a];
    }
    const px = x + Math.cos(best) * far, pz = z + Math.sin(best) * far;
    return { from: [px, Math.max(y + up, terrain.heightAt(px, pz) + 3), pz], to: [x, y, z] };
  }

  tick(dt: number, threat: Threat | null) {
    const { view } = this.land, { camera, terrain } = view, p = camera.position, over = p.y - terrain.heightAt(p.x, p.z), { group } = this.beasts;
    group.visible = over < LOW;
    if (!group.visible) return;
    // One square at a time, nearest first, so that never more than one is unpacked between two pictures.
    if (![...this.squares.values()].includes("coming")) for (const [i, j] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const s = this.spot(p.x + i * REACH * 0.7, p.z + j * REACH * 0.7);
      const was = s && this.squares.get(s.name);
      if (!s || Array.isArray(was) || (was && was !== "coming" && performance.now() < was.again)) continue;
      void this.bring(s);
      break;
    }
    const { herds, day } = this, close = herds.filter((h) => Math.hypot(h.home[0] - p.x, h.home[1] - p.z) < REACH);
    // Someone hanging in the air close by is a small worry.
    const eye: Threat | null = threat ?? (over < 40 ? { x: p.x, z: p.z, heard: 45, feared: 9 } : null);
    for (const h of close) {
      if (h.steps++ % 60 === 0 && Math.hypot(h.home[0] - p.x, h.home[1] - p.z) < 450) this.clear(h);
      h.step(dt, eye);
    }
    this.beasts.draw(close, camera, (x, z) => terrain.heightAt(x, z), { deer: antlers("deer", day), elk: antlers("elk", day), moose: antlers("moose", day) }, youngSize(day));
  }
}
