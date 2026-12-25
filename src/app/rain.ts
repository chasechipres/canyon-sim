// A storm on the canyon: runs the rain worker and puts its water and rain on the view. It has no buttons of its own. The screens
// that use it load it with import(), so none of it, or its data, is fetched before someone picks a storm.
import wet from "../../data/wet-places.json?url";
import creeks from "../../data/creeks.bin?url";
import soil from "../../data/soil.png?url";
import mixes from "../../data/soil.json?url";
import atlas from "../../data/atlas14.json";
import type { Meta } from "../map/decode.ts";
import type { Window } from "../map/window.ts";
import { FloodWater } from "../scene/floodwater.ts";
import { Rainfall } from "../scene/rainfall.ts";
import type { View } from "../scene/view.ts";
import type { Atlas14 } from "../sim/rain/atlas14.ts";
import type { FloodSpec, Result } from "../sim/rain/flood.ts";
import type { FloodFrame, FromRain, ToRain } from "../sim/rain/messages.ts";

export { atlasStorm, depth, listed } from "../sim/rain/atlas14.ts";
export { NO_PLAN } from "../sim/rain/protect.ts";
export { SIZES } from "../sim/rain/culverts.ts";
export const ATLAS = atlas as Atlas14;

export class RainScene {
  /** Pictures of the flood so far, one every 5 minutes of storm. */
  frames: FloodFrame[] = [];
  /** Seconds into the storm being shown, and until it's all over. */
  now = 0;
  end = 0;
  onFrame: (f: FloodFrame) => void = () => {};
  onDone: (r: Result) => void = () => {};
  onFailed: (why: string) => void = () => {};
  private readonly worker = new Worker(new URL("../sim/rain/rain.worker.ts", import.meta.url), { type: "module" });
  private readonly view: View;
  private readonly rain: Rainfall;
  private water: FloodWater | null = null;
  private readonly ready: Promise<void>;
  /** Seconds of real time, for ripples and drops. */
  private readonly clock = { value: 0 };
  private run = 0;
  private shown = -1;

  constructor(view: View, meta: Meta, window: Window, dir: string) {
    this.view = view;
    this.rain = new Rainfall(this.clock);
    view.add(this.rain.mesh);
    const at = (f: string) => new URL(f, location.href).href;
    this.ready = new Promise((done) => {
      this.worker.onmessage = ({ data: m }: MessageEvent<FromRain>) => {
        if (m.type === "ready") {
          this.water = new FloodWater(m.lines, meta.size_m / 2, view.terrain.zero, this.clock);
          view.add(this.water.mesh);
          done();
        } else if (m.type === "failed") this.onFailed(m.message);
        else if (m.run !== this.run) return;
        else if (m.type === "done") this.onDone(m.result);
        else {
          this.frames.push(m.frame);
          this.end = m.end;
          this.onFrame(m.frame);
        }
      };
      this.worker.onerror = (e) => this.onFailed(e.message);
    });
    this.tell({ type: "load", dir: at(dir), window, files: { wet: at(wet), creeks: at(creeks), soil: at(soil), mixes: at(mixes) } });
  }
  private tell(m: ToRain) {
    this.worker.postMessage(m);
  }

  /** Start a storm from its first drop. */
  async start(spec: FloodSpec) {
    const mine = ++this.run;
    this.frames = [];
    this.now = 0;
    this.shown = -1;
    await this.ready;
    if (mine === this.run) this.tell({ type: "run", run: mine, spec });
  }

  /** Show the storm at `now`. Call it for every picture drawn, after moving `now` on; `dt` is the seconds since the last one. It waits
   * for the worker if it has to. */
  draw(dt: number) {
    this.clock.value += dt;
    const f = this.frames, last = f.length - 1;
    if (last < 1 || !this.water) return;
    const step = f[1].t - f[0].t, x = Math.min(last, Math.max(0, this.now / step)), k = Math.min(last - 1, Math.floor(x));
    this.now = x * step;
    if (k !== this.shown) {
      this.shown = k;
      this.water.show(f[k].flow, f[k + 1].flow);
      this.rain.set(f[k + 1].rate);
    }
    const c = this.view.camera;
    this.water.move(x - k, (2 * Math.tan((c.fov * Math.PI) / 360)) / innerHeight);
  }

  dispose() {
    this.worker.terminate();
    for (const part of [this.water, this.rain]) {
      part?.mesh.removeFromParent();
      part?.dispose();
    }
  }
}
