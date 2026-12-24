// Runs the simulation on real past fires and scores it against what really burned.
//   npm run replay                          every fire in replays/
//   npm run replay -- --fire parleys-canyon-2021 --runs 10
//   npm run replay -- --winds model        with a wind for every 3 km instead of one for the whole map
//   npm run replay -- --winds measured     NOAA's own correction by weather stations (URMA)
//   npm run replay -- --crews none         without firefighters (they fight it as the agencies' reports say otherwise)
//   npm run replay -- --on-map --fire parleys-canyon-2021     on the app's own map instead of the fire's own square
//                                          (with the plants from before the fire; add --today for the map as it is)
//   npm run replay -- --set shrubMoisture=100 --set windScale=0.8     with some of the fire's numbers changed
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { Fire, type FireInput } from "../src/sim/fire.ts";
import { fuelModel } from "../src/sim/fuelModels.ts";
import { Land } from "../src/sim/land.ts";
import { forceOnRecord, type Report } from "../src/sim/response.ts";
import { match, plainGuess, run, type Match } from "../src/sim/score.ts";
import { settle, type Settings } from "../src/sim/settings.ts";
import { placeOnGrid, windsOver, type WindField } from "../src/sim/windField.ts";
import { parseHours, weatherAt } from "../src/weather/feeds.ts";

const root = new URL("../replays/", import.meta.url);
const arg = (name: string, or: string) => {
  const k = process.argv.indexOf(`--${name}`);
  return k < 0 ? or : process.argv[k + 1];
};

export interface Replay {
  id: string;
  name: string;
  size_m: number;
  grid: { px: number; cell_m: number };
  center: { lat: number; lon: number };
  /** West, south, east and north edges, UTM m. */
  extent_utm: [number, number, number, number];
  ignitions: { col: number; row: number; t: string }[];
  growth: { t: string; share: number }[];
  layers: [string, "u8" | "u16"][];
}

export function readReplay(id: string) {
  const dir = new URL(`${id}/`, root);
  const fire = JSON.parse(readFileSync(new URL("fire.json", dir), "utf8")) as Replay;
  const raw = gunzipSync(readFileSync(new URL("ground.bin.gz", dir)));
  const N = fire.grid.px ** 2, layer: Record<string, Uint8Array | Uint16Array> = {};
  let at = 0;
  for (const [name, kind] of fire.layers) {
    const bytes = kind === "u16" ? 2 * N : N, b = raw.buffer.slice(raw.byteOffset + at, raw.byteOffset + at + bytes) as ArrayBuffer;
    layer[name] = kind === "u16" ? new Uint16Array(b) : new Uint8Array(b);
    at += bytes;
  }
  if (at !== raw.length) throw new Error(`${id}: ground.bin.gz doesn't fit its layer list`);
  const hours = parseHours(JSON.parse(readFileSync(new URL("weather.json", dir), "utf8")), fire.center.lat);
  return { fire, layer, hours };
}

/** The agencies' reports on a fire, if there are any. */
export function readReports(id: string): Report[] {
  const f = new URL(`${id}/response.json`, root);
  return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as { reports: Report[] }).reports : [];
}

/** What the record says about its first minutes: how big it was when it was reported, and when the first crew got there. */
export function readFound(id: string): { acres: number; crewMinutes?: number } {
  const s = JSON.parse(readFileSync(new URL(`${id}/source.json`, root), "utf8")) as { found_acres?: number; first_crew_min?: number };
  return { acres: s.found_acres ?? 0, crewMinutes: s.first_crew_min };
}

/** Winds over the square, one grid an hour: the 3 km weather model's (winds), or corrected by weather stations (winds-measured). */
export function readWinds(id: string, n: number, start: number, file = "winds", at: (c: number, r: number) => [number, number] = (c, r) => [c ? 1 : 0, r ? 1 : 0]): (t: number) => WindField | null {
  const w = JSON.parse(readFileSync(new URL(`${id}/${file}.json`, root), "utf8")) as {
    cols: number; rows: number; corners: Record<"nw" | "ne" | "sw", [number, number]>; time: string[]; speed: number[][]; gust: number[][]; from: number[][];
  };
  const { nw, ne, sw } = w.corners;
  // `at` says where a cell lies in the fire's own square, 0..1 across and down.
  const place = placeOnGrid(n, (c, r) => {
    const [x, y] = at(c, r);
    return [0, 1].map((q) => nw[q] + x * (ne[q] - nw[q]) + y * (sw[q] - nw[q])) as [number, number];
  });
  const fields = w.time.map((_, h): WindField => ({ cols: w.cols, rows: w.rows, place, speed: w.speed[h], gust: w.gust[h], fromDeg: w.from[h] }));
  return windsOver(w.time.map((t) => Date.parse(t + "Z")), fields, start);
}

const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(q * v.length))];
const acres = (cells: number, cell: number) => Math.round((cells * cell * cell) / 4046.86);

export type Winds = "one" | "model" | "measured";

type Ground = Omit<FireInput, "seed" | "start" | "weather" | "before">;
/** Where a fire is simulated: the ground, what really burned on it, and where it started. */
interface Place {
  n: number;
  cell: number;
  ground: Ground;
  real: Uint8Array;
  starts: { col: number; row: number; t: string }[];
  winds: (file: string, start: number) => FireInput["winds"];
}

function onItsOwnSquare(id: string, { fire, layer: g }: ReturnType<typeof readReplay>): Place {
  const { px: n, cell_m: cell } = fire.grid;
  return {
    n, cell, real: g.burned as Uint8Array, starts: fire.ignitions, winds: (file, start) => readWinds(id, n, start, file),
    ground: {
      land: new Land(Float32Array.from(g.elev_dm, (v) => v / 10), n, cell, fire.center.lat, fire.center.lon), fuel: g.fuel as Uint8Array,
      tallCover: g.tall_cover_pct as Uint8Array, tallHeight: Float32Array.from(g.tall_height_dm, (v) => v / 10),
      canopyBase: Float32Array.from(g.canopy_base_dm, (v) => v / 10), canopyDensity: Float32Array.from(g.canopy_density_x100, (v) => v / 100),
      structures: [], hazards: [],
    },
  };
}

/** The same fire on the app's own map, in the window the app would open for it. The map shows what grows there now, after
 * the fire, so unless `today` it takes the plants from before the fire and keeps the map's own ground, roads and buildings. */
async function onTheMap(id: string, today: boolean, { fire, layer: g }: ReturnType<typeof readReplay>): Promise<Place> {
  const { readMap } = await import("../src/map/readFiles.ts"), { windowAt } = await import("../src/map/window.ts"), { Rig } = await import("../src/sim/rig.ts"), { compose, emptyPlan } = await import("../src/map/scenario.ts");
  const [east, north] = (JSON.parse(readFileSync(new URL("../data/region.json", import.meta.url), "utf8")) as { corner_utm: [number, number] }).corner_utm;
  const { px: m, cell_m: k } = fire.grid, [west, south] = fire.extent_utm, s = fire.ignitions[0], S = fire.size_m;
  const corner = windowAt(readMap().meta, west + (s.col + 0.5) * k - east, south + S - (s.row + 0.5) * k - north), map = readMap(corner), rig = new Rig(map);
  const { n, cell, size } = rig.base.info, real = new Uint8Array(n * n);
  /** A window cell, in cells of the fire's own square. */
  const at = (c: number, r: number): [number, number] => [(corner.x + east + (c + 0.5) * cell - west) / k, (south + S - (corner.y + north + size - (r + 0.5) * cell)) / k];
  const plants = compose(rig.base, emptyPlan(n * n), []);
  for (let i = 0; i < real.length; i++) {
    const [c, r] = at(i % n, (i / n) | 0).map(Math.floor), j = r * m + c;
    if (c < 0 || r < 0 || c >= m || r >= m) continue;
    real[i] = g.burned[j] ? 1 : 0;
    if (today || !fuelModel(plants.fuel[i]).burnable || !fuelModel(g.fuel[j]).burnable) continue;
    plants.fuel[i] = g.fuel[j];
    plants.tallCover[i] = g.tall_cover_pct[j];
    plants.tallHeight[i] = g.tall_height_dm[j] / 10;
    plants.canopyBase[i] = g.canopy_base_dm[j] / 10;
    plants.canopyDensity[i] = g.canopy_density_x100[j] / 100;
  }
  const back = (s: { col: number; row: number; t: string }) => ({ t: s.t, col: Math.floor((west + (s.col + 0.5) * k - corner.x - east) / cell), row: Math.floor((corner.y + north + size - (south + S - (s.row + 0.5) * k)) / cell) });
  return {
    n, cell, real, starts: fire.ignitions.map(back), ground: { ...plants, land: rig.land },
    winds: (file, start) => readWinds(id, n, start, file, (c, r) => at(c, r).map((v) => v / m) as [number, number]),
  };
}

export async function replay(id: string, runs: number, settings: Partial<Settings>, o: { winds?: Winds; crews?: "record" | "none"; onMap?: boolean; today?: boolean; draw?: string; stopAtMiddle?: boolean } = {}) {
  const { winds = "one", draw, stopAtMiddle = false } = o, data = readReplay(id), { fire, hours } = data;
  const { n, cell, ground: land, real, starts, winds: windsOf } = o.onMap ? await onTheMap(id, !!o.today, data) : onItsOwnSquare(id, data);
  const start = Math.min(...fire.ignitions.map((s) => Date.parse(s.t)));
  const when = (share: number) => (Date.parse(fire.growth.find((p) => p.share >= share)!.t) - start) / 1000;
  const realCells = real.reduce((a, v) => a + v, 0), reports = readReports(id), found = readFound(id), all = settle(settings), crews = o.crews === "none" ? null : forceOnRecord(reports, found.crewMinutes ?? all.firstCrews, all.allCrews);
  const ground: Omit<FireInput, "seed"> = {
    ...land, start, weather: (t) => weatherAt(hours, new Date(start + t * 1000)), before: hours.filter((h) => h.time.getTime() < start),
    winds: winds === "one" ? undefined : windsOf(winds === "model" ? "winds" : `winds-${winds}`, start), ...(crews && { force: crews }),
  };
  // The look nearest to half the heat given off.
  const middle = fire.growth.reduce((a, b) => (Math.abs(b.share - 0.5) < Math.abs(a.share - 0.5) ? b : a));
  const half = (Date.parse(middle.t) - start) / 1000, end = stopAtMiddle ? half : when(0.95);
  // The first report that gives its size: another check on time, by people instead of a satellite. Early sizes are guesses
  // made from the ground or the air, so one bigger than the fire ever got counts as its final size.
  const first = stopAtMiddle ? undefined : reports.find((r) => r.acres > 0 && r.h <= 36), firstAt = first ? first.h * 3600 : 0;
  // And when its edge was held, or a day and a half in: what it came to in the end.
  const over = stopAtMiddle ? undefined : reports.find((r) => r.contained >= 90 && r.h <= 36) ?? (reports.length ? { h: 36 } : undefined), overAt = over ? over.h * 3600 : 0;
  const rows: (Match & { reach: number; bearing: number; same: number | null; sameOverlap: number; half: number; left: boolean; spots: number; report: number; contained: number; final: number })[] = [];
  // Most were already some acres when they were reported. Light it early enough to be that big by then, at most an hour.
  // A first guess over a third of the final size was likely written down later, so it counts as a third.
  const big = (Math.min(found.acres, acres(realCells, cell) / 3) * 4046.86) / 1e4, first0 = new Fire({ ...ground, force: undefined, seed: 1, settings });
  for (const s of starts) first0.ignite(s.col, s.row);
  while (first0.stats().burnedHa < big && first0.t < 3600) first0.advance(60);
  const early = big > (cell * cell) / 1e4 ? first0.t : 0;
  const shifted: typeof ground = { ...ground, start: start - early * 1000, weather: (t) => ground.weather(t - early), winds: ground.winds && ((t) => ground.winds!(t - early)), force: crews ? (t) => crews(t - early) : undefined };
  const count = new Uint16Array(n * n), add = (state: Uint8Array) => state.forEach((v, i) => v && count[i]++);
  for (let seed = 1; seed <= runs; seed++) {
    const f = new Fire({ ...shifted, seed, settings }), now = () => f.t - early;
    const waiting = [...starts].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    let same: number | null = null, sameMatch: Match | null = null, atHalf = 0, atReport = 0, held = 0, atEnd = 0;
    let last: Omit<(typeof rows)[0], "same" | "sameOverlap" | "half" | "report" | "contained" | "final"> | null = null;
    // Past the end the fire runs on only to see its shape at the real size, however slow it was.
    for (let t = 0; t <= Math.max(end, firstAt, overAt) + 1e-6 || (!stopAtMiddle && same === null && t <= end + 12 * 3600); t += 300) {
      while (waiting.length && (Date.parse(waiting[0].t) - start) / 1000 <= t) {
        const s = waiting.shift()!;
        if (f.ignite(s.col, s.row) < 0) throw new Error(`${id}: nothing burns at a start point`);
      }
      if (t === 0 && early) f.advance(early);
      f.advance(t <= end ? Math.min(300, Math.max(0, end - now())) : 300);
      const size = f.stats().burnedHa * 1e4 / cell ** 2;
      if (now() <= half) atHalf = size;
      if (now() <= firstAt + 1) [atReport, held] = [size, f.stats().contained];
      if (now() <= overAt + 1) atEnd = size;
      if (!last && now() >= end - 1e-6) {
        last = { ...match(f.state, real), ...run(f.state, n, starts), left: f.stats().leftMap, spots: f.stats().spotFires };
      }
      if (same === null && size >= realCells) {
        same = now();
        sameMatch = match(f.state, real);
        add(f.state);
      }
    }
    if (same === null) add(f.state); // as big as it got
    rows.push({ ...last!, same, sameOverlap: sameMatch?.overlap ?? match(f.state, real).overlap, half: atHalf / (Math.max(0.05, middle.share) * realCells), report: atReport, contained: held, final: atEnd });
  }
  const mid = (k: (r: (typeof rows)[0]) => number) => quantile(rows.map(k), 0.5);
  const truth = run(real, n, starts);
  const burnable = Uint8Array.from(land.fuel, (c) => (fuelModel(c).burnable ? 1 : 0));
  const guess = match(plainGuess(burnable, n, starts, realCells), real);
  const w0 = weatherAt(hours, new Date(start + half * 1000));
  const same = rows.map((r) => r.same ?? Infinity);
  const result = {
    id, runs, ...(early && { lit_minutes_early: Math.round(early / 60) }), real_acres: acres(realCells, cell), real_hours: +(end / 3600).toFixed(2),
    sim_acres: acres(mid((r) => r.size) * realCells, cell), size: +mid((r) => r.size).toFixed(2), size_at_half_time: +mid((r) => r.half).toFixed(2),
    overlap: +mid((r) => r.overlap).toFixed(2), overlap_same_size: +mid((r) => r.sameOverlap).toFixed(2), overlap_plain_guess: +guess.overlap.toFixed(2),
    hit: +mid((r) => r.hit).toFixed(2), right: +mid((r) => r.right).toFixed(2),
    reach_m: [Math.round(mid((r) => r.reach) * cell), Math.round(truth.reach * cell)], bearing: [Math.round(mid((r) => r.bearing)), Math.round(truth.bearing)],
    hours_to_real_size: Number.isFinite(quantile(same, 0.5)) ? +(quantile(same, 0.5) / 3600).toFixed(2) : null,
    ...(first && { first_report: { hours: first.h, acres: Math.min(first.acres, acres(realCells, cell)), sim_acres: acres(mid((r) => r.report), cell), contained: first.contained, sim_contained: Math.round(100 * mid((r) => r.contained)) } }),
    ...(over && { final: { hours: over.h, acres: acres(realCells, cell), sim_acres: acres(mid((r) => r.final), cell) } }),
    left_map: rows.some((r) => r.left), spots: mid((r) => r.spots),
    weather: `${(w0.windSpeed * 2.237).toFixed(0)} mph gusting ${(w0.windGust * 2.237).toFixed(0)} from ${Math.round(w0.windFromDeg)}, ${w0.tempC.toFixed(0)} C, ${w0.rh.toFixed(0)}% humidity, live grass ${w0.liveHerb.toFixed(0)}%, live shrubs ${w0.liveWoody.toFixed(0)}%`,
  };
  if (draw) writeFileSync(`${draw}/${id}.json`, JSON.stringify({ n, count: Buffer.from(count.buffer).toString("base64"), runs }));
  return result;
}

if (process.argv[1]?.endsWith("replay.ts")) {
  const only = arg("fire", ""), runs = Number(arg("runs", "5")), draw = arg("draw", "");
  const settings = Object.fromEntries(process.argv.flatMap((a, k) => (a === "--set" ? [process.argv[k + 1].split("=")] : [])).map(([k, v]) => [k, Number(v)]));
  const ids = readdirSync(root).filter((d) => existsSync(new URL(`${d}/fire.json`, root)) && (!only || d === only));
  for (const id of ids) console.log(JSON.stringify(await replay(id, runs, settings, { winds: arg("winds", "one") as Winds, crews: arg("crews", "record") as "record" | "none", onMap: process.argv.includes("--on-map"), today: process.argv.includes("--today"), draw: draw || undefined }), null, 1));
}
