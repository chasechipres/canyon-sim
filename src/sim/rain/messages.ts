// What the page and the rain worker say to each other.
import type { Window } from "../../map/window.ts";
import type { Lines } from "./beds.ts";
import type { FloodFrame, FloodSpec, Result } from "./flood.ts";
import type { FloodPlan } from "./protect.ts";

export interface RainFiles {
  /** Where each file is served from (src/app/rain.ts). */
  wet: string;
  creeks: string;
  soil: string;
  mixes: string;
}
export type ToRain =
  | { type: "load"; dir: string; window: Window; files: RainFiles }
  /** Start a storm over, with a plan in force. */
  | { type: "run"; run: number; spec: FloodSpec; plan: FloodPlan }
  /** The same storm with another plan: all of it again, as a run of its own. */
  | { type: "plan"; run: number; plan: FloodPlan }
  /** Only what a plan would come to, in the storm that `run` started. */
  | { type: "try"; run: number; id: string; plan: FloodPlan }
  /** Forget the storm. */
  | { type: "stop" };

/** Every answer carries the number of the ask it belongs to. */
export type FromRain =
  | { type: "ready"; lines: Lines; canyon: boolean }
  | { type: "frame"; run: number; frame: FloodFrame; end: number }
  | { type: "done"; run: number; result: Result }
  | { type: "tried"; run: number; id: string; result: Result }
  | { type: "failed"; message: string };
