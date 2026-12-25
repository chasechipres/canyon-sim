import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readMap } from "../src/map/readFiles.ts";
import { cellAt } from "../src/map/scenario.ts";
import { infoOf } from "../src/map/window.ts";
import type { FromSim, RunSpec, ToSim } from "../src/sim/messages.ts";

test("the simulation sends each burned cell to the page once", async () => {
  const { meta, window } = readMap(), [col, row] = cellAt(infoOf(meta, window), 6000, 6000), UNTIL = 3 * 3600;
  let cells = 0, burned = 0, steps = 0, done = () => {}, failed = (_: Error) => {};
  const over = new Promise<void>((ok, no) => ([done, failed] = [ok, no]));
  const page = {
    onmessage: null as null | ((e: { data: ToSim }) => void),
    // As a browser does it: what's handed over is gone here.
    postMessage(sent: FromSim, handed: Transferable[]) {
      const m = structuredClone(sent, { transfer: handed });
      if (m.type === "failed") return failed(new Error(m.why));
      if (m.type !== "step") return;
      steps++;
      cells += m.cells.length;
      burned = Math.round((m.stats.at(-1)?.burnedHa ?? 0) * 100);
      if (m.t >= UNTIL) done();
    },
  };
  Object.assign(globalThis, { self: page, fetch: async (url: string) => new Response(await readFile(`public/data/${url.split("data/")[1]}`)) });
  await import("../src/sim/worker.ts");
  const weather = { windSpeed: 9, windGust: 13, windFromDeg: 240, tempC: 32, rh: 10, solar: 600, rain: 0, snowDepth: 0, liveHerb: 40, liveWoody: 80 };
  const plan = { land: new Uint8Array(meta.grid.px ** 2), hardened: new Set<number>(), clearEdge: new Set<number>() };
  const spec: RunSpec = { seed: 1, start: Date.parse("2025-08-04T18:40-06:00"), weather, before: [], embers: true, starts: [{ t: 0, col, row }], plan, tags: [] };
  for (const m of [{ type: "load", dir: "data/", window }, { type: "run", run: 1, spec }, { type: "until", t: UNTIL }] as ToSim[]) page.onmessage!({ data: m });
  await over;
  assert.ok(steps > 3 && burned > 100, `${steps} steps, ${burned} cells`);
  assert.equal(cells, burned);
});
