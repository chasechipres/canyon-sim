// The real week behind each ready-made day, and your own weather laid over one: fires burn for days, so the weather has to
// come and go with the sun. Fetched with the wildfire, not with the first view.
import { seasonalMoisture } from "../sim/moisture.ts";
import type { Weather } from "../sim/weather.ts";
import { DAYS, STEPS } from "./days.ts";
import type { Hour } from "./feeds.ts";

/** Six days before a ready-made day's start and seven after it, hour by hour. */
export function weekOf(id: string): Hour[] {
  const kept = DAYS[id], from = Date.parse(kept.from), read = Object.fromEntries(Object.entries(STEPS).map(([k, step]) => [k, kept[k as keyof typeof STEPS].split(" ").map((v) => Number(v) * step)])) as Record<keyof typeof STEPS, number[]>;
  return read.temperature_2m.map((tempC, i) => {
    const time = new Date(from + i * 3600e3), live = seasonalMoisture(time), windSpeed = read.wind_speed_10m[i];
    return { time, w: {
      tempC, rh: read.relative_humidity_2m[i], windSpeed, windGust: Math.max(windSpeed, read.wind_gusts_10m[i]), windFromDeg: read.wind_direction_10m[i] % 360,
      solar: read.shortwave_radiation[i], rain: read.precipitation[i], snowDepth: read.snow_depth[i], liveHerb: live.herb, liveWoody: live.woody,
    } };
  });
}

/** The same days, changed so that weather `was` becomes `want`: that much warmer, windier or drier the whole way through, with
 * the wind turned by as much. Nights stay cooler and calmer than the days. */
export function changed(hours: Hour[], was: Weather, want: Weather): Hour[] {
  const more = (k: "tempC" | "rh" | "windSpeed" | "windGust", v: number) => v + want[k] - was[k];
  return hours.map(({ time, w }) => {
    const windSpeed = Math.max(0, more("windSpeed", w.windSpeed));
    return { time, w: {
      ...w, tempC: more("tempC", w.tempC), rh: Math.min(100, Math.max(3, more("rh", w.rh))), windSpeed, windGust: Math.max(windSpeed, more("windGust", w.windGust)),
      windFromDeg: (w.windFromDeg + want.windFromDeg - was.windFromDeg + 360) % 360, liveHerb: want.liveHerb, liveWoody: want.liveWoody,
    } };
  });
}
