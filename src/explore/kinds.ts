// Who lives in the canyon, and what's really known about it: how often people have recorded each, in which months and roughly where
// (data/wildlife.json, by scripts/wildlife.py). No browser or three.js here.
import type { Moment } from "./habitat.ts";
import records from "../../data/wildlife.json" with { type: "json" };

export const WALKERS = ["deer", "elk", "moose", "coyote", "fox", "bear", "lion", "crane"] as const;
export const FLYERS = ["hawk", "golden", "bald", "vulture", "raven"] as const;
export type Kind = (typeof WALKERS)[number];
export type Flyer = (typeof FLYERS)[number];
export type Anyone = Kind | Flyer;

/** One, and several. */
export const NAMES: Record<Anyone, [string, string]> = {
  deer: ["mule deer", "mule deer"], elk: ["elk", "elk"], moose: ["moose", "moose"], coyote: ["coyote", "coyotes"], fox: ["red fox", "red foxes"], bear: ["black bear", "black bears"], lion: ["mountain lion", "mountain lions"],
  crane: ["sandhill crane", "sandhill cranes"], hawk: ["red-tailed hawk", "red-tailed hawks"], golden: ["golden eagle", "golden eagles"], bald: ["bald eagle", "bald eagles"], vulture: ["turkey vulture", "turkey vultures"], raven: ["raven", "ravens"],
};
export const big = (text: string) => text[0].toUpperCase() + text.slice(1);
/** In the order they're offered. */
export const EVERYONE: readonly Anyone[] = ["moose", "elk", "deer", "crane", "coyote", "bear", "fox", "lion", "golden", "hawk", "bald", "vulture", "raven"];
export const flies = (kind: Anyone): kind is Flyer => (FLYERS as readonly string[]).includes(kind);

interface Record_ { n: number; months: number[]; rough?: number; cells?: number[][] }
const KEPT = records.kinds as Record<Anyone, Record_>;

/** Birds that are recorded here in every month: in the months when few are, people are looking at others. */
const STAYS: readonly Anyone[] = ["hawk", "golden", "raven"];
/** Black bears here go into their dens in late October or November and come out in April or May (Utah's black bear plan): in between, by day of the year. */
const DENS: [number, number] = [312, 112];
/** How much of its best month's number of a kind is about on a day, 0 to 1. For birds it's the share of all bird records in each month
 * that are of this one, so months when more people are out looking don't count for more. For the rest it's the season they keep. */
export function about(kind: Anyone, day: number): number {
  if (kind === "bear") return day > DENS[0] || day < DENS[1] ? 0 : 1;
  if (!flies(kind) && kind !== "crane") return 1;
  const share = KEPT[kind].months.map((n, m) => n / records.birds[m]), most = Math.max(...share);
  // Between the middles of two months, in between.
  const at = (((day / 365.25) * 12 - 0.5) % 12 + 12) % 12, a = Math.floor(at), t = at - a;
  return Math.max(STAYS.includes(kind) ? 0.25 : 0, (share[a] * (1 - t) + share[(a + 1) % 12] * t) / most);
}
/** Too few to look for, below this. */
export const FEW = 0.08;

/** Kinds that keep to the dark: they're only out with the sun this low or lower, in degrees. */
const DARK: Partial<Record<Anyone, number>> = { fox: 12, lion: 8 };
/** Why someone wouldn't find one now, or null if they could. */
export function absent(kind: Anyone, { day, sun }: Moment): string | null {
  if (about(kind, day) < FEW) {
    if (kind === "bear") return "In its den until April";
    for (let k = 1; k <= 12; k++) if (about(kind, (day + 30.4 * k) % 365) >= FEW) return `Back in ${MONTHS[Math.floor((((day + 30.4 * k) % 365) / 365.25) * 12)]}`;
  }
  if (sun > (DARK[kind] ?? 90)) return "Out toward dark";
  return flies(kind) && sun < 0 ? "Asleep until morning" : null;
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** What people have recorded, for the list. */
export function recorded(kind: Anyone): string {
  const { n, rough = 0 } = KEPT[kind];
  return n + rough ? `${(n + rough).toLocaleString("en-US")} recorded` : "Lives nearby";
}
/** The same in full, for someone who has just been taken to where one is likely to be: metres east and north of the region's corner. */
export function known(kind: Anyone, east: number, north: number): string {
  const { n, rough = 0, cells = [] } = KEPT[kind], all = (n + rough).toLocaleString("en-US");
  // The cameras on the wildlife bridge at Parleys Summit, a few miles southwest, saw every kind there is none of here (README).
  if (!n && !rough) return "Nobody has recorded one on this map yet, but they live nearby.";
  if (!cells.length) return flies(kind) || kind === "crane" ? `${all} recorded on this map by birders.` : `${all} recorded around here, but not exactly where.`;
  const near = Math.min(...cells.map(([x, y]) => Math.hypot((x + 0.5) * 1000 - east, (y + 0.5) * 1000 - north))) / 1609.34;
  return `${all} recorded on this map, the nearest ${near < 1 ? "less than a mile" : `about ${Math.round(near)} ${Math.round(near) === 1 ? "mile" : "miles"}`} away.`;
}
export const CREDIT = "Sightings: iNaturalist and eBird, by way of GBIF.org";
