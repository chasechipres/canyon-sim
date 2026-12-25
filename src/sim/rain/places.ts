// Where creeks meet roads and homes, worked out ahead of time from the finest ground (scripts/wet_roads.ts).

/** Roads people need to get out. Freeways stand high on big pipes and bridges; tracks are nobody's way out. */
export const STOPS: ReadonlySet<string> = new Set(["trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service"]);
/** Water on a road, m: wet, 6 inches (knocks people down) and 12 inches (carries most cars off), from the National Weather
 * Service. */
export const PASSABLE = [0, 0.1524, 0.3048];

/** Cells count from the north-west corner of the whole map, row by row. Flows are in m³/s. */
export interface WetPlaces {
  /** The map it was worked out from. */
  map: string;
  /** Stretches of road beside a creek: the road's cell, the creek's, and the flow that puts each depth of PASSABLE on the road. */
  roads: [number, number, number, number, number][];
  /** Where a creek goes under a road: the road's cell, the creek's, how far the road stands above the creek's bed, m, the flow
   * over the road at 6 and at 12 inches, and the ground that feeds the creek, km². */
  crossings: [number, number, number, number, number, number][];
  /** Homes a creek could reach: the map square, the building's place in it, the creek's cell, and the flow that gets there. */
  homes: [string, number, number, number][];
}
