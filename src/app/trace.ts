// Drawn over the canyon, on a sheet of its own so smoke never hides it: the way the fire's front came, with the time at points
// along it, the line firefighters built, and a note at the place of an event someone asked to see.
import * as THREE from "three";
import type { Route } from "../sim/routes.ts";
import { roundTimes } from "../sim/story.ts";
import { clock, dayOf, h } from "./dom.ts";
import type { App } from "./state.ts";

const CREAM = "#ffe9c7", EMBER = "#f08a45", INK = "#191613", SAGE = "#c3e0b2";
/** Points kept along one route: enough to be smooth at any zoom. */
const FINE = 140;
/** Cells of fire line that are checked together for hills in the way. */
const BUNCH = 6;
/** Metres from which the ground they dug is plain to see, without a line drawn on it. */
const DUG = 700;

/** A place on the ground, when the fire (or a crew) got there, and whether a hill hides it from here. */
interface Spot {
  x: number;
  y: number;
  z: number;
  t: number;
  /** An ember carried the fire here from the spot before. */
  jump: boolean;
  /** Metres along the ground since the start. */
  far: number;
  hidden: boolean;
}

/** A route in cells, evened out, as places in the world. The simulation's grid makes it zigzag by a cell or so. */
export function smooth(r: Route, world: (col: number, row: number) => [number, number]): Omit<Spot, "y" | "hidden">[] {
  const n = r.length / 4, out: Omit<Spot, "y" | "hidden">[] = [], every = Math.max(1, Math.floor(n / FINE));
  let runFrom = 0, far = 0;
  const flush = (to: number) => {
    for (let k = runFrom; k < to; k++) {
      if ((k - runFrom) % every && k !== to - 1) continue;
      const w = Math.min(6, k - runFrom, to - 1 - k);
      let c = 0, q = 0;
      for (let j = k - w; j <= k + w; j++) {
        c += r[4 * j];
        q += r[4 * j + 1];
      }
      const [x, z] = world(c / (2 * w + 1), q / (2 * w + 1)), last = out.at(-1);
      if (last) far += Math.hypot(x - last.x, z - last.z);
      out.push({ x, z, t: r[4 * k + 2], jump: k === runFrom && k > 0, far });
    }
    runFrom = to;
  };
  for (let k = 1; k < n; k++) if (r[4 * k + 3]) flush(k);
  flush(n);
  return out;
}

export class Trace {
  readonly canvas = h("canvas", { className: "trace", "aria-hidden": "true" });
  /** How strongly the path and the fire line are drawn, 0..1. */
  path = 0;
  line = 1;
  private readonly g = this.canvas.getContext("2d")!;
  private routes: Spot[][] = [];
  /** How many of the crews' notes have been drawn. */
  private shifts = 0;
  private cuts: Spot[] = [];
  private links: [number, number][] = [];
  private known = new Map<number, number>();
  private run = -1;
  private asked = -Infinity;
  private askedFor = -1;
  private was = "";
  private looked = -Infinity;
  private note: { x: number; z: number; text: string; t: number } | null = null;
  private hits: { x: number; y: number; w: number; h: number; t: number }[] = [];
  private readonly spot = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private dirty = true;

  private readonly app: App;

  constructor(app: App) {
    this.app = app;
    app.session.onRoutes = (r) => {
      this.lay(r);
    };
  }
  /** The longest route so far, for the chart of the ground it crossed. */
  get main(): readonly Spot[] {
    return this.routes[0] ?? [];
  }
  /** Finer ground arrived. */
  again() {
    for (const s of [...this.routes.flat(), ...this.cuts]) s.y = this.height(s.x, s.z);
    this.dirty = true;
  }
  private height(x: number, z: number) {
    return this.app.view.terrain.heightAt(x, z) + 5;
  }
  private lay(routes: Route[]) {
    this.routes = routes.map((r) => smooth(r, (c, q) => this.app.cellWorld(c, q)).map((s) => ({ ...s, y: this.height(s.x, s.z), hidden: false })));
    this.looked = -Infinity;
    this.dirty = true;
  }
  /** Say what happened at a place, until the clock or the person moves on. */
  mark(x: number, z: number, text: string) {
    this.note = { x, z, text, t: this.app.session.now };
    this.dirty = true;
  }
  unmark() {
    if (this.note) this.dirty = true;
    this.note = null;
  }

  /** A tap on one of the times goes there. False if it wasn't on one. */
  tap(px: number, py: number): boolean {
    if (this.canvas.hidden) return false;
    const hit = this.hits.find((q) => px > q.x - 8 && px < q.x + q.w + 8 && py > q.y - 8 && py < q.y + q.h + 8);
    if (!hit) return false;
    this.app.session.playing = false;
    this.app.session.seek(hit.t);
    return true;
  }

  private catchUp() {
    const s = this.app.session, now = performance.now();
    if (s.shownRun !== this.run) {
      this.run = s.shownRun;
      this.askedFor = -1;
      this.cuts = [];
      this.shifts = 0;
      this.links = [];
      this.known.clear();
      if (!s.spec.starts.length) this.routes = [];
      this.note = null;
      this.dirty = true;
    }
    if (s.ahead !== this.askedFor && now - this.asked > 700 && s.spec.starts.length && !s.catchingUp && s.ahead > 0) {
      this.asked = now;
      this.askedFor = s.ahead;
      s.askRoutes(this.routes.map((r) => this.app.cell(r.at(-1)!.x, r.at(-1)!.z)));
    }
    const { cell } = this.app.land.info, place = (x: number, z: number) => Math.round(x / cell) * 1e5 + Math.round(z / cell);
    for (; this.shifts < s.shifts.length; this.shifts++) for (let { built, t } = s.shifts[this.shifts], q = 0; q < built.length; q += 3) {
      const k = this.cuts.length, [x, z] = this.app.cellWorld(built[q + 1], built[q + 2]);
      this.cuts.push({ x, z, y: this.height(x, z), t, jump: false, far: 0, hidden: false });
      let joined = 0;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const other = this.known.get(place(x + dc * cell, z + dr * cell));
        if (other === undefined || joined > 1) continue;
        this.links.push([other, k]);
        joined++;
      }
      this.known.set(place(x, z), k);
      this.dirty = true;
      this.looked = Math.min(this.looked, now - 200);
    }
  }

  /** Which places have a hill between them and the camera. */
  private look() {
    const { view } = this.app, eye = view.camera.position;
    const behind = (s: Spot) => {
      for (let k = 1; k < 14; k++) {
        const f = k / 14;
        if (view.terrain.heightAt(eye.x + (s.x - eye.x) * f, eye.z + (s.z - eye.z) * f) > eye.y + (s.y + 4 - eye.y) * f) return true;
      }
      return false;
    };
    for (const r of this.routes) for (const s of r) s.hidden = behind(s);
    if (this.line) for (let k = 0; k < this.cuts.length; k += BUNCH) {
      const hidden = behind(this.cuts[k]);
      for (let q = k; q < Math.min(k + BUNCH, this.cuts.length); q++) this.cuts[q].hidden = hidden;
    }
  }

  tick() {
    this.catchUp();
    const { view, session } = this.app;
    this.canvas.hidden = !!view.lens; // the drone's heat picture is shown as it is
    if (view.lens) return;
    const { now } = session, e = view.camera, at = performance.now();
    if (this.note && Math.abs(now - this.note.t) > 600) this.unmark();
    const W = innerWidth, H = innerHeight, key = `${e.position.toArray().map((v) => v.toFixed(1))}|${e.quaternion.toArray().map((v) => v.toFixed(5))}|${e.fov}|${Math.floor(now / 10)}|${W}|${H}|${this.path}|${this.line}`;
    if (key === this.was && !this.dirty && at - this.looked < 1500) return;
    if (at - this.looked > (key === this.was ? 1500 : 300)) {
      this.looked = at;
      this.look();
    }
    this.was = key;
    this.dirty = false;
    this.draw(W, H, now);
  }

  private put(x: number, y: number, z: number, W: number, H: number): [number, number] | null {
    const v = this.spot.set(x, y, z).applyMatrix4(this.m);
    return v.z > 1 || v.z < -1 ? null : [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
  }

  private draw(W: number, H: number, now: number) {
    const { g, canvas, app } = this, e = app.view.camera, dpr = Math.min(2, devicePixelRatio);
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) Object.assign(canvas, { width: Math.round(W * dpr), height: Math.round(H * dpr) });
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    this.hits = [];
    e.updateMatrixWorld();
    this.m.multiplyMatrices(e.projectionMatrix, e.matrixWorldInverse);
    g.lineCap = g.lineJoin = "round";
    if (this.line && this.cuts.length) this.drawLine(W, H, now);
    if (this.path) this.drawPath(W, H, now);
    if (this.note) {
      const p = this.put(this.note.x, this.height(this.note.x, this.note.z), this.note.z, W, H);
      if (p) {
        this.dot(p[0], p[1], 7, "#fff", EMBER);
        this.label(p[0], p[1] - 16, this.note.text, W, 600);
      }
    }
    g.globalAlpha = 1;
  }

  /** Fire line: two strokes, so it shows on black ground and on pale grass. */
  private drawLine(W: number, H: number, now: number) {
    // From close by, the bare ground they dug shows by itself (crews/stage.ts).
    const { g } = this, eye = this.app.view.camera.position, near = (s: Spot) => Math.hypot(s.x - eye.x, s.y - eye.y, s.z - eye.z) < DUG;
    const at = this.cuts.map((s) => (s.t <= now && !near(s) ? this.put(s.x, s.y, s.z, W, H) : null));
    for (const [hidden, share] of [[true, 0.3], [false, 1]] as const) for (const [colour, wide] of [[INK, 6], [SAGE, 3]] as const) {
      g.beginPath();
      for (const [a, b] of this.links) {
        const p = at[a], q = at[b];
        if (!p || !q || this.cuts[a].hidden !== hidden) continue;
        g.moveTo(...p);
        g.lineTo(...q);
      }
      g.globalAlpha = this.line * share * (colour === INK ? 0.6 : 1);
      g.strokeStyle = colour;
      g.lineWidth = wide;
      g.stroke();
    }
  }

  private drawPath(W: number, H: number, now: number) {
    const { g, app } = this, { start } = app.session.spec, end = Math.max(app.session.ahead, 1);
    this.routes.forEach((route, which) => {
      const done = route.filter((s) => s.t <= now);
      if (!done.length) return;
      // The front is partway to the next point.
      const next = route[done.length], last = done.at(-1)!;
      if (next && !next.jump) {
        const f = (now - last.t) / Math.max(1, next.t - last.t);
        done.push({ ...next, x: last.x + (next.x - last.x) * f, y: last.y + (next.y - last.y) * f, z: last.z + (next.z - last.z) * f });
      }
      const at = done.map((s) => this.put(s.x, s.y, s.z, W, H)), thick = which ? 0.75 : 1;
      for (const [colour, wide] of [[INK, 6.5], [CREAM, 3]] as const) {
        for (let k = 1; k < done.length; k++) {
          const a = at[k - 1], b = at[k], [p, q] = [done[k - 1], done[k]];
          if (!a || !b) continue;
          g.globalAlpha = this.path * (q.hidden ? 0.3 : 1) * (colour === INK ? 0.55 : 1);
          g.strokeStyle = colour;
          g.lineWidth = wide * thick;
          g.beginPath();
          g.moveTo(...a);
          if (q.jump) {
            // Through the air, as an ember goes.
            const up = this.put((p.x + q.x) / 2, Math.max(p.y, q.y) + 0.35 * Math.hypot(p.x - q.x, p.z - q.z), (p.z + q.z) / 2, W, H) ?? a;
            g.setLineDash([2, 7]);
            g.quadraticCurveTo(...up, ...b);
          } else g.lineTo(...b);
          g.stroke();
          g.setLineDash([]);
        }
      }
      const times = [...roundTimes(start, route[0].t + 120, Math.min(end, route.at(-1)!.t), W < 720 ? 4 : 7)].filter((t) => t <= now);
      const taken: [number, number][] = [], marks = times.map((t) => ({ t, k: route.findIndex((s) => s.t >= t) })).filter((q) => q.k > 0);
      let day = dayOf(start + route[0].t * 1000);
      const first = this.put(route[0].x, route[0].y, route[0].z, W, H);
      if (first) taken.push(first);
      for (const { t, k } of marks) {
        const [a, b] = [route[k - 1], route[k]], f = b.jump ? 1 : (t - a.t) / Math.max(1, b.t - a.t), p = this.put(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f, W, H);
        if (!p) continue;
        g.globalAlpha = this.path * (b.hidden ? 0.45 : 1);
        this.dot(p[0], p[1], 4.5 * thick, CREAM, INK);
        const today = dayOf(start + t * 1000), text = today === day ? clock(start + t * 1000) : `${today.split(",")[1].trim()}, ${clock(start + t * 1000)}`;
        if (taken.some(([x, y]) => Math.abs(x - p[0]) < 78 && Math.abs(y - p[1]) < 27)) continue;
        taken.push(p);
        day = today;
        const box = this.label(p[0], p[1] - 11, text, W);
        this.hits.push({ ...box, t });
      }
      const head = at.at(-1);
      if (head && done.length > 1) {
        g.globalAlpha = this.path;
        this.dot(head[0], head[1], 6.5 * thick, EMBER, CREAM);
      }
    });
  }

  private dot(x: number, y: number, r: number, fill: string, ring: string) {
    const { g } = this;
    g.beginPath();
    g.arc(x, y, r, 0, 7);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = ring;
    g.stroke();
  }
  /** A line of text on a small dark card, its bottom middle at x, y and kept on the screen. */
  private label(x: number, y: number, text: string, W: number, weight = 500) {
    const { g } = this;
    g.font = `${weight} 12.5px system-ui, -apple-system, "Segoe UI", sans-serif`;
    const w = Math.min(W - 16, g.measureText(text).width + 14), left = Math.max(8, Math.min(W - w - 8, x - w / 2)), top = y - 22;
    g.beginPath();
    g.roundRect(left, top, w, 22, 6);
    g.fillStyle = "#1d1a17e6";
    g.fill();
    g.fillStyle = "#f4efe6";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, left + w / 2, top + 11.5, w - 10);
    return { x: left, y: top, w, h: 22 };
  }
}
