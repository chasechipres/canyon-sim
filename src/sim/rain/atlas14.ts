// How hard it rains here, and how often: NOAA Atlas 14 for three places in the canyon (data/atlas14.json, made by
// scripts/rain_sources.py). NOAA gives amounts for certain lengths and rarities. Anything between them is filled in here:
// along a straight line on log paper for the length, and along the logarithm of the years for the rarity.
import { nestedStorm, spreadStorm, type Spread, type Storm } from "./storm.ts";

type Table = number[][];
export interface Atlas14 {
  years: number[];
  minutes: number[];
  /** Low to high. Inches by length then rarity, and the two ends of NOAA's 90% confidence interval. */
  places: { name: string; height_m: number; inches: Table; high: Table; low: Table }[];
  /** How NOAA found long storms spread out. */
  spread: Spread;
}
export type Bound = "inches" | "high" | "low";

const INCH = 25.4;
/** Storms longer than this are spread out as NOAA measured, minutes. Up to it, every shorter time inside the storm is as rare as the whole. */
export const NESTED = 360;

/** Whether NOAA gives this length and rarity itself. */
export const listed = (a: Atlas14, years: number, mins: number) => a.years.includes(years) && a.minutes.includes(mins);

/** Rain that falls in `mins` minutes once in `years` years, mm. Outside NOAA's table it takes the nearest it has. */
export function depth(a: Atlas14, years: number, mins: number, place = 0, bound: Bound = "inches"): number {
  const t = a.places[place][bound];
  const between = (list: number[], v: number): [number, number] => {
    const x = Math.min(list[list.length - 1], Math.max(list[0], v));
    let k = 0;
    while (k < list.length - 2 && list[k + 1] <= x) k++;
    return [k, Math.log(x / list[k]) / Math.log(list[k + 1] / list[k])];
  };
  const [y, f] = between(a.years, years), [m, g] = between(a.minutes, mins);
  const row = (k: number) => t[k][y] + (t[k][y + 1] - t[k][y]) * f;
  return INCH * Math.exp(Math.log(row(m)) + (Math.log(row(m + 1)) - Math.log(row(m))) * g);
}

/** The storm that's this rare for this long. For a short one, so is every shorter time inside it: a cloudburst. In a long one the
 * rarest hour inside the rarest day, on ground the day has soaked, would make a far rarer flood, so it's spread out like real ones. */
export function atlasStorm(a: Atlas14, years: number, mins: number, bound: Bound = "inches"): Storm {
  const most = depth(a, years, mins, 0, bound), lift = a.places.map((p, k): [number, number] => [p.height_m, depth(a, years, mins, k, bound) / most]);
  if (mins > NESTED) return { ...spreadStorm(a.spread, most, mins), lift };
  const lengths = [...a.minutes.filter((m) => m < mins), mins];
  return { ...nestedStorm(lengths.map((m) => [m, depth(a, years, m, 0, bound)]), mins), lift };
}
