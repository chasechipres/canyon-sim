// Firefighters: what arrives and when, and how much fire line it builds. Line goes in along the fire's edge, oldest edge
// first, which is how crews work: anchor at the back, then up both sides toward the front. Nobody works an edge that burns
// too hot for them, so a fast front runs on until it slows or the sides close in.
import type { Settings } from "./settings.ts";

/** What's working on the fire at one moment. */
export interface Force {
  engines: number;
  /** Hand crews of about 20 people. */
  crews: number;
  dozers: number;
  /** Airtankers and helicopters dropping on it. */
  aircraft: number;
}
export const KINDS = ["engines", "crews", "dozers", "aircraft"] as const;
export const NOBODY: Force = { engines: 0, crews: 0, dozers: 0, aircraft: 0 };

/** What the firefighters did in the few minutes up to `t`, for showing them at work. The fire doesn't read it. */
export interface Shift {
  t: number;
  /** Who's there. */
  there: Force;
  /** Light enough to fly. */
  day: boolean;
  /** Whether any of the main fire's edge can still spread. */
  open: boolean;
  /** Kinds, by place in KINDS, that had time left and nowhere they could work: too hot or too steep. */
  stuck: number[];
  /** Each cell of line in the order it was built: its kind's place in KINDS, column and row. */
  built: number[];
}

/** The same, with cells counted from a corner `dc` further west and `dr` further north. */
export const moveShift = (s: Shift, dc: number, dr: number): Shift => ({ ...s, built: s.built.map((v, k) => (k % 3 === 1 ? v + dc : k % 3 === 2 ? v + dr : v)) });

const CHAIN = 20.1168; // m
/** Fuel sorted the way the line-building tables sort it. */
export type Growth = "grass" | "grassUnderTrees" | "brush" | "heavyBrush" | "timber";
export function growthOf(code: number): Growth {
  if (code < 120) return "grass";
  if (code < 140) return "grassUnderTrees"; // grass with shrubs: the tables' nearest is grass with an understory
  if (code < 160) return code === 145 || code === 147 ? "heavyBrush" : "brush";
  return "timber";
}

/**
 * Line one of each builds in an hour, chains (20 m).
 * Engines: a crew of three on initial attack, NWCG Water Handling Equipment Guide (fuel models 1, 2, 5, 4 and 8 to 10).
 * Crews: 20 people working right at the edge, halfway between Type 1 and Type 2 crews (Broyles 2011, USFS 1151-1805P).
 * Dozers: NWCG's Type 3 dozer, one pass, the middle of its range, uphill and downhill averaged, for four slope classes.
 * Aircraft: this project's estimate, about one 200 m drop an hour each.
 */
const RATE: { engines: Record<Growth, number>; crews: Record<Growth, number>; dozers: Record<Growth, [number, number, number, number]>; aircraft: number } = {
  engines: { grass: 24, grassUnderTrees: 15, brush: 12, heavyBrush: 8, timber: 13 },
  crews: { grass: 13, grassUnderTrees: 13, brush: 12, heavyBrush: 6.7, timber: 8.7 },
  dozers: { grass: [86, 71, 37, 7], grassUnderTrees: [86, 71, 37, 7], brush: [66, 54, 23, 0.5], heavyBrush: [32, 24, 9, 0], timber: [39, 30, 12, 0] },
  aircraft: 10,
};
/** Fire strength each can work beside, kW/m: flames of 4 feet for people on foot, 8 feet for engines, dozers and aircraft
 * (Andrews and Rothermel 1982). */
export const TOO_HOT: Force = { engines: 1730, crews: 346, dozers: 1730, aircraft: 1730 };

/** Metres of line one of a kind builds in an hour in this fuel, on this slope (rise over run). */
export function lineRate(kind: keyof Force, code: number, slope: number): number {
  if (kind === "aircraft") return RATE.aircraft * CHAIN;
  const g = growthOf(code);
  if (kind === "dozers") return RATE.dozers[g][slope <= 0.25 ? 0 : slope <= 0.4 ? 1 : slope <= 0.55 ? 2 : 3] * CHAIN;
  return RATE[kind][g] * CHAIN;
}

/** The response the settings ask for, t seconds in: nobody until the first arrive, then steadily more until all are there. */
export function forceFrom(s: Settings, t: number): Force {
  const h = t / 3600 - s.firstCrews / 60;
  if (h < 0) return NOBODY;
  const share = s.allCrews <= 0 ? 1 : Math.min(1, h / s.allCrews);
  return { engines: s.engines * share, crews: s.handCrews * share, dozers: s.dozers * share, aircraft: s.aircraft * share };
}

/** One report on a real fire: hours after it was reported, its size, and who was there if that's on record. */
export interface Report extends Partial<Force> {
  h: number;
  acres: number;
  /** Percent of the edge held. */
  contained: number;
}

/** The response a real fire got: nobody until the first arrive, building evenly to the first count, then from count to
 * count. Some first counts were only made the next day; those crews are taken to be there after the usual time, `allHours`
 * more. Null when no report says who was there. */
export function forceOnRecord(reports: Report[], firstMinutes: number, allHours: number): ((t: number) => Force) | null {
  const counts = reports.filter((r) => r.engines !== undefined).map((r) => ({ h: r.h, ...Object.fromEntries(KINDS.map((k) => [k, r[k] ?? 0])) }) as Force & { h: number });
  if (!counts.length) return null;
  const from = Math.min(firstMinutes / 60, counts[0].h), all = [{ ...NOBODY, h: from }, ...counts];
  if (counts[0].h > from + allHours) all.splice(1, 0, { ...counts[0], h: from + allHours });
  return (t) => {
    const h = t / 3600, k = all.findIndex((r) => r.h > h);
    if (k < 0) return all[all.length - 1];
    if (k === 0) return NOBODY;
    const a = all[k - 1], b = all[k], share = (h - a.h) / (b.h - a.h);
    return Object.fromEntries(KINDS.map((q) => [q, a[q] + share * (b[q] - a[q])])) as unknown as Force;
  };
}

/** Ready-made responses: what the first reports counted on those 84 fires. The middle of them, and one in ten had more than the big one. */
export const RESPONSES: { id: string; label: string; sends: Pick<Settings, "engines" | "handCrews" | "dozers" | "aircraft"> }[] = [
  { id: "none", label: "None", sends: { engines: 0, handCrews: 0, dozers: 0, aircraft: 0 } },
  { id: "typical", label: "Typical", sends: { engines: 6, handCrews: 0, dozers: 1, aircraft: 1 } },
  { id: "big", label: "Big", sends: { engines: 12, handCrews: 2, dozers: 2, aircraft: 8 } },
];

/** Whether the settings send anyone. */
export const anyone = (s: Pick<Settings, "engines" | "handCrews" | "dozers" | "aircraft">) => s.engines + s.handCrews + s.dozers + s.aircraft > 0;
