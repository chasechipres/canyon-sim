// Runs fires away from the page. A run is described completely by its RunSpec, so any change (a new fire start, a
// new plan) simply runs it again from the beginning: same seed, same weather, same luck.
import type { Meta } from "../map/decode.ts";
import { mapFetch } from "../map/files.ts";
import type { PastFire } from "../map/pastFire.ts";
import { decodeFire, unzip } from "../map/tiles.ts";
import { joinFeatures, joinGrids, squaresIn, widened, type SquareFile, type Window } from "../map/window.ts";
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

/** The window grows when the fire is this many cells from its edge: 2 km. Embers rarely fly further. */
export const ROOM = 200;

if (typeof document === "undefined" && typeof self !== "undefined" && "postMessage" in self) {
  const post = (m: FromSim, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
  let rig: Rig | null = null, fire: Fire | null = null, spec: RunSpec | null = null;
  let run = 0, until = 0, startsDone = 0, eventsSent = 0, shiftsSent = 0, windSent = "", job = 0, looping = false;
  let stats: Stats[] = [];
  /** Where on the map the fire window is, and how many times it has grown. */
  let place: Window = { x: 0, y: 0 }, grown = 0;
  let dir = "", meta: Meta, past: PastFire | undefined;
  /** The fire has stopped at the window's edge until there's more room, and whether it has to do without. */
  let held = false, stay = false;
  /** Bigger windows being made or ready, by where they are. */
  const bigger = new Map<string, Promise<Rig>>();

  const weatherOf = (s: RunSpec) => (Array.isArray(s.weather) ? (t: number) => weatherAt(s.weather as Hour[], new Date(s.start + t * 1000)) : () => s.weather as Weather);

  const windsOf = (s: RunSpec) => s.winds && windsOver(s.winds.times, s.winds.fields, s.start);

  const forceOf = ({ crews, settings }: RunSpec) => {
    if (!crews) return undefined;
    const all = settle(settings), force = forceOnRecord(crews.reports, crews.firstMinutes ?? all.firstCrews, all.allCrews);
    return force ? (t: number) => force(t - crews.from) : undefined;
  };

  const get = async (f: string) => {
    const r = await mapFetch(dir + f);
    if (!r.ok) throw new Error(`${f} didn't load (${r.status})`);
    return r;
  };
  /** The land of a window. One that grew is made the way it grew, so its wind is the same. */
  const build = async (window: Window, from?: Rig): Promise<Rig> => {
    from ??= window.from && (await build(window.from));
    const names = squaresIn(meta, window);
    const [files, squares] = await Promise.all([
      Promise.all(names.map(async (q) => (await (await get(`squares/${q}.json`)).json()) as SquareFile)),
      Promise.all(names.map(async (q) => decodeFire(await unzip(await (await get(`fire/${q}.bin`)).arrayBuffer()), meta.elev.base_m, meta.elev.step_m))),
    ]);
    return new Rig({ meta, window, features: joinFeatures(window, names, files).features, ...joinGrids(meta, window, squares) }, past && { fire: past, window }, from);
  };
  const load = async (m: Extract<ToSim, { type: "load" }>) => {
    fire = null;
    bigger.clear();
    ({ dir, past, window: place } = m);
    grown = 0;
    meta = (await (await get("meta.json")).json()) as Meta;
    rig = await build(place);
    post({ type: "ready" });
  };

  /** Stop at the edge and get more land ready, if the map has any. False if there's nothing to wait for. */
  const cramped = (): boolean => {
    const to = stay ? null : widened(meta, place, fire!.nearEdge(ROOM));
    if (!to) return false;
    held = true;
    const mine = run, from = place, key = [to.x, to.y, to.wide, to.tall].join();
    let made = bigger.get(key);
    if (!made) bigger.set(key, (made = build(to, rig!)));
    made.then(() => {
      if (mine === run && place === from) post({ type: "cramped", run, window: to });
    }, (e: Error) => {
      bigger.delete(key);
      if (mine !== run || place !== from) return;
      post({ type: "stuck", why: e.message });
      goOn();
    });
    return true;
  };
  const goOn = () => {
    stay = true;
    held = false;
    go();
  };
  const grow = async (m: Extract<ToSim, { type: "grow" }>) => {
    const next = await bigger.get([m.window.x, m.window.y, m.window.wide, m.window.tall].join())!, s = (spec = m.spec);
    if (fire) fire = next.grow(fire, rig!, asRun(s), s.plan, s.tags);
    rig = next;
    place = m.window;
    grown++;
    bigger.clear();
    held = false;
    windSent = "";
    if (!fire) return;
    send();
    go();
  };

  const asRun = (s: RunSpec) => ({ seed: s.seed, start: s.start, weather: weatherOf(s), before: s.before, embers: s.embers, settings: s.settings, winds: windsOf(s), force: forceOf(s) });

  const begin = (r: number, s: RunSpec) => {
    held = stay = false;
    spec = s;
    run = r;
    until = 0;
    startsDone = eventsSent = shiftsSent = 0;
    windSent = "";
    fire = rig!.fire(asRun(s), s.plan, s.tags);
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
    post({ type: "frame", run, grown, t: f.t, box, lit, look, structLit, cutOffAt, tankAt, stats, events: f.events.slice(eventsSent), shifts: f.shifts.slice(shiftsSent) }, [lit.buffer, look.buffer] as Transferable[]);
    eventsSent = f.events.length;
    shiftsSent = f.shifts.length;
    stats = [];
    // The drawn wind follows the steady wind, not every gust: gusts come and go faster than anyone can read arrows.
    const w = f.weather, key = `${w.windSpeed.toFixed(1)} ${Math.round(w.windFromDeg / 5)} ${Math.round(w.solar / 200)} ${spec!.winds ? Math.floor(f.t / 1800) : ""}`;
    if (key !== windSent) {
      windSent = key;
      const { speed, toward } = f.windNow();
      const field = f.windMap();
      post({ type: "wind", run, grown, t: f.t, weather: w, speed, toward, m: f.land.wind.m, rows: f.land.wind.rows, field }, [field.buffer] as Transferable[]);
    }
  };

  const loop = () => {
    looping = false;
    if (!fire || held || fire.t >= until) return;
    const began = performance.now(), r = run;
    while (fire.t < until && performance.now() - began < 90 && !cramped()) {
      fire.advance(60);
      light();
      stats.push(fire.stats());
    }
    if (r === run) send();
    go();
  };
  const go = () => {
    if (looping || held || !fire || fire.t >= until) return;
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

  /** One message at a time, in order: a run must wait for the land it's on. */
  let line = Promise.resolve();
  self.onmessage = (e: MessageEvent<ToSim>) => void (line = line.then(() => hear(e.data)));
  const hear = async (m: ToSim) => {
    try {
      switch (m.type) {
        case "load": await load(m); break;
        case "run": begin(m.run, m.spec); break;
        case "until": until = Math.max(until, m.t); go(); break;
        case "grow": await grow(m); break;
        case "stay": goOn(); break;
        case "inspect": if (fire) post({ type: "inspect", ask: m.ask, spot: fire.inspect(m.col, m.row) }); break;
        case "routes": if (fire) post({ type: "routes", run, grown, routes: routes(fire, m.heads) }); break;
        case "compare": runCompare(m); break;
        case "stop": job++; break;
      }
    } catch (err) {
      post({ type: "failed", why: (err as Error).message });
    }
  };
}
