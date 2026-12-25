// What happened in a fire, for the timeline: which moments matter, how fast it spread, and which times to mark on the map.
import type { FireEvent, Stats } from "./fire.ts";

export interface Moment {
  t: number;
  kind: FireEvent["kind"] | "size" | "end";
  text: string;
  col?: number;
  row?: number;
  /** One of the few worth a mark on the timeline. */
  key: boolean;
}

const ACRE = 0.404686;
/** Sizes worth a mark, acres. */
const SIZES = [10, 100, 500, 1000, 2500, 5000, 10000, 25000, 50000];
const HOMES = [10, 25, 50, 100, 250, 500, 1000];
/** A wind this much stronger or weaker, m/s, or turned this far, degrees, since the last one marked is a change that matters. */
const BLOWS = 4, TURNS = 45;

/** Everything that happened, oldest first: the simulation's own events, and what its numbers show. */
export function moments(events: readonly FireEvent[], stats: readonly Stats[]): Moment[] {
  const out: Moment[] = [], said = new Set<string>();
  const first = (what: string) => !said.has(what) && !!said.add(what);
  let wind: [number, number] | undefined;
  for (const e of events) {
    let key = true, { text } = e;
    switch (e.kind) {
      case "spot": key = first("spot"); break;
      case "structure":
        key = text.startsWith("A home") && first("home");
        if (key) text = text.replace("A home", "The first home");
        break;
      case "road": key = first("road"); break;
      case "weather": {
        const w = e.wind;
        key = !!w && !!wind && (Math.abs(w[0] - wind[0]) >= BLOWS || (Math.max(w[0], wind[0]) > 2 && Math.abs(((w[1] - wind[1] + 540) % 360) - 180) >= TURNS));
        if (w && (key || !wind)) wind = w;
        break;
      }
      default:
    }
    out.push({ t: e.t, kind: e.kind, text, col: e.col, row: e.row, key });
  }
  const passed = (steps: number[], get: (s: Stats) => number, say: (v: number) => string, kind: Moment["kind"]) => {
    let k = 0;
    for (const s of stats) {
      let top = -1;
      while (k < steps.length && get(s) >= steps[k]) top = steps[k++];
      if (top >= 0 && s.t > 0) out.push({ t: s.t, kind, text: say(top), key: true });
    }
  };
  passed(SIZES, (s) => s.burnedHa / ACRE, (v) => `${v.toLocaleString("en-US")} acres burned`, "size");
  passed(HOMES, (s) => s.homesLost, (v) => `${v} homes lost`, "structure");
  const edge = events.some((e) => (e.kind as string) === "edge") ? undefined : stats.find((s) => s.leftMap);
  if (edge) out.push({ t: edge.t, kind: "size", text: "Fire reached the edge of the simulated area", key: true });
  const end = stats.at(-1);
  if (end && end.burnedHa > 0 && !end.flamingCells) {
    let k = stats.length - 1;
    while (k > 0 && !stats[k - 1].flamingCells) k--;
    if (end.t - stats[k].t >= 1800) out.push({ t: stats[k].t, kind: "end", text: "The last flames went out", key: true });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Fastest spread at the front, m/s, evened out over ten minutes: gusts make single minutes jump about. */
export function speeds(stats: readonly Stats[]): Float32Array {
  const out = new Float32Array(stats.length);
  let sum = 0;
  const HALF = 5;
  for (let k = -HALF; k < stats.length; k++) {
    if (k + HALF < stats.length) sum += stats[k + HALF].fastest;
    if (k - HALF - 1 >= 0) sum -= stats[k - HALF - 1].fastest;
    if (k >= 0) out[k] = Math.max(0, sum) / (Math.min(stats.length - 1, k + HALF) - Math.max(0, k - HALF) + 1);
  }
  return out;
}

const STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720].map((m) => m * 60);
/** Round clock times inside a stretch of a fire, in seconds into it, few enough to fit. `utc` is how far the place's
 * clock is from UTC, in hours, so that six-hour steps land on midnight and noon there. */
export function roundTimes(start: number, from: number, to: number, most: number, utc = -6): number[] {
  const step = STEPS.find((s) => (to - from) / s <= most) ?? 86400, zero = start / 1000 + utc * 3600, out: number[] = [];
  for (let t = Math.floor((zero + from) / step) * step + step; t < zero + to; t += step) out.push(t - zero);
  return out;
}

/** A round number at or above v, for the top of a scale. */
export function roundUp(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-9)));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= v * 0.999)!;
}
