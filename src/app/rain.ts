// A storm on the canyon: runs the rain worker, and puts its water, its rain and what they do on the view. What starts it and what's
// said about it is in storm.ts.
import wet from "../../data/wet-places.json?url";
import creeks from "../../data/creeks.bin?url";
import soil from "../../data/soil.png?url";
import mixes from "../../data/soil.json?url";
import type { FirstLook } from "../map/load.ts";
import { FloodWater } from "../scene/floodwater.ts";
import { Rainfall } from "../scene/rainfall.ts";
import type { View } from "../scene/view.ts";
import type { FloodFrame, FloodSpec, Result } from "../sim/rain/flood.ts";
import type { FromRain, ToRain } from "../sim/rain/messages.ts";
import type { FloodPlan } from "../sim/rain/protect.ts";

/** Roads under water, and homes with no way out: the same purple as in a fire. */
const UNDER = [235, 62, 48, 235], CUT = [196, 92, 214, 230];

export class RainScene {
  /** Pictures of the flood so far, evenly apart. */
  frames: FloodFrame[] = [];
  /** Seconds into the storm being shown, and until it's all over. */
  now = 0;
  end = 0;
  /** Whether Tollgate Canyon itself is in this part of the map. */
  canyon = true;
  /** What it comes to, once it's worked out to the end. */
  result: Result | null = null;
  /** What other plans would come to, by name. */
  readonly tried = new Map<string, Result>();
  onFailed: (why: string) => void = () => {};
  private readonly worker = new Worker(new URL("../sim/rain/rain.worker.ts", import.meta.url), { type: "module" });
  private readonly view: View;
  private readonly rain: Rainfall;
  private readonly buildings: number;
  private water: FloodWater | null = null;
  private readonly ready: Promise<void>;
  /** Seconds of real time, for ripples and drops. */
  private readonly clock = { value: 0 };
  private run = 0;
  /** The number of the run that began this storm. Later ones are the same storm with other plans. */
  private storm = 0;
  /** Pictures of another plan, until there are enough to take over from the ones on show. */
  private next: FloodFrame[] | null = null;
  private shown: FloodFrame | null = null;
  private marked: FloodFrame | null = null;

  constructor(view: View, first: FirstLook, dir: string) {
    this.view = view;
    this.buildings = first.features.buildings.length;
    this.rain = new Rainfall(this.clock);
    view.add(this.rain.mesh);
    const at = (f: string) => new URL(f, location.href).href;
    this.ready = new Promise((done) => {
      this.worker.onmessage = ({ data: m }: MessageEvent<FromRain>) => {
        if (m.type === "ready") {
          this.water = new FloodWater(m.lines, first.meta.size_m / 2, view.terrain.zero, this.clock);
          view.add(this.water.mesh);
          this.canyon = m.canyon;
          done();
        } else if (m.type === "failed") this.onFailed(m.message);
        else if (m.type === "tried") {
          if (m.run === this.storm) this.tried.set(m.id, m.result);
        } else if (m.run !== this.run) return;
        else if (m.type === "frame") {
          (this.next ?? this.frames).push(m.frame);
          this.end = m.end;
          if (this.next && m.frame.t > this.now) this.swap();
        } else {
          this.swap();
          this.result = m.result;
        }
      };
      this.worker.onerror = (e) => this.onFailed(e.message);
    });
    this.tell({ type: "load", dir: at(dir), window: first.window, files: { wet: at(wet), creeks: at(creeks), soil: at(soil), mixes: at(mixes) } });
  }
  private tell(m: ToRain) {
    this.worker.postMessage(m);
  }
  private swap() {
    if (this.next) this.frames = this.next;
    this.next = this.shown = null;
  }

  /** Start a storm from its first drop, and see what the other plans would come to. */
  async start(spec: FloodSpec, plan: FloodPlan, tries: Record<string, FloodPlan>) {
    const mine = (this.storm = ++this.run);
    this.frames = [];
    this.next = this.shown = this.result = null;
    this.tried.clear();
    this.now = 0;
    await this.ready;
    if (mine !== this.run) return;
    this.tell({ type: "run", run: mine, spec, plan });
    for (const [id, p] of Object.entries(tries)) this.tell({ type: "try", run: mine, id, plan: p });
  }
  /** The same storm with another plan in force. */
  plan(plan: FloodPlan) {
    this.next = [];
    this.result = null;
    this.tell({ type: "plan", run: ++this.run, plan });
  }
  stop() {
    this.storm = -1;
    this.run++;
    this.frames = [];
    this.next = this.shown = this.result = null;
    this.now = this.end = 0;
    this.tell({ type: "stop" });
    if (this.water) this.water.mesh.visible = false;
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
    const f = this.frames, last = f.length - 1, { water, view: { camera } } = this;
    if (last < 1 || !water) return;
    const step = f[1].t, x = Math.min(last, Math.max(0, this.now / step)), k = Math.min(last - 1, Math.floor(x));
    this.now = x * step;
    if (f[k] !== this.shown) {
      this.shown = f[k];
      water.show(f[k].flow, f[k + 1].flow);
      this.rain.set(f[k + 1].rate, [2, 1], 0.7);
      this.mark(f[k]);
    }
    water.mesh.visible = true;
    water.move(x - k, (2 * Math.tan((camera.fov * Math.PI) / 360)) / this.view.canvas.clientHeight);
  }
  /** Colour the roads that are under water and the homes with no way out. */
  private mark(f: FloodFrame | null) {
    const { overlay } = this.view.terrain, out = overlay.image.data as Uint8Array, was = this.marked;
    this.marked = f;
    for (const i of was?.shut ?? []) out[4 * i + 3] = 0;
    for (const i of f?.shut ?? []) out.set(UNDER, 4 * i);
    if (was?.shut.length || f?.shut.length) {
      overlay.clearUpdateRanges();
      overlay.needsUpdate = true;
    }
    if (!was?.cut.length && !f?.cut.length) return;
    const marks = new Uint8Array(4 * this.buildings);
    for (const k of f?.cut ?? []) marks.set(CUT, 4 * k);
    this.view.buildings.setMarks(marks);
  }

  dispose() {
    this.mark(null);
    this.worker.terminate();
    for (const part of [this.water, this.rain]) {
      part?.mesh.removeFromParent();
      part?.dispose();
    }
  }
}
