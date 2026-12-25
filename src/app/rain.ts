// A storm on the canyon: runs the rain worker, and puts its water, its rain and what they do on the view. What starts it and what's
// said about it is in storm.ts.
import wet from "../../data/wet-places.json?url";
import creeks from "../../data/creeks.bin?url";
import soil from "../../data/soil.png?url";
import mixes from "../../data/soil.json?url";
import type { FirstLook } from "../map/load.ts";
import { FloodWater } from "../scene/floodwater.ts";
import { Rainfall } from "../scene/rainfall.ts";
import { Signs } from "../scene/signs.ts";
import type { View } from "../scene/view.ts";
import type { Lines } from "../sim/rain/beds.ts";
import type { FloodFrame, FloodSpec, Result } from "../sim/rain/flood.ts";
import type { FromRain, ToRain } from "../sim/rain/messages.ts";

/** How close together, m, flooded roads share a sign. */
const TOGETHER = 250;
/** From how far, m, and how steeply, a flooded road is looked at. */
const AWAY = 150, DOWN = 0.5;

export class RainScene {
  /** Pictures of the flood so far, evenly apart. */
  frames: FloodFrame[] = [];
  /** Seconds into the storm being shown, and until it's all over. */
  now = 0;
  end = 0;
  /** What it comes to, once it's worked out to the end. */
  result: Result | null = null;
  onFailed: (why: string) => void = () => {};
  private readonly worker = new Worker(new URL("../sim/rain/rain.worker.ts", import.meta.url), { type: "module" });
  private readonly view: View;
  private readonly rain: Rainfall;
  private readonly first: FirstLook;
  private readonly signs = new Signs("#d92d20", "≈");
  /** The sign each stretch of road shares: the first cell of it that went under. */
  private readonly signOf = new Map<number, number>();
  private water: FloodWater | null = null;
  private lines: Lines | null = null;
  private readonly ready: Promise<void>;
  /** Seconds of real time, for ripples and drops. */
  private readonly clock = { value: 0 };
  private run = 0;
  private shown: FloodFrame | null = null;
  private marked: FloodFrame | null = null;

  constructor(view: View, first: FirstLook, dir: string) {
    this.view = view;
    this.first = first;
    this.rain = new Rainfall(this.clock);
    view.add(this.rain.mesh);
    view.add(this.signs.mesh);
    const at = (f: string) => new URL(f, location.href).href;
    this.ready = new Promise((done) => {
      this.worker.onmessage = ({ data: m }: MessageEvent<FromRain>) => {
        if (m.type === "ready") {
          this.water = new FloodWater(m.lines, first.meta.size_m / 2, view.terrain, this.clock);
          view.add(this.water.mesh);
          this.lines = m.lines;
          done();
        } else if (m.type === "failed") this.onFailed(m.message);
        else if (m.run !== this.run) return;
        else if (m.type === "frame") {
          this.frames.push(m.frame);
          this.end = m.end;
        } else this.result = m.result;
      };
      this.worker.onerror = (e) => this.onFailed(e.message);
    });
    this.tell({ type: "load", dir: at(dir), window: first.window, files: { wet: at(wet), creeks: at(creeks), soil: at(soil), mixes: at(mixes) } });
  }
  private tell(m: ToRain) {
    this.worker.postMessage(m);
  }

  /** Start a storm from its first drop. */
  async start(spec: FloodSpec) {
    const mine = ++this.run;
    this.clear();
    await this.ready;
    if (mine === this.run) this.tell({ type: "run", run: mine, spec });
  }
  private clear() {
    this.frames = [];
    this.shown = this.result = null;
    this.now = this.end = 0;
  }
  stop() {
    this.run++;
    this.clear();
    this.tell({ type: "stop" });
    this.water?.hide();
    this.rain.set(0);
    this.mark(null);
  }

  /** The last picture before `now`. */
  get frame(): FloodFrame | null {
    const f = this.frames;
    return f.length ? f[Math.min(f.length - 1, f.length > 1 ? Math.floor(this.now / f[1].t) : 0)] : null;
  }
  /** Show the storm at `now`. Call it for every picture drawn, after moving `now` on; `dt` is the seconds since the last one. It waits
   * for the worker if it has to. */
  draw(dt: number) {
    this.clock.value += dt;
    const f = this.frames, last = f.length - 1, { water, view } = this;
    if (last < 1 || !water) return;
    const step = f[1].t, x = Math.min(last, Math.max(0, this.now / step)), k = Math.min(last - 1, Math.floor(x));
    this.now = x * step;
    if (f[k] !== this.shown) {
      this.shown = f[k];
      water.show(f[k].flow, f[k + 1].flow);
      this.rain.set(f[k + 1].rate, [2, 1], 0.7);
      this.mark(f[k]);
    }
    water.move(x - k, view.renderer, view.camera);
  }
  /** Where a cell of the window is in the scene. */
  spotOf(i: number): [number, number] {
    const { window: w, meta: { size_m: S, grid: { cell_m: cell } } } = this.first, n = (w.wide ?? S) / cell;
    return [w.x + ((i % n) + 0.5) * cell - S / 2, S / 2 - (w.y + (w.tall ?? S) - (Math.floor(i / n) + 0.5) * cell)];
  }
  /** Fly to a flooded road: the longest stretch, unless a shorter one is much nearer. Looking along its creek, trees hide less of it. */
  visit() {
    const { frame: f, lines: l, view } = this, { target } = view.controls, half = this.first.meta.size_m / 2;
    if (!f?.shut.length || !l) return;
    const stretch = new Map<number, number[]>();
    for (const i of f.shut) stretch.set(this.signOf.get(i)!, [...(stretch.get(this.signOf.get(i)!) ?? []), i]);
    const worth = (s: number[]) => {
      const [x, z] = this.spotOf(s[0]);
      return s.length / (1 + Math.hypot(x - target.x, z - target.z) / 2000);
    };
    const best = [...stretch.values()].reduce((a, b) => (worth(b) > worth(a) ? b : a)), [x, z] = this.spotOf(best[best.length >> 1]);
    // The creek beside it, and which way that runs over the next 50 m or so.
    let k = 0, near = Infinity;
    l.x.forEach((v, j) => {
      const d = Math.hypot(v - half - x, half - l.y[j] - z);
      if (d < near) [k, near] = [j, d];
    });
    let to = k;
    for (let j = 0; j < 6 && l.next[to] >= 0; j++) to = l.next[to];
    const back = view.camera.position.clone().sub(target).setY(0), run = back.clone().set(l.x[to] - l.x[k], 0, l.y[k] - l.y[to]);
    if (run.length() > 1) back.copy(run.dot(back) < 0 ? run.negate() : run); // whichever end is less of a turn
    const { terrain } = view, aim = target.clone().set(x, terrain.heightAt(x, z), z), at = aim.clone().add(back.setLength(AWAY * Math.cos(DOWN)));
    view.flyTo(at.setY(Math.max(aim.y + AWAY * Math.sin(DOWN), terrain.heightAt(at.x, at.z) + 30)), aim);
  }
  /** Say which roads are under water, for the ground to draw it on (floodwater.ts), with a sign over each stretch. */
  private mark(f: FloodFrame | null) {
    const { overlay } = this.view.terrain, out = overlay.image.data as Uint8Array, was = this.marked, now = f?.shut ?? [];
    this.marked = f;
    if (!was?.shut.length && !now.length) return;
    for (const i of was?.shut ?? []) out[4 * i] = 0;
    for (const i of now) out[4 * i] = 255;
    overlay.clearUpdateRanges();
    overlay.needsUpdate = true;
    for (const i of now) {
      if (this.signOf.has(i)) continue;
      const [x, z] = this.spotOf(i), near = [...new Set(this.signOf.values())].find((k) => {
        const [a, b] = this.spotOf(k);
        return Math.hypot(a - x, b - z) < TOGETHER;
      });
      this.signOf.set(i, near ?? i);
    }
    this.signs.set([...new Set(Array.from(now, (i) => this.signOf.get(i)!))].map((i) => {
      const [x, z] = this.spotOf(i);
      return [x, this.view.terrain.heightAt(x, z) + 1, z];
    }));
  }

  dispose() {
    this.mark(null);
    this.worker.terminate();
    for (const part of [this.water, this.rain, this.signs]) {
      part?.mesh.removeFromParent();
      part?.dispose();
    }
  }
}
