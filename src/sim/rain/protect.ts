// Things people could do about a flood, and which roads and homes the water gets to with and without them.
import type { Structure } from "../fire.ts";
import type { Access } from "../access.ts";
import { CREEK_CELLS, type Ground, type Pond } from "./creek.ts";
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
export function pondSites(d: Ground, above: number, count: number): Pond[] {
  const cell = d.size * d.size, sites: number[] = [], from = above - d.area[above] + 1;
  for (let q = from; q < above; q++) {
    const a = d.area[q] * cell, down = d.down[q];
    if (a >= GULLY[0] && a <= GULLY[1] && (down < 0 || d.area[down] * cell > GULLY[1])) sites.push(q);
  }
  return sites.sort((a, b) => d.area[b] - d.area[a]).slice(0, count).map((at) => ({ at, room: POND_M3, out: POND_OUT }));
}

/** A spot on a road beside or over a creek, as the map has it. */
export interface Spot {
  /** Cell of the road in the window, and the creek's gauge: its number in a list of the places whose flow is watched. */
  road: number;
  gauge: number;
  /** Beside: the flow that puts it under each depth of PASSABLE. Over: how high the road stands above the pipe's bottom, m, then
   * the flow over the road at 6 and at 12 inches. */
  levels: [number, number, number];
  under: boolean;
}

/** The map's wet places in a window, each creek as its place in the drains' list. `corner` is the window's column and row on the
 * whole map. A creek `short` of water, because most of what feeds it lies outside the window, is left out: better to say nothing. */
export function spotsIn(p: WetPlaces, wide: number, d: Drains, corner: [number, number], short: (creek: number) => boolean): Spot[] {
  const here = (i: number) => {
    const c = (i % wide) - corner[0], r = Math.floor(i / wide) - corner[1];
    return c < 0 || r < 0 || c >= d.cols || r >= d.rows ? -1 : r * d.cols + c;
  };
  const spots: Spot[] = [];
  const add = (road: number, creek: number, levels: Spot["levels"], under: boolean) => {
    const a = here(road), b = here(creek), at = b < 0 ? -1 : d.at[b];
    if (a >= 0 && at >= 0 && d.area[at] >= CREEK_CELLS && !short(at)) spots.push({ road: a, gauge: at, levels, under });
  };
  for (const [road, creek, ...levels] of p.roads) add(road, creek, levels, false);
  for (const [road, creek, head, six, twelve] of p.crossings) add(road, creek, [head, six, twelve], true);
  return spots;
}

/** The flow that puts a spot under each depth of PASSABLE, with a plan in force. */
export function flowsAt({ levels: [a, b, c], under }: Spot, plan: FloodPlan): number[] {
  if (under) return PASSABLE.map((deep, k) => through(a + deep, plan.culverts) + [0, b, c][k]);
  // A foot higher, the water that stood a foot deep only touches it. Deeper than was worked out follows the same curve (estimate).
  return plan.raised ? [c, c + 1.15 * (c - b), c + 2.4 * (c - b)] : [a, b, c];
}

/** How deep the water is at a spot: 0 dry, 1 wet, 2 at least 6 inches, 3 at least a foot. */
export const depthAt = (flows: ArrayLike<number>, flow: number, k = 0) => (flow >= flows[k + 2] ? 3 : flow >= flows[k + 1] ? 2 : flow >= flows[k] ? 1 : 0);

/** A building a creek could reach: its number in the window, the creek's gauge, and the flow that gets there. */
export interface HomeByCreek {
  home: number;
  gauge: number;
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
  private readonly flows: Float32Array;
  private readonly homes: HomeByCreek[];
  private readonly access: Access;
  /** 1 for each building with no way out now. */
  readonly cut: Uint8Array;
  /** Cells of road under at least 6 inches now. */
  readonly shut = new Set<number>();
  private was = "";
  private last = 0;

  constructor(spots: Spot[], plan: FloodPlan, homes: HomeByCreek[], access: Access, structures: Structure[]) {
    this.spots = spots;
    this.flows = Float32Array.from(spots.flatMap((s) => flowsAt(s, plan)));
    this.homes = homes;
    this.access = access;
    this.now = new Uint8Array(spots.length);
    this.worst = new Uint8Array(spots.length);
    this.cut = new Uint8Array(structures.length);
    this.cutAt = new Float32Array(structures.length).fill(Infinity);
    this.wetAt = new Float32Array(structures.length).fill(Infinity);
    this.cutFor = new Float32Array(structures.length);
  }

  /** Look again, with the flow at each gauge at t seconds. */
  look(flow: Float32Array, t: number) {
    this.shut.clear();
    this.spots.forEach((s, k) => {
      const deep = (this.now[k] = depthAt(this.flows, flow[s.gauge], 3 * k));
      if (deep > this.worst[k]) this.worst[k] = deep;
      if (deep >= 2) this.shut.add(s.road);
    });
    for (const h of this.homes) if (flow[h.gauge] >= h.flow && this.wetAt[h.home] > t) this.wetAt[h.home] = t;
    // The way out is only looked for again when a road went under or came back.
    const key = [...this.shut].join();
    if (key !== this.was) {
      this.was = key;
      if (this.shut.size) this.access.cutOff((i) => this.shut.has(i), this.cut);
      else this.cut.fill(0);
    }
    if (this.shut.size) this.cut.forEach((cut, k) => {
      if (!cut) return;
      if (this.cutAt[k] > t) this.cutAt[k] = t;
      this.cutFor[k] += t - this.last;
    });
    this.last = t;
  }
}
