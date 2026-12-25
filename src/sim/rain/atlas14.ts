// How hard it rains here, and how often: NOAA Atlas 14 for three places in the canyon (data/atlas14.json, made by
// scripts/rain_sources.py). NOAA gives amounts for certain lengths and rarities. Anything between them is filled in here:
// along a straight line on log paper for the length, and along the logarithm of the years for the rarity.
import { nestedStorm, type Storm } from "./storm.ts";

type Table = number[][];
export interface Atlas14 {
  years: number[];
  minutes: number[];
  /** Low to high. Inches by length then rarity, and the two ends of NOAA's 90% confidence interval. */
  places: { name: string; height_m: number; inches: Table; high: Table; low: Table }[];
}
export type Bound = "inches" | "high" | "low";

const INCH = 25.4;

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

/** The storm that's this rare for this long, and for every shorter time inside it. */
export function atlasStorm(a: Atlas14, years: number, mins: number, bound: Bound = "inches"): Storm {
  const lengths = [...a.minutes.filter((m) => m < mins), mins], most = depth(a, years, mins, 0, bound);
  return {
    ...nestedStorm(lengths.map((m) => [m, depth(a, years, m, 0, bound)]), mins),
    lift: a.places.map((p, k) => [p.height_m, depth(a, years, mins, k, bound) / most]),
  };
}
