// What explains a fire: the timeline with its charts, the fire's path on the map, and the layers. Fetched as one piece after
// the first view, so it doesn't hold that up.
import "./explain.css";
import { layers } from "./layers.ts";
import type { App } from "./state.ts";
import { timeline } from "./timeline.ts";
import { Trace } from "./trace.ts";

export interface Explain {
  panel: HTMLElement;
  tick(): void;
  /** Whether a tap was on something drawn over the map, and has been dealt with. */
  tap(x: number, y: number): boolean;
  /** The person took hold of the map. */
  moved(): void;
}

export function explain(app: App, page: HTMLElement, makeRoom: () => void): Explain {
  const trace = new Trace(app), bar = timeline(app, trace, makeRoom), list = layers(app, trace);
  app.view.onDrawn = () => trace.tick();
  page.prepend(trace.canvas);
  page.append(bar.el);
  return {
    panel: list.el,
    tick() {
      bar.tick();
      list.tick();
    },
    tap: (x, y) => trace.tap(x, y),
    moved: () => trace.unmark(),
  };
}
