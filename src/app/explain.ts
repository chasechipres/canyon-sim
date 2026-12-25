// What explains a fire, in parts that each open when they're asked for. All start closed, and come with the wildfire
// (wildfire.ts), so the first view doesn't wait for them.
//
//   charts   a drawer on the timeline: acres burned, spread speed, the ground along the path
//   moments  key moments marked on the timeline and listed in the drawer
//   path     the way the fire's front came, on the map, with times
//
// open(part, true) opens one from anywhere. The timeline shows up with the fire and has a button for charts; the drawer has
// buttons for the rest. `layers` is the list that shows, hides and fades what's on the map, folded, for a step to hold.
import "./explain.css";
import { layers } from "./layers.ts";
import type { App } from "./state.ts";
import { timeline } from "./timeline.ts";
import { Trace } from "./trace.ts";

export type Part = "charts" | "moments" | "path";
export interface Explain {
  bar: HTMLElement;
  layers: HTMLElement;
  isOpen(part: Part): boolean;
  open(part: Part, on: boolean): void;
  /** A part opened or closed, however that came about. */
  onOpen: (part: Part, on: boolean) => void;
  tick(): void;
  /** Whether a tap was on something drawn over the map, and has been dealt with. */
  tap(x: number, y: number): boolean;
  /** The person took hold of the map. */
  moved(): void;
  /** A wildfire is on the page: draw over the canyon, under everything else on `page`. */
  begin(page: HTMLElement): void;
  /** It's gone: everything closed, and the canyon as it was. */
  close(): void;
}

export function explain(app: App): Explain {
  const opened = { charts: false, moments: false }, trace = new Trace(app), list = layers(app, trace);
  const it: Explain = {
    get bar() { return bar.el; },
    layers: list.el,
    isOpen: (part) => (part === "path" ? list.isOn("path") : opened[part]),
    open(part, on) {
      if (it.isOpen(part) === on) return;
      if (part === "path") list.turn("path", on);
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
    begin(page) {
      page.prepend(trace.canvas);
      app.view.onDrawn = () => trace.tick();
      list.live(true);
    },
    close() {
      for (const part of ["charts", "moments", "path"] as const) it.open(part, false);
      list.live(false);
      trace.unmark();
      trace.canvas.remove();
      app.view.onDrawn = () => {};
    },
  };
  const bar = timeline(app, trace, it);
  return it;
}
