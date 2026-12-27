// The sign that the canyon is still loading. It's there from the first look until moving around is smooth, and never longer than MOST.
import { h } from "./dom.ts";

/** Seconds: pictures have to keep coming evenly for this long; how long after the last file it stays for ground that's still coming, as
 * it always is for someone on the move; and how long it stays at the very most, whatever hangs. */
const EVEN = 0.5, PATIENCE = 8, MOST = 45;
/** A picture that took longer than this, s, showed as a jerk. A slow device that's always slower than that is as ready as it'll be after PATIENCE. */
const JERK = 0.05;

/** Whether it has arrived. No browser here. */
export class Arrival {
  private t = 0;
  private even = 0;
  private since = 0;
  /** @param dt seconds since the last picture  @param fetched every file for the look is here  @param settled so is everything in this view
   *  @returns whether it's done */
  turn(dt: number, fetched: boolean, settled: boolean): boolean {
    this.t += dt;
    if (fetched) this.since += dt;
    this.even = fetched && settled && dt < JERK ? this.even + dt : 0;
    return this.even >= EVEN || this.since >= PATIENCE || this.t >= MOST;
  }
}

/** Put the sign up. `state` says how far it is, and `done` is called once, when the sign goes. */
export function arriving(state: () => { fetched: boolean; settled: boolean }, done: () => void): { tick: () => void } {
  const words = h("span", {}, "Loading the canyon"), sign = h("div", { id: "arriving", role: "status" }, h("i", { className: "ring" }), words), it = new Arrival();
  document.getElementById("ui")!.append(sign);
  let last = performance.now(), gone = false;
  const go = () => {
    if (gone) return;
    gone = true;
    clearTimeout(rescue);
    sign.className = "done";
    words.textContent = "The canyon has loaded"; // heard, not seen
    setTimeout(() => sign.remove(), 3000);
    done();
  };
  const rescue = setTimeout(go, MOST * 1000); // even if nothing is drawn any more
  return {
    tick() {
      if (gone) return;
      const now = performance.now(), { fetched, settled } = state();
      // A page that was put away for a while has no picture to be late with.
      if (it.turn(Math.min(1, (now - last) / 1000), fetched, settled)) go();
      last = now;
    },
  };
}
