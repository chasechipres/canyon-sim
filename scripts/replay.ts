// Runs the simulation on real past fires and scores it against what really burned.
//   npm run replay                          every fire in replays/
//   npm run replay -- --fire parleys-canyon-2021 --runs 10
//   npm run replay -- --winds model        with a wind for every 3 km instead of one for the whole map
//   npm run replay -- --winds measured     NOAA's own correction by weather stations (URMA)
//   npm run replay -- --set shrubMoisture=100 --set windScale=0.8     with some of the fire's numbers changed
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { Fire, type FireInput } from "../src/sim/fire.ts";
import { fuelModel } from "../src/sim/fuelModels.ts";
import { Land } from "../src/sim/land.ts";
import { match, plainGuess, run, type Match } from "../src/sim/score.ts";
import type { Settings } from "../src/sim/settings.ts";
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

/** Winds over the square, one grid an hour: the 3 km weather model's (winds), or corrected by weather stations (winds-measured). */
export function readWinds(id: string, n: number, start: number, file = "winds"): (t: number) => WindField | null {
  const w = JSON.parse(readFileSync(new URL(`${id}/${file}.json`, root), "utf8")) as {
    cols: number; rows: number; corners: Record<"nw" | "ne" | "sw", [number, number]>; time: string[]; speed: number[][]; gust: number[][]; from: number[][];
  };
  const place = placeOnGrid(n, (c, r) => (r ? w.corners.sw : c ? w.corners.ne : w.corners.nw));
  const fields = w.time.map((_, h): WindField => ({ cols: w.cols, rows: w.rows, place, speed: w.speed[h], gust: w.gust[h], fromDeg: w.from[h] }));
  return windsOver(w.time.map((t) => Date.parse(t + "Z")), fields, start);
}

const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(q * v.length))];
const acres = (cells: number, cell: number) => Math.round((cells * cell * cell) / 4046.86);

export type Winds = "one" | "model" | "measured";

export function replay(id: string, runs: number, settings: Partial<Settings>, winds: Winds = "one", draw?: string, stopAtMiddle = false) {
  const { fire, layer: g, hours } = readReplay(id);
  const { px: n, cell_m: cell } = fire.grid;
  const start = Math.min(...fire.ignitions.map((s) => Date.parse(s.t)));
  const when = (share: number) => (Date.parse(fire.growth.find((p) => p.share >= share)!.t) - start) / 1000;
  const real = g.burned as Uint8Array, realCells = real.reduce((a, v) => a + v, 0);
  const land = new Land(Float32Array.from(g.elev_dm, (v) => v / 10), n, cell, fire.center.lat, fire.center.lon);
  const ground: Omit<FireInput, "seed"> = {
    land, fuel: g.fuel as Uint8Array, tallCover: g.tall_cover_pct as Uint8Array, tallHeight: Float32Array.from(g.tall_height_dm, (v) => v / 10),
    canopyBase: Float32Array.from(g.canopy_base_dm, (v) => v / 10), canopyDensity: Float32Array.from(g.canopy_density_x100, (v) => v / 100),
    structures: [], hazards: [], start, weather: (t) => weatherAt(hours, new Date(start + t * 1000)), before: hours.filter((h) => h.time.getTime() < start),
    winds: winds === "one" ? undefined : readWinds(id, n, start, winds === "model" ? "winds" : `winds-${winds}`),
  };
  // The look nearest to half the heat given off.
  const middle = fire.growth.reduce((a, b) => (Math.abs(b.share - 0.5) < Math.abs(a.share - 0.5) ? b : a));
  const half = (Date.parse(middle.t) - start) / 1000, end = stopAtMiddle ? half : when(0.95);
  const rows: (Match & { reach: number; bearing: number; same: number | null; sameOverlap: number; half: number; left: boolean; spots: number })[] = [];
  const count = new Uint16Array(n * n), add = (state: Uint8Array) => state.forEach((v, i) => v && count[i]++);
  for (let seed = 1; seed <= runs; seed++) {
    const f = new Fire({ ...ground, seed, settings });
    const waiting = [...fire.ignitions].sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    let same: number | null = null, sameMatch: Match | null = null, atHalf = 0;
    let last: Omit<(typeof rows)[0], "same" | "sameOverlap" | "half"> | null = null;
    // Past the end the fire runs on only to see its shape at the real size, however slow it was.
    for (let t = 0; t <= end + 1e-6 || (!stopAtMiddle && same === null && t <= end + 12 * 3600); t += 300) {
      while (waiting.length && (Date.parse(waiting[0].t) - start) / 1000 <= t) {
        const s = waiting.shift()!;
        if (f.ignite(s.col, s.row) < 0) throw new Error(`${id}: nothing burns at a start point`);
      }
      f.advance(t <= end ? Math.min(300, Math.max(0, end - f.t)) : 300);
      const size = f.stats().burnedHa * 1e4 / cell ** 2;
      if (f.t <= half) atHalf = size;
      if (!last && f.t >= end - 1e-6) {
        last = { ...match(f.state, real), ...run(f.state, n, fire.ignitions), left: f.stats().leftMap, spots: f.stats().spotFires };
      }
      if (same === null && size >= realCells) {
        same = f.t;
        sameMatch = match(f.state, real);
        add(f.state);
      }
    }
    if (same === null) add(f.state); // as big as it got
    rows.push({ ...last!, same, sameOverlap: sameMatch?.overlap ?? match(f.state, real).overlap, half: atHalf / (Math.max(0.05, middle.share) * realCells) });
  }
  const mid = (k: (r: (typeof rows)[0]) => number) => quantile(rows.map(k), 0.5);
  const truth = run(real, n, fire.ignitions);
  const burnable = Uint8Array.from(g.fuel, (c) => (fuelModel(c).burnable ? 1 : 0));
  const guess = match(plainGuess(burnable, n, fire.ignitions, realCells), real);
  const w0 = weatherAt(hours, new Date(start + half * 1000));
  const same = rows.map((r) => r.same ?? Infinity);
  const result = {
    id, runs, real_acres: acres(realCells, cell), real_hours: +(end / 3600).toFixed(2),
    sim_acres: acres(mid((r) => r.size) * realCells, cell), size: +mid((r) => r.size).toFixed(2), size_at_half_time: +mid((r) => r.half).toFixed(2),
    overlap: +mid((r) => r.overlap).toFixed(2), overlap_same_size: +mid((r) => r.sameOverlap).toFixed(2), overlap_plain_guess: +guess.overlap.toFixed(2),
    hit: +mid((r) => r.hit).toFixed(2), right: +mid((r) => r.right).toFixed(2),
    reach_m: [Math.round(mid((r) => r.reach) * cell), Math.round(truth.reach * cell)], bearing: [Math.round(mid((r) => r.bearing)), Math.round(truth.bearing)],
    hours_to_real_size: Number.isFinite(quantile(same, 0.5)) ? +(quantile(same, 0.5) / 3600).toFixed(2) : null,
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
  for (const id of ids) console.log(JSON.stringify(replay(id, runs, settings, arg("winds", "one") as Winds, draw || undefined), null, 1));
}
