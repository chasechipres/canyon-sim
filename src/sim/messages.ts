// What the page and the simulation worker say to each other.
import type { Plan, Tag } from "../map/scenario.ts";
import type { Hour } from "../weather/feeds.ts";
import type { PlanResult } from "./compare.ts";
import type { Fire, FireEvent, Stats } from "./fire.ts";
import type { Weather } from "./weather.ts";

export interface RunSpec {
  seed: number;
  /** Clock time at t = 0, ms since 1970. */
  start: number;
  /** One unchanging weather, or hour by hour. */
  weather: Weather | Hour[];
  before: Hour[];
  embers: boolean;
  starts: { t: number; col: number; row: number }[];
  plan: Plan;
  tags: Tag[];
}

/** Every minute of the fire so far is in here, so the page can show any moment without asking again. */
export interface Frame {
  type: "frame";
  run: number;
  t: number;
  /** Seconds at which each cell caught; NEVER if it hasn't. */
  lit: Float32Array;
  /** Per cell: strength (log scale), flame time / 8 s, glow time / 16 s, crown fire. */
  look: Uint8Array;
  structLit: Float32Array;
  cutOffAt: Float32Array;
  tankAt: Float32Array;
  /** New since the last frame. */
  stats: Stats[];
  events: FireEvent[];
}
export interface WindField {
  type: "wind";
  run: number;
  t: number;
  weather: Weather;
  speed: number;
  toward: number;
  /** East and north, m/s, on an m x m grid. */
  m: number;
  field: Float32Array;
}
export type Inspection = ReturnType<Fire["inspect"]>;
export type FromSim =
  | Frame
  | WindField
  | { type: "ready" }
  | { type: "failed"; why: string }
  | { type: "inspect"; ask: number; spot: Inspection }
  | { type: "progress"; done: number; of: number; results: PlanResult[] };
export type ToSim =
  | { type: "load"; dir: string }
  | { type: "run"; run: number; spec: RunSpec }
  | { type: "until"; t: number }
  | { type: "inspect"; ask: number; col: number; row: number }
  | { type: "compare"; spec: RunSpec; hours: number; runs: number; plans: { id: string; plan: Plan }[] }
  | { type: "stop" };

export const NEVER = 1e9;
