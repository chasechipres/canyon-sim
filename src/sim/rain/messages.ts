// What the page and the rain worker say to each other.
import type { Window } from "../../map/window.ts";
import type { Lines } from "./beds.ts";
import type { FloodSpec, Result } from "./flood.ts";

export interface RainFiles {
  /** Where each file is served from (src/app/rainFiles.ts). */
  wet: string;
  creeks: string;
  soil: string;
  mixes: string;
}
export type ToRain = { type: "load"; dir: string; window: Window; files: RainFiles } | { type: "run"; run: number; spec: FloodSpec };

export interface FloodFrame {
  /** Seconds since the rain began. */
  t: number;
  /** Flow at each point of the lines, m³/s. */
  flow: Float32Array;
  /** Rain so far at the canyon's mouth, mm, and how hard it's raining, mm an hour. */
  fallen: number;
  rate: number;
  /** Roads under at least 6 inches of water now: cells of the window. */
  shut: Uint32Array;
  /** Homes with no way out now. */
  cutOff: number;
}
export type FromRain =
  | { type: "ready"; lines: Lines }
  | { type: "frame"; run: number; frame: FloodFrame; end: number }
  | { type: "done"; run: number; result: Result }
  | { type: "failed"; message: string };
