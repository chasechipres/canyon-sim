// The fire being watched: its settings, the worker running it, and the moment on screen. The simulation runs a little
// ahead of the picture, so going back is instant. Any change runs the fire again from the start with the same luck.
import type { FireEvent, Stats } from "../sim/fire.ts";
import type { PastFire } from "../map/pastFire.ts";
import type { Window } from "../map/window.ts";
import type { Shift } from "../sim/response.ts";
import type { Route } from "../sim/routes.ts";
import type { Frame, FromSim, Inspection, RunSpec, ToSim, WindField } from "../sim/messages.ts";

export const LONGEST = 24 * 3600;

interface Track {
  run: number;
  frame: Frame | null;
  stats: Stats[];
  events: FireEvent[];
  shifts: Shift[];
}
const blank = (run: number): Track => ({ run, frame: null, stats: [], events: [], shifts: [] });

export class Session {
  spec: RunSpec;
  /** Seconds into the fire now on screen. */
  now = 0;
  /** The latest moment that has been on screen, so going back doesn't hide what's already been seen. */
  seen = 0;
  playing = false;
  /** Fire seconds per real second. */
  speed = 300;
  ready = false;
  private readonly waiting: (() => void)[] = [];
  /** Shown track, and the one still catching up after a change. */
  private shown = blank(0);
  private coming: Track | null = null;
  private runs = 0;
  private asks = 0;
  private readonly answers = new Map<number, (s: Inspection) => void>();
  private readonly worker: Worker;
  private asked = 0;

  onReady: () => void = () => {};
  onFrame: (f: Frame) => void = () => {};
  onWind: (w: WindField) => void = () => {};
  onFailed: (why: string) => void = () => {};
  /** The answer to askRoutes, unless the fire has been run again since. */
  onRoutes: (r: Route[]) => void = () => {};

  private readonly dir: string;

  constructor(spec: RunSpec, dir: string, window: Window) {
    this.spec = spec;
    this.dir = dir;
    this.worker = new Worker(new URL("../sim/worker.ts", import.meta.url), { type: "module" });
    this.worker.onerror = (e) => this.onFailed(e.message || "the simulation stopped");
    this.worker.onmessage = (e: MessageEvent<FromSim>) => this.hear(e.data);
    this.send({ type: "load", dir, window });
  }
  /** Simulate somewhere else on the map, with no fire yet unless `c` has one. With a past fire, on the plants from
   * before it. */
  move(window: Window, c: Pick<RunSpec, "plan" | "tags"> & Partial<RunSpec>, past?: PastFire) {
    this.spec = { ...this.spec, winds: undefined, crews: undefined, starts: [], ...c };
    this.now = this.seen = 0;
    this.playing = this.ready = false;
    this.coming = null;
    this.shown = blank(++this.runs); // whatever the old place still sends is ignored
    this.send({ type: "load", dir: this.dir, window, past });
  }
  private send(m: ToSim) {
    this.worker.postMessage(m);
  }

  private hear(m: FromSim) {
    switch (m.type) {
      case "ready":
        this.ready = true;
        this.waiting.splice(0).forEach((go) => go());
        this.rerun();
        this.onReady();
        break;
      case "failed": this.onFailed(m.why); break;
      case "wind": if (m.run === this.runs) this.onWind(m); break;
      case "inspect":
        this.answers.get(m.ask)?.(m.spot);
        this.answers.delete(m.ask);
        break;
      case "routes": if (m.run === this.shown.run) this.onRoutes(m.routes); break;
      case "frame": {
        const track = this.coming ?? this.shown;
        if (m.run !== track.run) return;
        track.frame = m;
        track.stats.push(...m.stats);
        track.events.push(...m.events);
        track.shifts.push(...m.shifts);
        if (this.coming && m.t + 1e-6 < this.now) return; // keep the old picture until the new run catches up
        if (this.coming) {
          this.shown = this.coming;
          this.coming = null;
        }
        this.onFrame(m);
        break;
      }
    }
  }

  /** Run the fire again with the settings as they are now. */
  rerun() {
    if (!this.ready) return;
    if (!this.now) this.seen = 0; // from the beginning again
    this.coming = blank(++this.runs);
    this.asked = 0;
    this.send({ type: "run", run: this.runs, spec: this.spec });
    this.ask();
  }
  /** Change settings and run again. */
  change(c: Partial<RunSpec>) {
    this.spec = { ...this.spec, ...c };
    this.rerun();
  }

  /** Light a fire at the moment on screen. */
  ignite(col: number, row: number) {
    const t = this.spec.starts.length ? Math.ceil(this.now / 60) * 60 : 0;
    if (!this.spec.starts.length) this.now = this.seen = 0;
    this.spec.starts = [...this.spec.starts.filter((s) => s.t <= t), { t, col, row }];
    this.playing = true;
    this.rerun();
  }
  /** Put the fires out and start with a clean canyon. */
  clear() {
    this.spec.starts = [];
    this.now = this.seen = 0;
    this.playing = false;
    this.rerun();
  }

  tick(dt: number) {
    if (!this.playing || this.coming || !this.shown.frame) return;
    this.now = Math.min(this.now + dt * this.speed, this.ahead, LONGEST);
    this.seen = Math.max(this.seen, this.now);
    if (this.now >= LONGEST) this.playing = false;
    this.ask();
  }
  seek(t: number) {
    this.now = Math.max(0, Math.min(t, this.ahead));
    this.seen = Math.max(this.seen, this.now);
  }
  private ask() {
    if (!this.ready || !this.spec.starts.length) return;
    const t = Math.min(LONGEST, Math.ceil((this.now + (this.playing ? 2.5 * this.speed : 0)) / 60) * 60);
    if (t <= this.asked) return;
    this.asked = t;
    this.send({ type: "until", t });
  }

  /** Ask the way the fire's front came. */
  askRoutes(heads: [number, number][]) {
    this.send({ type: "routes", heads });
  }
  /** Changes when another fire is shown. */
  get shownRun(): number {
    return this.shown.run;
  }

  /** How far the simulation has got, s. */
  get ahead(): number {
    return this.shown.frame?.t ?? 0;
  }
  get catchingUp(): boolean {
    return this.coming !== null && this.spec.starts.length > 0;
  }
  get stats(): Stats | null {
    const { stats } = this.shown;
    return stats[Math.min(stats.length - 1, Math.floor(this.now / 60 + 1e-6))] ?? null;
  }
  get history(): readonly Stats[] {
    return this.shown.stats;
  }
  get events(): readonly FireEvent[] {
    return this.shown.events;
  }
  /** What the firefighters did, every few minutes since the first came. A new list for every run. */
  get shifts(): readonly Shift[] {
    return this.shown.shifts;
  }
  get frame(): Frame | null {
    return this.shown.frame;
  }

  async inspect(col: number, row: number): Promise<Inspection> {
    if (!this.ready) await new Promise<void>((go) => this.waiting.push(go));
    const ask = ++this.asks;
    return new Promise((ok) => {
      this.answers.set(ask, ok);
      this.send({ type: "inspect", ask, col, row });
    });
  }
}
