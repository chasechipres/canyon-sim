// Runs floods away from the page.
import { decode } from "fast-png";
import type { Meta } from "../../map/decode.ts";
import { mapFetch } from "../../map/files.ts";
import { decodeFire, unzip } from "../../map/tiles.ts";
import { joinFeatures, joinGrids, squaresIn, type SquareFile } from "../../map/window.ts";
import { readBeds } from "./beds.ts";
import { Basin, Flood, type FloodFrame } from "./flood.ts";
import type { FromRain, ToRain } from "./messages.ts";
import type { WetPlaces } from "./places.ts";

/** Work this long before hearing what the page has to say, ms. */
const TURN = 60;

if (typeof document === "undefined" && typeof self !== "undefined" && "postMessage" in self) {
  const post = (m: FromRain, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
  const breath = () => new Promise((r) => setTimeout(r));
  let basin: Basin | null = null, run = 0;

  const load = async ({ dir, window: w, files }: Extract<ToRain, { type: "load" }>) => {
    const ok = async (r: Promise<Response>) => {
      const got = await r;
      if (!got.ok) throw new Error(`${got.url.split("/").pop()} didn't load (${got.status})`);
      return got;
    };
    const get = (f: string) => ok(mapFetch(dir + f)), own = (f: string) => ok(fetch(f));
    const meta = (await (await get("meta.json")).json()) as Meta, names = squaresIn(meta, w), cell = meta.grid.cell_m;
    const wide = (meta.whole[2] - meta.whole[0]) / cell, col = (w.x - meta.whole[0]) / cell, row = (meta.whole[3] - w.y - (w.tall ?? meta.size_m)) / cell, n = (w.wide ?? meta.size_m) / cell, rows = (w.tall ?? meta.size_m) / cell;
    const inside = (i: number) => i % wide >= col && i % wide < col + n && i >= row * wide && i < (row + rows) * wide;
    const [squares, fire, wet, beds, soil, { mixes }] = await Promise.all([
      Promise.all(names.map(async (q) => (await (await get(`squares/${q}.json`)).json()) as SquareFile)),
      Promise.all(names.map(async (q) => decodeFire(await unzip(await (await get(`fire/${q}.bin`)).arrayBuffer()), meta.elev.base_m, meta.elev.step_m))),
      own(files.wet).then((r) => r.json() as Promise<WetPlaces>),
      own(files.creeks).then(async (r) => readBeds(await unzip(await r.arrayBuffer()), meta.elev.base_m, inside)),
      own(files.soil).then(async (r) => decode(await r.arrayBuffer()).data as Uint8Array),
      own(files.mixes).then((r) => r.json() as Promise<{ mixes: (number[] | null)[] }>),
    ]);
    const { grids, elev } = joinGrids(meta, w, fire);
    basin = new Basin(meta, w, { ...joinFeatures(w, names, squares), grids, elev }, wet, { cell: soil, mixes }, beds);
    post({ type: "ready", lines: basin.lines });
  };

  /** A storm from its first drop, as fast as it can be worked out. */
  const follow = async (mine: number, flood: Flood) => {
    const out = (frame: FloodFrame) => post({ type: "frame", run: mine, frame, end: flood.end }, [frame.flow.buffer, frame.shut.buffer, frame.cut.buffer]);
    out(flood.picture());
    while (!flood.done) {
      const until = performance.now() + TURN;
      while (!flood.done && performance.now() < until) {
        const frame = flood.step();
        if (frame) out(frame);
      }
      await breath();
      if (mine !== run) return;
    }
    post({ type: "done", run: mine, result: flood.result() });
  };

  const trouble = (e: Error) => post({ type: "failed", message: e.message });
  self.onmessage = ({ data: m }: MessageEvent<ToRain>) => {
    if (m.type === "load") void load(m).catch(trouble);
    else if (m.type === "stop") run = -1;
    else if (basin) follow((run = m.run), new Flood(basin, m.spec)).catch(trouble);
  };
}
