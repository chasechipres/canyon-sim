// Runs floods away from the page. A new storm starts over from the first drop; another plan for the same storm uses what was
// already worked out.
import { decode } from "fast-png";
import type { Meta } from "../../map/decode.ts";
import { mapFetch } from "../../map/files.ts";
import { decodeFire, unzip } from "../../map/tiles.ts";
import { joinFeatures, joinGrids, squaresIn, type SquareFile } from "../../map/window.ts";
import { readBeds } from "./beds.ts";
import { Basin, Flood, Tally, type FloodFrame } from "./flood.ts";
import type { FromRain, ToRain } from "./messages.ts";
import type { WetPlaces } from "./places.ts";
import type { FloodPlan } from "./protect.ts";

/** Work this long before hearing what the page has to say, ms. */
const TURN = 60;

if (typeof document === "undefined" && typeof self !== "undefined" && "postMessage" in self) {
  const post = (m: FromRain, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
  const breath = () => new Promise((r) => setTimeout(r));
  let basin: Basin | null = null, flood: Flood | null = null, run = 0, storm = 0;
  /** Plans to try once the storm itself is worked out. */
  let tries: { id: string; plan: FloodPlan }[] = [], trying = false;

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
    post({ type: "ready", lines: basin.lines, canyon: basin.mouth >= 0 });
  };

  /** Show a storm with a plan in force, from its first drop, as fast as it can be worked out. */
  const follow = async (mine: number, f: Flood, plan: FloodPlan) => {
    const tally = new Tally(f, plan), out = (frame: FloodFrame) => post({ type: "frame", run: mine, frame, end: f.end }, [frame.shut.buffer, frame.cut.buffer]);
    for (;;) {
      const until = performance.now() + TURN;
      let level = false;
      while (performance.now() < until && !((level = tally.catchUp(out, TURN)) && f.done)) if (level) f.step();
      if (level && f.done) break;
      await breath();
      if (mine !== run) return;
    }
    post({ type: "done", run: mine, result: tally.result() });
    void tryAll().catch(trouble);
  };
  const tryAll = async () => {
    if (trying || !flood?.done) return;
    trying = true;
    for (let next; (next = tries.shift());) {
      const mine: Flood = flood!, tally = new Tally(mine, next.plan);
      let whole = false;
      while (mine === flood && !(whole = tally.catchUp(() => {}, TURN))) await breath();
      if (whole && mine === flood) post({ type: "tried", run: storm, id: next.id, result: tally.result() });
    }
    trying = false;
  };

  const trouble = (e: Error) => post({ type: "failed", message: e.message });
  self.onmessage = ({ data: m }: MessageEvent<ToRain>) => {
    if (m.type === "load") return void load(m).catch(trouble);
    if (m.type === "stop") {
      run = -1;
      flood = null;
      storm = -1;
      tries = [];
    } else if (!basin) return;
    else if (m.type === "try") {
      if (m.run === storm) tries.push(m);
      void tryAll().catch(trouble);
    } else {
      run = m.run;
      if (m.type === "run") {
        storm = run;
        tries = [];
        flood = new Flood(basin, m.spec);
      }
      if (flood) follow(run, flood, m.plan).catch(trouble);
    }
  };
}
