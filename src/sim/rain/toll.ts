// Which roads go under in a flood, and which homes the water reaches.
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
export const depthAt = (flows: number[], flow: number) => (flow >= flows[2] ? 3 : flow >= flows[1] ? 2 : flow >= flows[0] ? 1 : 0);

/** A building a creek could reach: its number in the window, the creek's gauge, and the flow that gets there. */
export interface HomeByCreek {
  home: number;
  gauge: number;
  flow: number;
}

/** Keeps count of the roads under water and the homes it reaches as a flood goes by. */
export class Toll {
  private readonly spots: Spot[];
  private readonly homes: HomeByCreek[];
  /** Cells of road under at least 6 inches now, and the seconds each one has been. */
  readonly shut = new Set<number>();
  readonly shutFor = new Map<number, number>();
  /** Homes the water has reached so far. */
  readonly wet = new Set<number>();
  private last = 0;

  constructor(spots: Spot[], homes: HomeByCreek[]) {
    this.spots = spots;
    this.homes = homes;
  }

  /** Look again, with the flow at each gauge at t seconds. */
  look(flow: Float32Array, t: number) {
    this.shut.clear();
    for (const s of this.spots) if (depthAt(s.flows, flow[s.gauge]) >= 2) this.shut.add(s.road);
    for (const road of this.shut) this.shutFor.set(road, (this.shutFor.get(road) ?? 0) + t - this.last);
    for (const h of this.homes) if (flow[h.gauge] >= h.flow) this.wet.add(h.home);
    this.last = t;
  }
}
