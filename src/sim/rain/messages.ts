// What the page and the rain worker say to each other.
import type { Window } from "../../map/window.ts";
import type { Lines } from "./beds.ts";
import type { FloodFrame, FloodSpec, Result } from "./flood.ts";

export interface RainFiles {
  /** Where each file is served from (src/app/rain.ts). */
  wet: string;
  creeks: string;
  soil: string;
  mixes: string;
}
export type ToRain =
  | { type: "load"; dir: string; window: Window; files: RainFiles }
  /** Start a storm, in place of any other. */
  | { type: "run"; run: number; spec: FloodSpec }
  /** Forget the storm. */
  | { type: "stop" };

/** Every answer carries the number of the ask it belongs to. */
export type FromRain =
  | { type: "ready"; lines: Lines }
  | { type: "frame"; run: number; frame: FloodFrame; end: number }
  | { type: "done"; run: number; result: Result }
  | { type: "failed"; message: string };
