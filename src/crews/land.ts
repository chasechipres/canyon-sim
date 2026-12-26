// What the firefighters' places are worked out from, taken from the app: roads, water, the ground and the fire so far.
import type { App } from "../app/state.ts";
import { loadSquare } from "../map/load.ts";
import { infoOf, squaresIn } from "../map/window.ts";
import { litAt } from "../sim/frame.ts";
import { NEVER } from "../sim/messages.ts";
import { calmGround, openWater } from "./ground.ts";
import { Roads } from "./roads.ts";
import type { Land } from "./roster.ts";

/** How far a helicopter goes for water, m. An estimate. */
const FARTHEST = 9000;

/** Everything about a fire window that stays the same from fire to fire. */
export interface Place {
  window: object;
  roads: Roads;
  calm: Land["calm"];
  ponds: { x: number; z: number; y: number }[];
}
export async function placeFor(app: App): Promise<Place> {
  const { first, view: { terrain } } = app, { meta, window: w, features } = first, { wide, tall } = infoOf(meta, w);
  const files = await Promise.all(squaresIn(meta, w).map(loadSquare)), ponds: Place["ponds"] = [];
  for (const f of files) for (const pond of f.water ?? []) {
    const at = pond.heights ? null : openWater(pond); // rivers here are too shallow to dip from
    if (!at) continue;
    const [x, z] = app.world(...at);
    ponds.push({ x, z, y: pond.level - terrain.zero });
  }
  const [west, north] = app.world(w.x, w.y + tall);
  return { window: w, ponds, roads: new Roads(features.roads, wide, tall, (e, n) => app.world(w.x + e, w.y + n)), calm: calmGround((x, z) => terrain.heightAt(x, z), west, north, wide, tall) };
}
export function landFor(app: App, place: Place): Land {
  const { session, view: { terrain }, land: { info, structures } } = app, walls = new Set(structures.flatMap((b) => b.cells)), s = session.spec.starts[0], start = app.cellWorld(s?.col ?? info.n / 2, s?.row ?? info.n / 2);
  const far = (p: { x: number; z: number }) => Math.hypot(p.x - start[0], p.z - start[1]), water = [...place.ponds].sort((a, b) => far(a) - far(b))[0];
  return {
    cell: info.cell, start, roads: place.roads, calm: place.calm, water: water && far(water) < FARTHEST ? water : null,
    at: (c, r) => app.cellWorld(c, r),
    height: (x, z) => terrain.heightAt(x, z),
    built: (x, z) => {
      const [c, r] = app.cell(x, z);
      return walls.has(r * info.n + c);
    },
    litAt: (x, z) => {
      const f = session.frame;
      return f ? litAt(f, ...app.cell(x, z)) : NEVER;
    },
  };
}
