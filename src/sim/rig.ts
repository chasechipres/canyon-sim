// Puts the pieces together on the real map: used by the tests, the bot and the workers alike.
import type { Features, Grids, Meta } from "../map/decode.ts";
import { plantsBefore, type PastFire } from "../map/pastFire.ts";
import { baseStructures, compose, emptyPlan, roadCells, type Base, type Plan, type Tag } from "../map/scenario.ts";
import { infoOf, shiftBetween, type Window } from "../map/window.ts";
import { Access } from "./access.ts";
import { Fire, type FireInput } from "./fire.ts";
import { Land } from "./land.ts";

export interface MapFiles {
  meta: Meta;
  /** Which part of the map it is. */
  window: Window;
  features: Features;
  grids: Grids;
  elev: Float32Array;
}

type Run = Pick<FireInput, "seed" | "start" | "weather" | "before" | "embers" | "settings" | "winds" | "force">;

export class Rig {
  readonly land: Land;
  readonly base: Base;
  private readonly features: Features;
  private readonly window: Window;
  private readonly meta: Meta;

  /** @param past replay this real fire: the plants are the ones from before it
   * @param from the smaller window this one grew from, when fires are to carry on from there (see grow) */
  constructor(map: MapFiles, past?: { fire: PastFire; window: Window }, from?: Rig) {
    const { meta, window } = map, info = infoOf(meta, window), { n, cell } = info;
    this.features = map.features;
    this.window = window;
    this.meta = meta;
    this.land = new Land(map.elev, n, cell, meta.center.lat, meta.center.lon, from && { land: from.land, ...shiftBetween(meta, from.window, window), square: meta.square_m / cell });
    const roads = roadCells(map.features, info);
    this.base = { info, grids: past ? plantsBefore(past.fire, past.window, info, map.grids, roads) : map.grids, structures: baseStructures(map.features, info), roads };
  }

  fire(run: Run, plan: Plan = emptyPlan(this.land.n * this.land.rows), tags: Tag[] = []): Fire {
    return new Fire(this.input(run, plan, tags));
  }
  /** Carry on here with a fire from the smaller window this one grew from. The run, plan and tags are this window's. */
  grow(fire: Fire, from: Rig, run: Run, plan: Plan = emptyPlan(this.land.n * this.land.rows), tags: Tag[] = []): Fire {
    const { dc, dr } = shiftBetween(this.meta, from.window, this.window);
    return fire.grown(this.input(run, plan, tags), dc, dr);
  }
  private input(run: Run, plan: Plan, tags: Tag[]): FireInput {
    const { hazards, structures, ...ground } = compose(this.base, plan, tags);
    return { ...run, ...ground, structures, hazards, gaps: this.base.roads, land: this.land, access: this.accessFor(structures) };
  }

  private access?: Access;
  /** Road links depend only on the map; tagged sheds and vehicles don't need a way out. */
  private accessFor(structures: { length: number }): Access {
    return (this.access ??= new Access(this.features.roads, this.base.structures.slice(0, structures.length), this.land.n, this.land.cell, this.land.rows));
  }
}
