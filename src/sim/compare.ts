// Runs the same fire many times under each plan. Run number k has the same gusts and embers under every plan, so the
// difference between plans is the work done and not the luck.
import type { Plan, Tag } from "../map/scenario.ts";
import type { FireInput } from "./fire.ts";
import type { Rig } from "./rig.ts";

export interface CompareInput extends Pick<FireInput, "start" | "weather" | "before" | "settings" | "winds" | "force"> {
  /** Where the fire starts, in cells. */
  starts: [number, number][];
  hours: number;
  runs: number;
  plans: { id: string; plan: Plan }[];
  tags: Tag[];
}

export interface PlanResult {
  id: string;
  /** Homes lost, acres burned and homes cut off at some point, run by run. */
  lost: number[];
  acres: number[];
  cutOff: number[];
  /** Fires that reached the edge of the window, where they have to stop. */
  edge: number;
  /** Times each of the map's buildings was lost. */
  timesLost: Uint16Array;
}

export interface Range {
  low: number;
  middle: number;
  high: number;
  mean: number;
}

/** The middle run, and the range eight runs in ten fall in. */
export function range(values: number[]): Range {
  if (!values.length) return { low: 0, middle: 0, high: 0, mean: 0 };
  const v = [...values].sort((a, b) => a - b);
  const at = (q: number) => {
    const x = q * (v.length - 1), k = Math.floor(x);
    return v[k] + (x - k) * ((v[k + 1] ?? v[k]) - v[k]);
  };
  return { low: at(0.1), middle: at(0.5), high: at(0.9), mean: v.reduce((a, x) => a + x, 0) / v.length };
}

/** One step per fire, so a worker can report progress and stop between fires. Every plan gets run k before run k + 1. */
export function* compare(rig: Rig, o: CompareInput): Generator<{ done: number; of: number; results: PlanResult[] }> {
  const buildings = rig.base.structures.length;
  const results = o.plans.map((p): PlanResult => ({ id: p.id, lost: [], acres: [], cutOff: [], edge: 0, timesLost: new Uint16Array(buildings) }));
  const of = o.runs * o.plans.length;
  let done = 0;
  for (let run = 1; run <= o.runs; run++) {
    for (let p = 0; p < o.plans.length; p++) {
      const f = rig.fire({ seed: run, start: o.start, weather: o.weather, before: o.before, settings: o.settings, winds: o.winds, force: o.force }, o.plans[p].plan, o.tags);
      for (const [c, r] of o.starts) f.ignite(c, r);
      f.advance(o.hours * 3600);
      const s = f.stats(), out = results[p];
      out.lost.push(s.homesLost);
      out.acres.push(s.burnedHa * 2.47105);
      if (s.leftMap) out.edge++;
      out.cutOff.push(f.structures.filter((b, k) => b.kind === "home" && f.cutOffAt[k] < Infinity).length);
      for (let k = 0; k < buildings; k++) if (f.structLitAt[k] < Infinity) out.timesLost[k]++;
      yield { done: ++done, of, results };
    }
  }
}

export interface Answer {
  /** The one kind of work that saves the most homes, or null if none saves any. */
  best: string | null;
  /** Homes lost in the middle fire: as things are, with that one kind of work, and with all of it. */
  before: number;
  after: number;
  all: number | null;
}

/** The comparison in one line. "Everything together" always does best, so what's worth knowing is where to start. */
export function answer(results: PlanResult[]): Answer {
  const of = (r: PlanResult) => range(r.lost), nothing = of(results.find((r) => r.id === "nothing")!), all = results.find((r) => r.id === "all");
  const best = results.filter((r) => !["nothing", "all", "mine"].includes(r.id)).sort((a, b) => of(a).middle - of(b).middle || of(a).mean - of(b).mean)[0];
  const helps = best && Math.round(of(best).middle) < Math.round(nothing.middle);
  return { best: helps ? best.id : null, before: nothing.middle, after: helps ? of(best).middle : nothing.middle, all: all ? of(all).middle : null };
}

export interface HomeGain {
  building: number;
  /** Chance of losing the home in this fire, without and with the plan, 0..1. */
  before: number;
  after: number;
}

/** Homes the plan helps most in this fire, best first. */
export function homesHelped(structures: { kind: string }[], nothing: PlanResult, plan: PlanResult): HomeGain[] {
  const runs = nothing.lost.length || 1;
  return structures
    .flatMap((s, k): HomeGain[] => (s.kind === "home" ? [{ building: k, before: nothing.timesLost[k] / runs, after: plan.timesLost[k] / runs }] : []))
    .filter((g) => g.before > g.after)
    .sort((a, b) => b.before - b.after - (a.before - a.after) || b.before - a.before);
}
