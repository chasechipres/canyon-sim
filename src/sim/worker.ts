// Runs fires away from the page. A run is described completely by its RunSpec, so any change (a new fire start, a
// new plan) simply runs it again from the beginning: same seed, same weather, same luck.
import type { Meta } from "../map/decode.ts";
import { mapFetch } from "../map/files.ts";
import type { PastFire } from "../map/pastFire.ts";
import { decodeFire, unzip } from "../map/tiles.ts";
import { joinFeatures, joinGrids, squaresIn, type SquareFile, type Window } from "../map/window.ts";
import { weatherAt, type Hour } from "../weather/feeds.ts";
import { compare } from "./compare.ts";
import type { Fire, Stats } from "./fire.ts";
import { NEVER, type FromSim, type RunSpec, type ToSim } from "./messages.ts";
import { forceOnRecord } from "./response.ts";
import { Rig } from "./rig.ts";
import { routes } from "./routes.ts";
import { settle } from "./settings.ts";
import type { Weather } from "./weather.ts";
import { windsOver } from "./windField.ts";

if (typeof document === "undefined" && typeof self !== "undefined" && "postMessage" in self) {
  const post = (m: FromSim, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
  let rig: Rig | null = null, fire: Fire | null = null, spec: RunSpec | null = null;
  let run = 0, until = 0, startsDone = 0, eventsSent = 0, shiftsSent = 0, windSent = "", job = 0, looping = false;
  let stats: Stats[] = [];
  /** Where on the map the fire window is. */
  let place: Window = { x: 0, y: 0 };

  const weatherOf = (s: RunSpec) => (Array.isArray(s.weather) ? (t: number) => weatherAt(s.weather as Hour[], new Date(s.start + t * 1000)) : () => s.weather as Weather);

  const windsOf = (s: RunSpec) => s.winds && windsOver(s.winds.times, s.winds.fields, s.start);

  const forceOf = ({ crews, settings }: RunSpec) => {
    if (!crews) return undefined;
    const all = settle(settings), force = forceOnRecord(crews.reports, crews.firstMinutes ?? all.firstCrews, all.allCrews);
    return force ? (t: number) => force(t - crews.from) : undefined;
  };

  const load = async (dir: string, past?: PastFire) => {
    const window = place;
    const get = async (f: string) => {
      const r = await mapFetch(dir + f);
      if (!r.ok) throw new Error(`${f} didn't load (${r.status})`);
      return r;
    };
    const meta = (await (await get("meta.json")).json()) as Meta, names = squaresIn(meta, window);
    const [files, squares] = await Promise.all([
      Promise.all(names.map(async (q) => (await (await get(`squares/${q}.json`)).json()) as SquareFile)),
      Promise.all(names.map(async (q) => decodeFire(await unzip(await (await get(`fire/${q}.bin`)).arrayBuffer()), meta.elev.base_m, meta.elev.step_m))),
    ]);
    rig = new Rig({ meta, features: joinFeatures(window, names, files).features, ...joinGrids(meta, squares) }, past && { fire: past, window });
    post({ type: "ready" });
  };

  const begin = (r: number, s: RunSpec) => {
    spec = s;
    run = r;
    until = 0;
    startsDone = eventsSent = shiftsSent = 0;
    windSent = "";
    fire = rig!.fire({ seed: s.seed, start: s.start, weather: weatherOf(s), before: s.before, embers: s.embers, settings: s.settings, winds: windsOf(s), force: forceOf(s) }, s.plan, s.tags);
    light();
    stats = [fire.stats()];
    send();
  };
  /** Fires start on whole minutes, so running again gives exactly the same fire. */
  const light = () => {
    while (startsDone < spec!.starts.length && spec!.starts[startsDone].t <= fire!.t + 1e-6) {
      const s = spec!.starts[startsDone++];
      fire!.ignite(s.col, s.row);
    }
  };

  const send = () => {
    const f = fire!, { c0, r0, c1, r1 } = f.touched;
    const box = c1 < 0 ? { c: 0, r: 0, w: 0, h: 0 } : { c: c0, r: r0, w: c1 - c0 + 1, h: r1 - r0 + 1 };
    const lit = new Float32Array(box.w * box.h).fill(NEVER), look = new Uint8Array(4 * lit.length);
    for (let k = 0; k < lit.length; k++) {
      const i = (box.r + ((k / box.w) | 0)) * f.n + box.c + (k % box.w);
      if (!f.state[i]) continue;
      lit[k] = f.litAt[i];
      look[4 * k] = Math.min(255, 25.5 * Math.log2(1 + f.intensity[i] / 100));
      look[4 * k + 1] = Math.min(255, Math.max(1, f.flamesFor[i] / 8));
      look[4 * k + 2] = Math.min(255, f.glowFor[i] / 16);
      look[4 * k + 3] = 85 * f.crowned[i];
    }
    const never = (a: Float32Array) => a.map((v) => (v === Infinity ? NEVER : v));
    const structLit = never(f.structLitAt), cutOffAt = never(f.cutOffAt);
    const tankAt = Float32Array.from(f.hazards, (h) => (h.state === 2 ? h.failsAt : NEVER));
    post({ type: "frame", run, t: f.t, box, lit, look, structLit, cutOffAt, tankAt, stats, events: f.events.slice(eventsSent), shifts: f.shifts.slice(shiftsSent) }, [lit.buffer, look.buffer] as Transferable[]);
    eventsSent = f.events.length;
    shiftsSent = f.shifts.length;
    stats = [];
    // The drawn wind follows the steady wind, not every gust: gusts come and go faster than anyone can read arrows.
    const w = f.weather, key = `${w.windSpeed.toFixed(1)} ${Math.round(w.windFromDeg / 5)} ${Math.round(w.solar / 200)} ${spec!.winds ? Math.floor(f.t / 1800) : ""}`;
    if (key !== windSent) {
      windSent = key;
      const { speed, toward } = f.windNow();
      const field = f.windMap();
      post({ type: "wind", run, t: f.t, weather: w, speed, toward, m: f.land.wind.m, field }, [field.buffer] as Transferable[]);
    }
  };

  const loop = () => {
    looping = false;
    if (!fire || fire.t >= until) return;
    const began = performance.now(), r = run;
    while (fire.t < until && performance.now() - began < 90) {
      fire.advance(60);
      light();
      stats.push(fire.stats());
    }
    if (r === run) send();
    go();
  };
  const go = () => {
    if (looping || !fire || fire.t >= until) return;
    looping = true;
    setTimeout(loop); // lets new messages in between chunks
  };

  const runCompare = (m: Extract<ToSim, { type: "compare" }>) => {
    const mine = ++job;
    const starts = m.spec.starts.map((s): [number, number] => [s.col, s.row]);
    const steps = compare(rig!, { starts, start: m.spec.start, weather: weatherOf(m.spec), before: m.spec.before, settings: m.spec.settings, winds: windsOf(m.spec), force: forceOf(m.spec), hours: m.hours, runs: m.runs, plans: m.plans, tags: m.spec.tags });
    const next = () => {
      if (mine !== job) return;
      const s = steps.next();
      if (s.done) return;
      post({ type: "progress", ...s.value });
      setTimeout(next);
    };
    next();
  };

  self.onmessage = async (e: MessageEvent<ToSim>) => {
    const m = e.data;
    try {
      switch (m.type) {
        case "load": fire = null; place = m.window; await load(m.dir, m.past); break;
        case "run": begin(m.run, m.spec); break;
        case "until": until = Math.max(until, m.t); go(); break;
        case "inspect": if (fire) post({ type: "inspect", ask: m.ask, spot: fire.inspect(m.col, m.row) }); break;
        case "routes": if (fire) post({ type: "routes", run, routes: routes(fire, m.heads) }); break;
        case "compare": runCompare(m); break;
        case "stop": job++; break;
      }
    } catch (err) {
      post({ type: "failed", why: (err as Error).message });
    }
  };
}
