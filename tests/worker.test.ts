// The simulation's worker, run here with its messages handed over the way a browser does it: an array that's given away is
// empty for whoever sent it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { cellAt, emptyPlan } from "../src/map/scenario.ts";
import { infoOf, windowAt } from "../src/map/window.ts";
import type { Meta } from "../src/map/decode.ts";
import { add, noFire } from "../src/sim/frame.ts";
import { NEVER, type Frame, type FromSim, type RunSpec, type ToSim } from "../src/sim/messages.ts";
import { EVENING } from "../src/weather/presets.ts";

const data = new URL("../public/data/", import.meta.url), START: [number, number] = [2105, 595];

test("the worker sends every cell that catches, once", async () => {
  const got: FromSim[] = [], page = globalThis as unknown as { self: unknown; fetch: typeof fetch }, was = page.fetch;
  let heard = () => {};
  const self = { postMessage: (m: FromSim, transfer: Transferable[] = []) => { got.push(structuredClone(m, { transfer })); heard(); }, onmessage: null as unknown as (e: { data: ToSim }) => void };
  page.self = self;
  page.fetch = async (url) => new Response(readFileSync(new URL(String(url), data)));
  const until = async (done: () => boolean) => {
    while (!done()) await new Promise<void>((ok) => (heard = ok));
  };
  try {
    await import("../src/sim/worker.ts");
    const say = (m: ToSim) => self.onmessage({ data: m }), meta = JSON.parse(readFileSync(new URL("meta.json", data), "utf8")) as Meta;
    const window = windowAt(meta, ...START), info = infoOf(meta, window), [col, row] = cellAt(info, START[0] - window.x, START[1] - window.y);
    say({ type: "load", dir: "", window });
    await until(() => got.some((m) => m.type === "ready"));
    const spec: RunSpec = { seed: 1, start: Date.parse(EVENING.date), weather: EVENING.weather, before: [], embers: true, starts: [{ t: 0, col, row }], plan: emptyPlan(info.n * info.rows), tags: [] };
    say({ type: "run", run: 1, spec });
    let f: Frame | null = null, steps = 0, cells = 0, acres = 0;
    for (let t = 600; t <= 3600; t += 600) {
      say({ type: "until", t });
      await until(() => got.some((m) => m.type === "failed" || (m.type === "step" && m.t >= t)));
      for (const m of got.splice(0)) {
        assert.notEqual(m.type, "failed");
        if (m.type !== "step") continue;
        add((f ??= noFire(1, m.n, m.rows)), m);
        steps++;
        cells += m.cells.length;
        acres = m.stats.at(-1)?.burnedHa ?? acres;
      }
    }
    assert.ok(steps > 6 && f!.count > 500, `${steps} messages, ${f!.count} cells`);
    assert.equal(cells, new Set(f!.order.subarray(0, f!.count)).size, "none twice");
    assert.equal(f!.count, f!.lit.reduce((n, t) => n + (t < NEVER ? 1 : 0), 0));
    assert.ok(Math.abs(acres - f!.count / 100) < 1e-6, "as many as the simulation says have burned"); // 100 cells of 10 m to a hectare
  } finally {
    page.fetch = was;
    delete (page as { self?: unknown }).self;
  }
});
