// A small panel for trying the new smoke on a real device: which smoke is drawn, how fast, and a button to swap them.
// In the smoke test build only: `SMOKE_TEST=1 npm run demo`.
import type { View } from "../scene/view.ts";
import { h } from "./dom.ts";

declare const __SMOKE_TEST__: boolean;
export const SMOKE_TEST = typeof __SMOKE_TEST__ !== "undefined" && __SMOKE_TEST__;

export function smokeTest(view: View): { panel: HTMLElement; tick: () => void } {
  const which = h("b", {}, "Smoke: loading"), speed = h("small", {}), other = h("small", {}), why = h("small", {});
  /** The last steady speed of each, pictures a second. */
  const last = { new: 0, today: 0 };
  let since = performance.now(), pictures = 0, seconds = 0, was: boolean | null = null, busy = false;
  const swap = h("button", { onclick: async () => {
    if (busy) return;
    busy = true;
    if (view.layer3d) view.simpler("you switched to it");
    else await view.fuller(true); // asked for by hand: keep it however slow
    busy = false;
    draw();
  } });
  const draw = () => {
    const on = view.full, ready = view.layer3d, soft = view.sharpness, pc = (v: number) => `${Math.round(100 * v)}%`;
    which.textContent = on ? "New smoke is on" : ready ? "New smoke is ready" : "Today's smoke";
    which.className = on ? "on" : ready ? "" : "off";
    why.textContent = on ? `Picture at ${pc(soft.picture)} sharpness, smoke at ${pc(soft.smoke)}` : ready ? "It shows once something burns" : `Because ${view.whySimple}`;
    swap.textContent = ready ? "Show today's smoke" : "Show the new smoke";
    const a = [last.new && `new ${last.new}`, last.today && `today's ${last.today}`].filter(Boolean);
    other.textContent = a.length === 2 ? `So far: ${a.join(", ")}` : "";
  };
  draw();
  return {
    panel: h("div", { className: "chip smoke-test" }, h("div", {}, which, speed, other, why), swap),
    tick() {
      pictures++;
      const now = performance.now(), took = now - since;
      if (took < 1000) return;
      const rate = Math.round((1000 * pictures) / took), on = view.full;
      since = now;
      pictures = 0;
      seconds = on === was ? seconds + 1 : 0; // the first seconds after a swap are for warming up
      was = on;
      speed.textContent = `${rate} pictures a second`;
      if (seconds >= 3 && took < 3000 && !document.hidden) last[on ? "new" : "today"] = rate;
      draw();
    },
  };
}
