// The fire being watched: its settings, the worker running it, and the moment on screen. The simulation runs a little
// ahead of the picture, so going back is instant. Any change runs the fire again from the start with the same luck.
import type { FireEvent, Stats } from "../sim/fire.ts";
import type { PastFire } from "../map/pastFire.ts";
import type { Window } from "../map/window.ts";
import { add, moved, movedFrame, movedStep, noFire, type Grown } from "../sim/frame.ts";
import { moveShift, type Shift } from "../sim/response.ts";
import type { Frame, FromSim, Inspection, RunSpec, ToSim, WindField } from "../sim/messages.ts";
import { shiftWinds } from "../sim/windField.ts";

/** A fire runs for a week at most: as long as the ready-made days' weather goes on, and longer than most real ones of this size
 * take to be stopped. In weather that never changes a day is enough. */
export const LONGEST = 7 * 86400, UNCHANGING = 86400;
/** Seconds of watching the simulation keeps ahead by: a big fire takes longer to work out than a small one, so the work is
 * done while it's small. At least this many fire seconds. */
const LEAD = 10, LEAST = 1800;
/** Closer than this many seconds of watching to what's been worked out, playing slows down instead of stopping and starting. */
const EASE = 0.7;
/** How much of what's ahead can be dragged to, in seconds of watching. */
const PEEK = 2.5;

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
  /** The fire needs this bigger window. Answer with grow(), or stay() if it can't be had. */
  onCramped: (to: Window) => void = () => {};
  /** The land past the window's edge couldn't be fetched, so the fire stops there. */
  onStuck: (why: string) => void = () => {};
  /** Times the window has grown since the last move, and how it grew last. */
  private times = 0;
  private last: Grown | null = null;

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
    this.now = this.far = 0;
    this.playing = this.ready = false;
    this.coming = null;
    this.shown = blank(++this.runs); // whatever the old place still sends is ignored
    this.times = 0;
    this.last = null;
    this.send({ type: "load", dir: this.dir, window, past });
  }
  /** Carry on with the same fire in a bigger window. The plan and tags are the bigger window's. */
  grow(window: Window, by: Grown, c: Pick<RunSpec, "plan" | "tags">) {
    const { dc, dr } = by, { starts, winds } = this.spec;
    this.spec = { ...this.spec, ...c, winds: shiftWinds(winds, dc, dr), starts: starts.map((s) => ({ ...s, col: s.col + dc, row: s.row + dr })) };
    this.times++;
    this.last = by;
    for (const t of [this.shown, this.coming]) if (t) {
      t.events = t.events.map((e) => moved(e, dc, dr));
      t.shifts = t.shifts.map((s) => moveShift(s, dc, dr));
      if (t.frame) t.frame = movedFrame(t.frame, by);
    }
    if (this.shown.frame) this.onFrame(this.shown.frame);
    this.send({ type: "grow", window, spec: this.spec });
  }
  /** Which run this is: any change starts another. */
  get run(): number {
    return this.runs;
  }
  stay() {
    this.send({ type: "stay" });
  }
  private send(m: ToSim) {
    this.worker.postMessage(m);
  }

  private hear(got: FromSim) {
    let m = got;
    if (m.type === "step" && m.grown < this.times && this.last) m = movedStep(m, this.last); // sent just before it heard
    switch (m.type) {
      case "ready":
        this.ready = true;
        this.waiting.splice(0).forEach((go) => go());
        this.rerun();
        this.onReady();
        break;
      case "failed": this.onFailed(m.why); break;
      case "wind": if (m.run === this.runs && m.grown === this.times) this.onWind(m); break;
      case "cramped": if (m.run === this.runs) this.onCramped(m.window); break;
      case "stuck": this.onStuck(m.why); break;
      case "inspect":
        this.answers.get(m.ask)?.(m.spot);
        this.answers.delete(m.ask);
        break;
      case "step": {
        const track = this.coming ?? this.shown;
        if (m.run !== track.run) return;
        add((track.frame ??= noFire(m.run, m.n, m.rows)), m);
        track.stats.push(...m.stats);
        track.events.push(...m.events);
        track.shifts.push(...m.shifts);
        if (this.coming && m.t + 1e-6 < this.now) return; // keep the old picture until the new run catches up
        if (this.coming) {
          this.shown = this.coming;
          this.coming = null;
        }
        this.onFrame(track.frame);
        break;
      }
    }
  }

  /** Run the fire again with the settings as they are now. */
  rerun() {
    if (!this.ready) return;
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
    if (!this.spec.starts.length) this.now = 0;
    this.spec.starts = [...this.spec.starts.filter((s) => s.t <= t), { t, col, row }];
    this.playing = true;
    this.rerun();
  }
  /** Put the fires out and start with a clean canyon. */
  clear() {
    this.spec.starts = [];
    this.now = this.far = 0;
    this.playing = false;
    this.rerun();
  }

  tick(dt: number) {
    if (!this.playing || this.coming || !this.shown.frame) return;
    const { end } = this, pace = this.ahead >= end ? this.speed : Math.min(this.speed, (this.ahead - this.now) / EASE);
    this.now = Math.min(this.now + dt * pace, this.ahead, end);
    this.far = Math.max(this.far, this.now + PEEK * this.speed);
    if (this.now >= end) this.playing = false;
    this.ask();
  }
  /** When there's nothing more to run: the weather ends, or the fire has gone out by itself, s. */
  get end(): number {
    const { weather, start, starts } = this.spec, last = (this.coming ?? this.shown).stats.at(-1);
    if (last?.out && starts.length && last.t >= starts.at(-1)!.t) return last.t;
    return Array.isArray(weather) && weather.length ? Math.max(3600, Math.min(LONGEST, Math.floor((weather.at(-1)!.time.getTime() - start) / 60e3) * 60)) : UNCHANGING;
  }
  seek(t: number) {
    this.now = Math.max(0, Math.min(t, this.ahead));
  }
  private ask() {
    if (!this.ready || !this.spec.starts.length) return;
    const t = Math.min(this.end, Math.ceil((this.now + (this.playing ? Math.max(LEAD * this.speed, LEAST) : 0)) / 60) * 60);
    if (t <= this.asked) return;
    this.asked = t;
    this.send({ type: "until", t });
  }

  /** As far as has been watched, and a little further: where the bar ends. */
  private far = 0;
  get reached(): number {
    return Math.min(this.far, this.ahead);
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
