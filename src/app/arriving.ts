// The canyon is still loading. Until moving around is smooth, the drawing from index.html stays up over it and nothing can be moved or pressed:
// a drag that jerks looks broken, and the loading goes quicker when nobody has to be drawn for (scene/share.ts). Its lines light up from the
// bottom as files come, and then the real view fades in under them, from the same spot. Nobody is kept out for good.
import { files } from "../map/files.ts";
import { h } from "./dom.ts";

/** Seconds: pictures have to keep coming this quickly, for this long in a row. A screen that asks for 30 a second is quick enough. */
const QUICK = 0.04, EVEN = 0.6;
/** Seconds: a slow device that never gets there is as ready as it'll be this long after the last file. With nothing new for a while, whatever is
 * missing hangs. And it never takes longer than MOST, on the slowest line. Estimates. */
const PATIENCE = 5, STUCK = 10, MOST = 40;

/** Whether it has arrived. No browser here. */
export class Arrival {
  private t = 0;
  private even = 0;
  private since = 0;
  private still = 0;
  private had = -1;
  /** @param dt seconds since the last picture  @param here everything for this view has come  @param files how many files have, so far
   *  @param patience how long to wait for quick pictures once everything has
   *  @returns "ready", or "late" when it's open before that, or null while it's still loading */
  turn(dt: number, here: boolean, files: number, patience = PATIENCE): "ready" | "late" | null {
    this.t += dt;
    this.still = files === this.had ? this.still + dt : 0;
    this.had = files;
    if (here) {
      this.since += dt;
      this.even = dt < QUICK ? this.even + dt : 0;
      if (this.even >= EVEN || this.since >= patience) return "ready";
    }
    return this.still >= STUCK || this.t >= MOST ? "late" : null;
  }
}

/** How many files the opening view takes, about, on a phone and on a computer, and how many of them are the detailed models. Counted in Chrome, December 27, 2026. */
export const FILES = { light: 225, full: 300, models: 36 };
/** The share of the lines that's lit: the app itself has come, which is the first of it, then file by file, and the last bit is for
 * everything to move smoothly. */
export const lit = (here: number, all: number) => 0.06 + 0.88 * Math.min(1, here / all);

const HELD = ["keydown", "wheel", "touchmove", "gesturestart", "gesturechange"];

/** Hold everything until it has arrived. Made before anything else listens, so that no key gets past it. */
export class Gate {
  private readonly sign = document.getElementById("loading")!;
  private readonly parts = ["view", "ui"].map((id) => document.getElementById(id)!);
  private readonly it = new Arrival();
  private readonly state: () => { here: boolean };
  private readonly onOpen: (late: boolean) => void;
  private last = 0;
  private rescue = 0;
  open = false;
  /** How many files it takes, about. */
  all = FILES.full;
  /** Seconds to wait for quick pictures once everything is here. */
  patience = PATIENCE;
  /** Waits until people can move. */
  readonly opened: Promise<void>;
  private free = () => {};

  /** @param onOpen called once, when people can move. `late`: something is still missing */
  constructor(state: () => { here: boolean }, onOpen: (late: boolean) => void) {
    this.state = state;
    this.onOpen = onOpen;
    this.opened = new Promise((ok) => (this.free = ok));
    for (const p of this.parts) p.inert = true;
    for (const e of HELD) addEventListener(e, this.stop, { capture: true, passive: false });
    files.more = () => this.light(lit(files.here, this.all));
    files.more();
  }
  private light(share: number) {
    this.sign.style.setProperty("--lit", share.toFixed(3));
  }
  private readonly stop = (e: Event) => {
    e.stopImmediatePropagation();
    if (e.type !== "keydown" && e.cancelable) e.preventDefault(); // the browser's own keys still work, but a pinch mustn't zoom the page
  };
  /** The canyon is up, behind the drawing. */
  show() {
    this.sign.classList.add("over");
    this.last = performance.now();
    this.rescue = window.setTimeout(() => this.go(true), MOST * 1000); // even if nothing is drawn any more
  }
  /** Every picture. */
  tick() {
    if (this.open || !this.rescue) return;
    const now = performance.now(), { here } = this.state();
    // A page that was put away for a while has no picture to be late with.
    const how = this.it.turn(Math.min(1, (now - this.last) / 1000), here, files.here, this.patience);
    this.last = now;
    if (how) this.go(how === "late");
  }
  private go(late: boolean) {
    if (this.open) return;
    this.open = true;
    clearTimeout(this.rescue);
    for (const e of HELD) removeEventListener(e, this.stop, { capture: true });
    for (const p of this.parts) p.inert = false;
    files.more = () => {};
    this.light(1);
    this.sign.classList.add("done");
    // The drawing is of the opening view only: whoever moves on before it has faded shouldn't take it along.
    for (const e of ["pointerdown", "wheel", "keydown"]) addEventListener(e, () => this.sign.classList.add("off"), { capture: true, once: true, passive: true });
    // Heard, not seen.
    const heard = h("p", { className: "heard", role: "status" });
    document.body.append(heard);
    setTimeout(() => (heard.textContent = "The canyon is ready"), 100);
    setTimeout(() => heard.remove(), 4000);
    this.onOpen(late);
    this.free();
  }
}
