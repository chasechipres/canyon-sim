// Things people could do about a flood, and which roads and homes the water gets to with and without them.
import type { Structure } from "../fire.ts";
import type { Access } from "../access.ts";
import { CREEK_CELLS, type Pond } from "./creek.ts";
import { USUAL_INCHES, through } from "./culverts.ts";
import type { Drains } from "./drains.ts";
import { PASSABLE, type WetPlaces } from "./places.ts";

export interface FloodPlan {
  /** Inches across of every pipe under a local road. 0 is a pipe that has clogged up. */
  culverts: number;
  /** Raise the road a foot wherever a creek can reach it. */
  raised: boolean;
  /** Small ponds dug in the side gullies. */
  ponds: number;
}
export const NO_PLAN: FloodPlan = { culverts: USUAL_INCHES, raised: false, ponds: 0 };

/** An acre covered a foot deep, m³: about what a pond the size of a small yard's dam holds back. */
export const POND_M3 = 1233;
/** What a pond lets through while it fills: about what an 18 inch pipe carries when it's just full. */
const POND_OUT = 0.16;
/** Gullies worth a pond: from 25 to 120 hectares. Smaller ones carry too little, and bigger ones fill it at once (estimate). */
const GULLY = [0.25e6, 1.2e6];

/** The best gullies for ponds above a place on a creek: the biggest that don't drain into each other. */
export function pondSites(d: Drains, above: number, count: number): Pond[] {
  const cell = d.size * d.size, sites: number[] = [], from = above - d.area[above] + 1;
  for (let q = from; q < above; q++) {
    const a = d.area[q] * cell, down = d.down[q];
    if (a >= GULLY[0] && a <= GULLY[1] && (down < 0 || d.area[down] * cell > GULLY[1])) sites.push(q);
  }
  return sites.sort((a, b) => d.area[b] - d.area[a]).slice(0, count).map((at) => ({ at, room: POND_M3, out: POND_OUT }));
}

/** A spot on a road, the creek beside or under it, and the flow that puts it under each depth of PASSABLE. */
export interface Spot {
  /** Cell of the road in the window, and place of the creek in the drains' list. */
  road: number;
  creek: number;
  flows: number[];
  under: boolean;
}

/** The map's wet places in a window, with a plan in force. `corner` is the window's column and row on the whole map. */
export function spotsIn(p: WetPlaces, wide: number, d: Drains, corner: [number, number], plan: FloodPlan): Spot[] {
  const here = (i: number) => {
    const c = (i % wide) - corner[0], r = Math.floor(i / wide) - corner[1];
    return c < 0 || r < 0 || c >= d.cols || r >= d.rows ? -1 : r * d.cols + c;
  };
  const spots: Spot[] = [];
  const add = (road: number, creek: number, flows: number[], under: boolean) => {
    const a = here(road), b = here(creek);
    if (a < 0 || b < 0) return;
    // A creek that starts outside the window arrives here without most of its water: better to say nothing.
    const at = d.at[b];
    if (d.area[at] >= CREEK_CELLS) spots.push({ road: a, creek: at, flows, under });
  };
  for (const [road, creek, wet, six, twelve] of p.roads) {
    // A foot higher, the water that stood a foot deep only touches it. Deeper than was worked out follows the same curve (estimate).
    const more = twelve - six;
    add(road, creek, plan.raised ? [twelve, twelve + 1.15 * more, twelve + 2.4 * more] : [wet, six, twelve], false);
  }
  for (const [road, creek, head, six, twelve] of p.crossings) {
    add(road, creek, PASSABLE.map((deep, k) => through(head + deep, plan.culverts) + [0, six, twelve][k]), true);
  }
  return spots;
}

/** How deep the water is at a spot: 0 dry, 1 wet, 2 at least 6 inches, 3 at least a foot. */
export const depthAt = (s: Spot, flow: number) => (flow >= s.flows[2] ? 3 : flow >= s.flows[1] ? 2 : flow >= s.flows[0] ? 1 : 0);

/** A building a creek could reach: its number in the window, the creek's place in the drains' list, and the flow that gets there. */
export interface HomeByCreek {
  home: number;
  creek: number;
  flow: number;
}

/** Keeps count of the roads under water and the homes with no way out as a flood goes by. */
export class Toll {
  readonly spots: Spot[];
  /** How deep each spot is now, and the deepest it has been. */
  readonly now: Uint8Array;
  readonly worst: Uint8Array;
  /** Seconds in when each home first lost its way out and when water reached it, or Infinity; and seconds it's been cut off. */
  readonly cutAt: Float32Array;
  readonly wetAt: Float32Array;
  readonly cutFor: Float32Array;
  private readonly homes: HomeByCreek[];
  private readonly access: Access;
  /** 1 for each building with no way out now. */
  readonly cut: Uint8Array;
  private readonly shut = new Set<number>();
  private last = 0;

  constructor(spots: Spot[], homes: HomeByCreek[], access: Access, structures: Structure[]) {
    this.spots = spots;
    this.homes = homes;
    this.access = access;
    this.now = new Uint8Array(spots.length);
    this.worst = new Uint8Array(spots.length);
    this.cut = new Uint8Array(structures.length);
    this.cutAt = new Float32Array(structures.length).fill(Infinity);
    this.wetAt = new Float32Array(structures.length).fill(Infinity);
    this.cutFor = new Float32Array(structures.length);
  }

  /** Look again, with the creeks' flows at t seconds. */
  look(flow: Float32Array, t: number) {
    this.shut.clear();
    this.spots.forEach((s, k) => {
      const deep = (this.now[k] = depthAt(s, flow[s.creek]));
      if (deep > this.worst[k]) this.worst[k] = deep;
      if (deep >= 2) this.shut.add(s.road);
    });
    for (const h of this.homes) if (flow[h.creek] >= h.flow && this.wetAt[h.home] > t) this.wetAt[h.home] = t;
    this.cut.fill(0);
    if (this.shut.size) {
      this.access.cutOff((i) => this.shut.has(i), this.cut);
      this.cut.forEach((cut, k) => {
        if (!cut) return;
        if (this.cutAt[k] > t) this.cutAt[k] = t;
        this.cutFor[k] += t - this.last;
      });
    }
    this.last = t;
  }
}
