// What the page and the simulation worker say to each other.
import type { Plan, Tag } from "../map/scenario.ts";
import type { PastFire } from "../map/pastFire.ts";
import type { Window } from "../map/window.ts";
import type { Hour } from "../weather/feeds.ts";
import type { PlanResult } from "./compare.ts";
import type { Fire, FireEvent, Stats } from "./fire.ts";
import type { Report, Shift } from "./response.ts";
import type { Route } from "./routes.ts";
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
/** When a cell caught, from a frame. */
export function litAt(f: Frame, col: number, row: number): number {
  const c = col - f.box.c, r = row - f.box.r;
  return c < 0 || r < 0 || c >= f.box.w || r >= f.box.h ? NEVER : f.lit[r * f.box.w + c];
}

/** Every minute of the fire so far is in here, so the page can show any moment without asking again. */
export interface Frame {
  type: "frame";
  run: number;
  /** How many times the window had grown: what its cells and buildings are counted in. */
  grown: number;
  t: number;
  /** The part of the map that has burned: first column and row, and how many. Nothing outside it has. */
  box: Box;
  /** Seconds at which each cell in the box caught; NEVER if it hasn't. */
  lit: Float32Array;
  /** Per cell in the box: strength (log scale), flame time / 8 s, glow time / 16 s, crown fire. */
  look: Uint8Array;
  structLit: Float32Array;
  cutOffAt: Float32Array;
  tankAt: Float32Array;
  /** New since the last frame. */
  stats: Stats[];
  events: FireEvent[];
  shifts: Shift[];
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
  | Frame
  | WindField
  | { type: "ready" }
  /** The fire is near the window's edge and the map goes on there. It waits for a "grow", or a "stay". */
  | { type: "cramped"; run: number; window: Window }
  /** It's near the edge, but the land beyond couldn't be fetched. */
  | { type: "stuck"; why: string }
  | { type: "failed"; why: string }
  | { type: "inspect"; ask: number; spot: Inspection }
  | { type: "routes"; run: number; grown: number; routes: Route[] }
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
  /** The way the fire's front came. `heads` are the ends of the routes given last time, so they don't jump about. */
  | { type: "routes"; heads: [number, number][] }
  | { type: "compare"; spec: RunSpec; hours: number; runs: number; plans: { id: string; plan: Plan }[] }
  | { type: "stop" };

export const NEVER = 1e9;
