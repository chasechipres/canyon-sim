// More room for a fire that's coming to the edge of its window, where the map goes on: another row of squares there. The
// simulation waits meanwhile, and nothing on screen changes. Fetched the first time a fire gets that far.
import type { FirstLook } from "../map/load.ts";
import { loadWindow } from "../map/load.ts";
import type { PastHere } from "../map/loadPast.ts";
import { emptyPlan } from "../map/scenario.ts";
import { infoOf, shiftBetween, type Window } from "../map/window.ts";
import type { Grown } from "../sim/frame.ts";
import { shiftWinds } from "../sim/windField.ts";
import type { App } from "./state.ts";

export async function widen(app: App, to: Window): Promise<void> {
  const { session, past } = app, { meta, window: was, slots } = app.first, { run } = session, info = infoOf(meta, to);
  let first: FirstLook, here: PastHere | null = null;
  try {
    first = await loadWindow(meta, to);
    if (past) here = (await import("../map/loadPast.ts")).placed(past, to, info);
  } catch (err) {
    session.onStuck((err as Error).message);
    return session.stay();
  }
  // Moved, or running again with something changed: then the simulation asks again if it still needs to.
  if (app.first.window !== was || session.run !== run) return;
  const { dc, dr } = shiftBetween(meta, was, to), start = new Map<string, number>();
  first.slots.forEach((s, k) => s.k || start.set(s.square, k));
  const by: Grown = { n: info.n, rows: info.rows, dc, dr, building: slots.map((s) => start.get(s.square)! + s.k), of: first.slots.length }, { plan, land: { info: { n, rows } } } = app;
  app.first = first;
  app.here = here;
  app.settle(); // with whatever was planned out there before
  const next = app.plan, old = new Set(by.building as number[]);
  for (let r = 0; r < rows; r++) next.land.set(plan.land.subarray(r * n, (r + 1) * n), (r + dr) * info.n + dc);
  for (const k of ["hardened", "clearEdge"] as const) next[k] = new Set([...[...next[k]].filter((b) => !old.has(b)), ...[...plan[k]].map((b) => by.building[b])]);
  app.conditions = { ...app.conditions, winds: shiftWinds(app.conditions.winds, dc, dr) };
  app.view.widen(first);
  session.grow(to, by, { plan: app.usePlan ? next : emptyPlan(next.land.length), tags: app.simTags });
  app.changed();
}
