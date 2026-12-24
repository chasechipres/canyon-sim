// Puts the pieces together on the real map: used by the tests, the bot and the workers alike.
import type { Features, Grids, Meta } from "../map/decode.ts";
import { plantsBefore, type PastFire } from "../map/pastFire.ts";
import { baseStructures, compose, emptyPlan, roadCells, type Base, type Plan, type Tag } from "../map/scenario.ts";
import type { Window } from "../map/window.ts";
import { Access } from "./access.ts";
import { Fire, type FireInput } from "./fire.ts";
import { Land } from "./land.ts";

export interface MapFiles {
  meta: Meta;
  features: Features;
  grids: Grids;
  elev: Float32Array;
}

export class Rig {
  readonly land: Land;
  readonly base: Base;
  private readonly features: Features;

  /** @param past replay this real fire: the plants are the ones from before it */
  constructor(map: MapFiles, past?: { fire: PastFire; window: Window }) {
    const { px: n, cell_m: cell } = map.meta.grid;
    const info = { n, cell, size: map.meta.size_m };
    this.features = map.features;
    this.land = new Land(map.elev, n, cell, map.meta.center.lat, map.meta.center.lon);
    const roads = roadCells(map.features, info);
    this.base = { info, grids: past ? plantsBefore(past.fire, past.window, info, map.grids, roads) : map.grids, structures: baseStructures(map.features, info), roads };
  }

  fire(run: Pick<FireInput, "seed" | "start" | "weather" | "before" | "embers" | "settings" | "winds" | "force">, plan: Plan = emptyPlan(this.land.n ** 2), tags: Tag[] = []): Fire {
    const { hazards, structures, ...ground } = compose(this.base, plan, tags);
    return new Fire({ ...run, ...ground, structures, hazards, land: this.land, access: this.accessFor(structures) });
  }

  private access?: Access;
  /** Road links depend only on the map; tagged sheds and vehicles don't need a way out. */
  private accessFor(structures: { length: number }): Access {
    return (this.access ??= new Access(this.features.roads, this.base.structures.slice(0, structures.length), this.land.n, this.land.cell));
  }
}
