// The coloured layers laid on the ground: the fuel map, and marks on homes.
import { loadGrids } from "../map/load.ts";
import { fuelModel } from "../sim/fuelModels.ts";
import type { App } from "./state.ts";

export const FUEL_GROUPS: { name: string; from: number; to: number; color: [number, number, number] }[] = [
  { name: "Grass", from: 101, to: 109, color: [236, 215, 120] },
  { name: "Sage and grass", from: 121, to: 124, color: [186, 190, 110] },
  { name: "Brush (oak, tall sage)", from: 141, to: 149, color: [196, 112, 58] },
  { name: "Trees over brush", from: 161, to: 165, color: [70, 146, 92] },
  { name: "Trees over leaf litter", from: 181, to: 189, color: [32, 96, 66] },
  { name: "Cut or fallen wood", from: 201, to: 204, color: [130, 70, 130] },
];
export function fuelName(code: number): string {
  if (code < 101) return ({ 91: "Road or building", 92: "Snow or ice", 93: "Watered ground", 98: "Water", 99: "Bare ground" } as Record<number, string>)[code] ?? "Doesn't burn";
  const m = fuelModel(code);
  return `${FUEL_GROUPS.find((g) => code >= g.from && code <= g.to)?.name ?? "Mixed fuel"} (${m.name})`;
}

let fuel: Uint8Array | null = null, fuelOf: object | null = null;
/** The fuel map is only fetched if someone wants to see it, and again when the fire window moves. */
export async function needFuel(app: App): Promise<void> {
  const { meta, window } = app.first;
  if (fuelOf === window) return;
  fuelOf = window;
  fuel = null;
  try {
    const { grids } = await loadGrids(meta, window), { past, land } = app;
    if (fuelOf !== window) return;
    fuel = (past ? (await import("../map/pastFire.ts")).plantsBefore(past, window, land.info, grids, land.roads) : grids).fuel;
    if (fuelOf !== window) return;
    drawGround(app);
  } catch {
    if (fuelOf === window) fuelOf = null;
    app.notice("The fuel map didn't load");
  }
}

export function drawGround(app: App) {
  if (app.fuelShown) void needFuel(app);
  const tex = app.view.terrain.overlay, out = tex.image.data as Uint8Array, { roads, info: { n, rows } } = app.land;
  for (let i = 0; i < n * rows; i++) {
    const o = 4 * i;
    out[o + 3] = 0;
    if (app.fuelShown && fuel) {
      const code = roads[i] ? 91 : fuel[i], g = FUEL_GROUPS.find((q) => code >= q.from && code <= q.to);
      const [red, green, blue] = g?.color ?? [150, 150, 155], deep = g ? 1 - (code - g.from) * 0.05 : 1;
      out[o] = red * deep;
      out[o + 1] = green * deep;
      out[o + 2] = blue * deep;
      out[o + 3] = 185;
    }
  }
  tex.clearUpdateRanges();
  tex.needsUpdate = true;
}

/** Homes that have lost their way out, purple. */
export function markHomes(app: App) {
  const list = app.land.structures, marks = new Uint8Array(4 * list.length), f = app.session.frame, now = app.session.now;
  list.forEach((s, k) => {
    if (f && s.kind === "home" && f.cutOffAt[k] <= now && f.structLit[k] > now) marks.set([196, 92, 214, 230], 4 * k);
  });
  app.view.buildings.setMarks(marks);
}
