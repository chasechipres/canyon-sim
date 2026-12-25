// Runs floods away from the page. A new spec starts over from the first drop.
import { decode } from "fast-png";
import type { Meta } from "../../map/decode.ts";
import { mapFetch } from "../../map/files.ts";
import { decodeFire, unzip } from "../../map/tiles.ts";
import { joinFeatures, joinGrids, squaresIn, type SquareFile } from "../../map/window.ts";
import { linesIn, readBeds, type Lines } from "./beds.ts";
import { Basin, Flood, MOUTH } from "./flood.ts";
import type { FromRain, ToRain } from "./messages.ts";
import type { WetPlaces } from "./places.ts";
import { fallen, rateAt } from "./storm.ts";

/** Storm seconds between pictures of the creeks. */
const FRAME_S = 300;

if (typeof document === "undefined" && typeof self !== "undefined" && "postMessage" in self) {
  const post = (m: FromRain, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
  let basin: Basin | null = null, lines: Lines, run = 0, mouth = 0;

  const ok = async (r: Response) => {
    if (!r.ok) throw new Error(`${r.url} didn't load (${r.status})`);
    return r;
  };
  const load = async ({ dir, window: w, files }: Extract<ToRain, { type: "load" }>) => {
    const get = async (f: string) => ok(await mapFetch(dir + f)), own = async (f: string) => ok(await fetch(f));
    const meta = (await (await get("meta.json")).json()) as Meta, names = squaresIn(meta, w);
    const [squares, fire, wet, beds, soil, mixes] = await Promise.all([
      Promise.all(names.map(async (q) => (await (await get(`squares/${q}.json`)).json()) as SquareFile)),
      Promise.all(names.map(async (q) => decodeFire(await unzip(await (await get(`fire/${q}.bin`)).arrayBuffer()), meta.elev.base_m, meta.elev.step_m))),
      own(files.wet).then((r) => r.json() as Promise<WetPlaces>),
      own(files.creeks).then(async (r) => readBeds(await unzip(await r.arrayBuffer()), meta.elev.base_m)),
      own(files.soil).then(async (r) => decode(await r.arrayBuffer()).data as Uint8Array),
      own(files.mixes).then((r) => r.json() as Promise<{ mixes: (number[] | null)[] }>),
    ]);
    basin = new Basin(meta, w, { ...joinFeatures(w, names, squares), ...joinGrids(meta, w, fire) }, wet, { cell: soil, mixes: mixes.mixes });
    lines = linesIn(beds, basin.wideAll, basin.where, basin.ground.drains);
    mouth = basin.creekNear(MOUTH[0] - w.x, MOUTH[1] - w.y);
    post({ type: "ready", lines });
  };

  const go = async (mine: number, spec: Extract<ToRain, { type: "run" }>["spec"]) => {
    const flood = new Flood(basin!, spec, mouth), home = basin!.structures.map((s) => s.kind === "home");
    const picture = () => {
      const { t, flow } = flood.creeks, seen = Float32Array.from(lines.place, (q) => flow[q]);
      const shut = Uint32Array.from(new Set(flood.toll.spots.filter((_, k) => flood.toll.now[k] >= 2).map((s) => s.road)));
      const frame = { t, flow: seen, fallen: fallen(spec.storm, t), rate: rateAt(spec.storm, t), shut, cutOff: flood.toll.cut.reduce((a, v, k) => a + (v && home[k] ? 1 : 0), 0) };
      post({ type: "frame", run: mine, frame, end: flood.end }, [seen.buffer, shut.buffer]);
    };
    picture();
    while (!flood.done) {
      flood.step();
      if (flood.creeks.t % FRAME_S === 0) {
        picture();
        await new Promise((r) => setTimeout(r)); // hear about a new run
        if (mine !== run) return;
      }
    }
    post({ type: "done", run: mine, result: flood.result() });
  };

  const trouble = (e: Error) => post({ type: "failed", message: e.message });
  self.onmessage = ({ data: m }: MessageEvent<ToRain>) => {
    if (m.type === "load") load(m).catch(trouble);
    else if (basin) go((run = m.run), m.spec).catch(trouble);
  };
}
