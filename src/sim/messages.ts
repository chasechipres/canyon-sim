// What the page and the simulation worker say to each other.
import type { Plan, Tag } from "../map/scenario.ts";
import type { PastFire } from "../map/pastFire.ts";
import type { Window } from "../map/window.ts";
import type { Hour } from "../weather/feeds.ts";
import type { PlanResult } from "./compare.ts";
import type { Fire, FireEvent, Stats } from "./fire.ts";
import type { Report, Shift } from "./response.ts";
import type { Settings } from "./settings.ts";
import type { Weather } from "./weather.ts";
import type { HourlyWinds } from "./windField.ts";

export interface RunSpec {
  seed: number;
  /** Clock time at t = 0, ms since 1970. */
  start: number;
  /** One unchanging weather, or hour by hour. */
  weather: Weather | Hour[];
  before: Hour[];
  /** A wind for each part of the map, for the hours it covers. */
  winds?: HourlyWinds;
  /** The fire's own numbers that differ from normal. */
  settings?: Partial<Settings>;
  /** Replaying a real fire: the crews its reports counted come instead of the ones in the settings. `from` is when it was
   * reported, seconds after `start`. */
  crews?: { reports: Report[]; firstMinutes?: number; from: number };
  embers: boolean;
  starts: { t: number; col: number; row: number }[];
  plan: Plan;
  tags: Tag[];
}

export interface Box {
  c: number;
  r: number;
  w: number;
  h: number;
}

/** What's new in the fire since the last one. */
export interface Step {
  type: "step";
  run: number;
  /** How many times the window had grown: what its cells and buildings are counted in. */
  grown: number;
  t: number;
  /** Cells across and down the window. */
  n: number;
  rows: number;
  /** The cells that caught, and when, s. */
  cells: Int32Array;
  lit: Float32Array;
  /** Per cell: strength (log scale), flame time / 8 s, glow time / 16 s, crown fire. */
  look: Uint8Array;
  /** When each building caught, lost its road out, and each tank failed; NEVER if it hasn't. These are always sent whole. */
  structLit: Float32Array;
  cutOffAt: Float32Array;
  tankAt: Float32Array;
  stats: Stats[];
  events: FireEvent[];
  shifts: Shift[];
}
/** The fire so far (frame.ts). Every minute of it is in here, so the page can show any moment without asking again. The
 * same one is added to as the fire goes on. */
export interface Frame extends Omit<Step, "type" | "cells" | "stats" | "events" | "shifts"> {
  /** The part of the window that has burned: first column and row, and how many. Nothing outside it has. */
  box: Box;
  /** Seconds at which each cell of the window caught; NEVER if it hasn't. */
  lit: Float32Array;
  /** The same as a step's, for each cell of the window. */
  look: Uint8Array;
  /** The first `count` are the cells that caught, in that order. */
  order: Int32Array;
  count: number;
}
export interface WindField {
  type: "wind";
  run: number;
  grown: number;
  t: number;
  weather: Weather;
  speed: number;
  toward: number;
  /** East and north, m/s, on a grid of m by `rows` over the window. */
  m: number;
  rows: number;
  field: Float32Array;
}
export type Inspection = ReturnType<Fire["inspect"]>;
export type FromSim =
  | Step
  | WindField
  | { type: "ready" }
  /** The fire is near the window's edge and the map goes on there. It waits for a "grow", or a "stay". */
  | { type: "cramped"; run: number; window: Window }
  /** It's near the edge, but the land beyond couldn't be fetched. */
  | { type: "stuck"; why: string }
  | { type: "failed"; why: string }
  | { type: "inspect"; ask: number; spot: Inspection }
  | { type: "progress"; done: number; of: number; results: PlanResult[] };
export type ToSim =
  /** Fetch the map for a fire window, as it was before a past fire if there is one. Asked again when the window moves. */
  | { type: "load"; dir: string; window: Window; past?: PastFire }
  | { type: "run"; run: number; spec: RunSpec }
  | { type: "until"; t: number }
  /** Carry on in the bigger window that "cramped" named. The spec is the same run, in that window's cells. */
  | { type: "grow"; window: Window; spec: RunSpec }
  /** Carry on without more room. */
  | { type: "stay" }
  | { type: "inspect"; ask: number; col: number; row: number }
  | { type: "compare"; spec: RunSpec; hours: number; runs: number; plans: { id: string; plan: Plan }[] }
  | { type: "stop" };

export const NEVER = 1e9;
