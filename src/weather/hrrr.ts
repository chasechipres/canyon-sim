// NOAA's 3 km weather model (HRRR), read straight from the University of Utah's public archive. A new run every hour, 18
// hours ahead, a value every 3 km, so wind can differ from one end of the map to the other. Free, no key. The files cover
// 450 km squares, so the request says nothing about where in Utah the map is.
import type { Weather } from "../sim/weather.ts";
import { placeOnGrid, type HourlyWinds, type WindField } from "../sim/windField.ts";
import { numbers, unblosc } from "./blosc.ts";
import { ask, type Hour } from "./feeds.ts";

const ARCHIVE = "https://hrrrzarr.s3.amazonaws.com/sfc";
const RAD = Math.PI / 180, R = 6371229, CONE = Math.sin(38.5 * RAD), TILE = 150, STEP = 3000;
/** Metres from the projection's origin to the grid's south-west point. */
const WEST = -2697520.142522, SOUTH = -1587306.152557;

/** Where a place falls on the model's grid (Lambert conformal, touching at 38.5 N, centred on 97.5 W): column, row from the south. */
export function toGrid(lat: number, lon: number): [number, number] {
  const f = (p: number) => Math.tan(Math.PI / 4 + (p * RAD) / 2) ** CONE;
  const r0 = (R * Math.cos(38.5 * RAD)) / CONE, r = (r0 * f(38.5)) / f(lat), a = CONE * (lon + 97.5) * RAD;
  return [(r * Math.sin(a) - WEST) / STEP, (r0 - r * Math.cos(a) - SOUTH) / STEP];
}

export function fromGrid(col: number, row: number): { lat: number; lon: number } {
  const r0 = (R * Math.cos(38.5 * RAD)) / CONE, x = col * STEP + WEST, y = r0 - (row * STEP + SOUTH);
  const r = Math.hypot(x, y), t = Math.tan(Math.PI / 4 + (38.5 * RAD) / 2) * (r0 / r) ** (1 / CONE);
  return { lat: (2 * Math.atan(t) - Math.PI / 2) / RAD, lon: Math.atan2(x, y) / CONE / RAD - 97.5 };
}

type Reading = Pick<Weather, "windSpeed" | "windGust" | "windFromDeg" | "tempC" | "rh" | "solar" | "rain" | "snowDepth">;

export interface ModelRun {
  /** When the model was started. */
  made: Date;
  times: Date[];
  /** Grid points covering the map, west to east and then south to north. */
  cols: number;
  rows: number;
  points: { lat: number; lon: number }[];
  /** Weather at hour h and point p: at[h][p]. */
  at: Reading[][];
}

const VARS = {
  u: "10m_above_ground/UGRD", v: "10m_above_ground/VGRD", gust: "surface/GUST", temp: "2m_above_ground/TMP", rh: "2m_above_ground/RH",
  sun: "surface/DSWRF", rain: "surface/APCP_1hr_acc_fcst", snow: "surface/SNOD",
};
type Get = typeof ask;

const folder = (made: Date, path: string) => {
  const day = made.toISOString().slice(0, 10).replaceAll("-", ""), hour = String(made.getUTCHours()).padStart(2, "0");
  return `${ARCHIVE}/${day}/${day}_${hour}z_fcst.zarr/${path}/${path}`;
};

/** The newest run that covers the box, usually one to two hours old. */
export async function fetchModel(box: { south: number; west: number; north: number; east: number }, now = new Date(), get: Get = ask): Promise<ModelRun> {
  const hour = Math.floor(now.getTime() / 3600e3) * 3600e3;
  for (let back = 1; back <= 6; back++) {
    const made = new Date(hour - back * 3600e3);
    // The snow file is among the last written, so a run that has it is complete.
    if (!(await get(`${folder(made, VARS.snow)}/.zarray`)).ok) continue;
    try {
      return await readRun(made, box, get);
    } catch (e) {
      if (back === 6) throw e;
    }
  }
  throw new Error("no recent run of the weather model");
}

export async function readRun(made: Date, box: { south: number; west: number; north: number; east: number }, get: Get = ask): Promise<ModelRun> {
  const corners = [[box.south, box.west], [box.south, box.east], [box.north, box.west], [box.north, box.east]].map(([a, b]) => toGrid(a, b));
  const c0 = Math.floor(Math.min(...corners.map((p) => p[0]))), c1 = Math.ceil(Math.max(...corners.map((p) => p[0])));
  const r0 = Math.floor(Math.min(...corners.map((p) => p[1]))), r1 = Math.ceil(Math.max(...corners.map((p) => p[1])));
  const cols = c1 - c0 + 1, rows = r1 - r0 + 1;
  if (cols > 60 || rows > 60) throw new Error("that's too big an area for one map");

  let hours = 0;
  const read = async (path: string, blank?: number): Promise<Float32Array[]> => {
    const about = await get(`${folder(made, path)}/.zarray`);
    if (!about.ok) throw new Error(`the weather model has no ${path}`);
    const { dtype, chunks, shape } = (await about.json()) as { dtype: string; chunks: number[]; shape: number[] };
    if (chunks[1] !== TILE || chunks[2] !== TILE) throw new Error("the weather archive has changed its layout");
    const T = Math.min(shape[0], chunks[0]), tiles = new Map<string, Float32Array | null>();
    hours ||= T;
    for (const r of new Set([r0, r1].map((v) => Math.floor(v / TILE)))) for (const c of new Set([c0, c1].map((v) => Math.floor(v / TILE)))) {
      const res = await get(`${folder(made, path)}/0.${r}.${c}`);
      // A tile that's all zero isn't stored: no sun, no rain, no snow.
      if (!res.ok && (blank === undefined || (res.status !== 403 && res.status !== 404))) throw new Error(`the weather model's ${path} didn't load`);
      tiles.set(`${r}.${c}`, res.ok ? numbers(unblosc(await res.arrayBuffer()), dtype) : null);
    }
    return Array.from({ length: Math.min(hours, T) }, (_, h) => Float32Array.from({ length: cols * rows }, (_, p) => {
      const c = c0 + (p % cols), r = r0 + Math.floor(p / cols);
      const t = tiles.get(`${Math.floor(r / TILE)}.${Math.floor(c / TILE)}`);
      const x = t ? t[(h * TILE + (r % TILE)) * TILE + (c % TILE)] : blank!;
      if (!(x > -9000)) throw new Error(`the weather model has a gap in ${path}`);
      return x;
    }));
  };
  const [u, v, gust, temp, rh, sun, rain, snow] = await Promise.all([
    read(VARS.u), read(VARS.v), read(VARS.gust), read(VARS.temp), read(VARS.rh), read(VARS.sun, 0), read(VARS.rain, 0), read(VARS.snow, 0),
  ]);

  const points = Array.from({ length: cols * rows }, (_, p) => fromGrid(c0 + (p % cols), r0 + Math.floor(p / cols)));
  const at = u.map((_, h) => points.map(({ lon }, p): Reading => {
    // The model's own north leans away from true north, more the further from 97.5 W.
    const a = CONE * (lon + 97.5) * RAD;
    const east = u[h][p] * Math.cos(a) + v[h][p] * Math.sin(a), north = v[h][p] * Math.cos(a) - u[h][p] * Math.sin(a);
    const windSpeed = Math.hypot(east, north);
    return {
      windSpeed, windGust: Math.max(windSpeed, gust[h][p]), windFromDeg: (Math.atan2(-east, -north) / RAD + 360) % 360,
      tempC: temp[h][p] - 273.15, rh: Math.min(100, Math.max(0, rh[h][p])), solar: Math.max(0, sun[h][p]), rain: Math.max(0, rain[h][p]), snowDepth: Math.max(0, snow[h][p]),
    };
  }));
  return { made, times: at.map((_, h) => new Date(made.getTime() + (h + 1) * 3600e3)), cols, rows, points, at };
}

/**
 * A run's winds as the fire takes them.
 * @param n fire cells along one side of the map
 * @param where latitude and longitude of a fire cell
 */
export function modelWinds(run: ModelRun, n: number, where: (col: number, row: number) => { lat: number; lon: number }): HourlyWinds {
  const [c0, r0] = toGrid(run.points[0].lat, run.points[0].lon);
  const place = placeOnGrid(n, (col, row) => {
    const p = where(col, row), [c, r] = toGrid(p.lat, p.lon);
    return [c - c0, r - r0];
  });
  const fields = run.at.map((h): WindField => ({
    cols: run.cols, rows: run.rows, place, speed: h.map((w) => w.windSpeed), gust: h.map((w) => w.windGust), fromDeg: h.map((w) => w.windFromDeg),
  }));
  return { times: run.times.map((t) => t.getTime()), fields };
}

/** The same hours, with the model's wind at the point nearest a place wherever the run covers them. */
export function withModelWind(hours: Hour[], run: ModelRun, lat: number, lon: number): Hour[] {
  const far = (p: { lat: number; lon: number }) => Math.hypot(p.lat - lat, (p.lon - lon) * Math.cos(lat * RAD));
  const near = run.points.reduce((best, p, k) => (far(p) < far(run.points[best]) ? k : best), 0);
  const at = new Map(run.times.map((t, h) => [t.getTime(), run.at[h][near]]));
  return hours.map((h) => {
    const m = at.get(h.time.getTime());
    return m ? { ...h, w: { ...h.w, windSpeed: m.windSpeed, windGust: m.windGust, windFromDeg: m.windFromDeg } } : h;
  });
}
