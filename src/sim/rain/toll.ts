// Which roads go under in a flood, and which homes that leaves with no way out.
import type { Structure } from "../fire.ts";
import type { Access } from "../access.ts";
import { CREEK_CELLS } from "./creek.ts";
import { USUAL_INCHES, through } from "./culverts.ts";
import type { Drains } from "./drains.ts";
import { PASSABLE, type WetPlaces } from "./places.ts";

/** A spot on a road beside or over a creek, as the map has it. */
export interface Spot {
  /** Cell of the road in the window, and the creek's gauge: its number in a list of the places whose flow is watched. */
  road: number;
  gauge: number;
  /** The flow in the creek that puts the road under each depth of PASSABLE. */
  flows: number[];
}

/** The map's wet places in a window, each creek as its place in the drains' list. `corner` is the window's column and row on the
 * whole map. A creek `short` of water, because most of what feeds it lies outside the window, is left out: better to say nothing. */
export function spotsIn(p: WetPlaces, wide: number, d: Drains, corner: [number, number], short: (creek: number) => boolean): Spot[] {
  const here = (i: number) => {
    const c = (i % wide) - corner[0], r = Math.floor(i / wide) - corner[1];
    return c < 0 || r < 0 || c >= d.cols || r >= d.rows ? -1 : r * d.cols + c;
  };
  const spots: Spot[] = [];
  const add = (road: number, creek: number, flows: number[]) => {
    const a = here(road), b = here(creek), at = b < 0 ? -1 : d.at[b];
    if (a >= 0 && at >= 0 && d.area[at] >= CREEK_CELLS && !short(at)) spots.push({ road: a, gauge: at, flows });
  };
  for (const [road, creek, ...levels] of p.roads) add(road, creek, levels);
  // Over a pipe, the road floods with what the pipe can't take.
  for (const [road, creek, head, six, twelve] of p.crossings) add(road, creek, PASSABLE.map((deep, k) => through(head + deep, USUAL_INCHES) + [0, six, twelve][k]));
  return spots;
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

  constructor(spots: Spot[], homes: HomeByCreek[], access: Access, structures: Structure[]) {
    this.spots = spots;
    this.flows = Float32Array.from(spots.flatMap((s) => s.flows));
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
