// What explains a fire, in parts that each open when they're asked for. All start closed. Fetched as one piece after the
// first view, so it doesn't hold that up.
//
//   charts   a drawer over the timeline: acres burned, spread speed, the ground along the path
//   moments  key moments marked on the timeline and listed in the drawer
//   path     the way the fire's front came, on the map, with times
//   layers   the panel that shows, hides and fades what's on the map. The only part that's of use without a fire.
//
// open(part, true) opens one from anywhere. The timeline itself shows up with the first fire, and has a button for charts;
// the drawer has buttons for the rest. `panel` is the layers panel, to be put where the page wants it.
import "./explain.css";
import { layers } from "./layers.ts";
import type { App } from "./state.ts";
import { timeline } from "./timeline.ts";
import { Trace } from "./trace.ts";

export type Part = "charts" | "moments" | "path" | "layers";
export interface Explain {
  panel: HTMLElement;
  isOpen(part: Part): boolean;
  open(part: Part, on: boolean): void;
  /** A part opened or closed, however that came about. */
  onOpen: (part: Part, on: boolean) => void;
  tick(): void;
  /** Whether a tap was on something drawn over the map, and has been dealt with. */
  tap(x: number, y: number): boolean;
  /** The person took hold of the map. */
  moved(): void;
}

export function explain(app: App, page: HTMLElement): Explain {
  const opened = { charts: false, moments: false }, trace = new Trace(app), list = layers(app, trace);
  const it: Explain = {
    panel: list.el,
    isOpen: (part) => (part === "layers" ? !list.el.hidden : part === "path" ? list.isOn("path") : opened[part]),
    open(part, on) {
      if (it.isOpen(part) === on) return;
      if (part === "layers") list.el.hidden = !on;
      else if (part === "path") list.turn("path", on);
      else bar[part]((opened[part] = on));
      it.onOpen(part, on);
    },
    onOpen: () => {},
    tick() {
      bar.tick();
      list.tick();
    },
    tap: (x, y) => trace.tap(x, y),
    moved: () => trace.unmark(),
  };
  const bar = timeline(app, trace, it);
  app.view.onDrawn = () => trace.tick();
  page.prepend(trace.canvas);
  page.append(bar.el);
  return it;
}
