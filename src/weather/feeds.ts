// Real weather for the canyon, asked for directly by the browser. Free, no keys. Only the map's own centre point is
// sent, never where you tapped or what you tagged.
//   Open-Meteo: now, the next nine days, the past three weeks, and any past day since 1940.
//   National Weather Service: the nearest weather station and any warnings in force.
import { daylight, liveMoisture, seasonalMoisture, vapourDeficit } from "../sim/moisture.ts";
import type { Weather } from "../sim/weather.ts";

export interface Hour {
  time: Date;
  w: Weather;
}

const VARS = "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,snow_depth,precipitation,shortwave_radiation";
type Row = Record<string, (number | string | null)[]>;

/** Open-Meteo's hourly block, as weather. Live fuel moisture is filled in from the days before each hour. */
export function parseHours(h: Row, lat: number): Hour[] {
  const num = (k: string, i: number) => Number(h[k]?.[i] ?? 0);
  const hours: Hour[] = [];
  (h.time as string[]).forEach((t, i) => {
    if (h.temperature_2m[i] === null || h.wind_speed_10m[i] === null) return; // the archive's last days can be blank
    const windSpeed = num("wind_speed_10m", i);
    hours.push({
      time: new Date(t + "Z"),
      w: {
        tempC: num("temperature_2m", i), rh: num("relative_humidity_2m", i), windSpeed,
        windGust: Math.max(windSpeed, num("wind_gusts_10m", i)), windFromDeg: num("wind_direction_10m", i),
        solar: num("shortwave_radiation", i), rain: num("precipitation", i), snowDepth: num("snow_depth", i),
        liveHerb: 30, liveWoody: 60,
      },
    });
  });
  const days: { minC: number; vpd: number; daylight: number }[] = [];
  for (let i = 0; i < hours.length; i++) {
    if (i % 24 === 0) {
      const day = hours.slice(Math.max(0, i - 24), Math.max(1, i));
      days.push({
        minC: Math.min(...day.map((x) => x.w.tempC)),
        vpd: Math.max(...day.map((x) => vapourDeficit(x.w.tempC, x.w.rh))),
        daylight: daylight(hours[i].time, lat),
      });
    }
    const live = liveMoisture(days);
    const season = seasonalMoisture(hours[i].time);
    hours[i].w.liveHerb = Math.min(live.herb, season.herb); // a dry spell cures grass early
    hours[i].w.liveWoody = season.woody;
  }
  return hours;
}

/** Weather at a time, blended between the hours either side. */
export function weatherAt(hours: Hour[], at: Date): Weather {
  const t = at.getTime();
  if (t <= hours[0].time.getTime()) return hours[0].w;
  for (let i = 1; i < hours.length; i++) {
    const t1 = hours[i].time.getTime();
    if (t > t1) continue;
    const t0 = hours[i - 1].time.getTime(), a = (t - t0) / (t1 - t0);
    const p = hours[i - 1].w, q = hours[i].w;
    const out = { ...p };
    for (const k of Object.keys(p) as (keyof Weather)[]) out[k] = p[k] + (q[k] - p[k]) * a;
    // The short way round for direction.
    const turn = ((q.windFromDeg - p.windFromDeg + 540) % 360) - 180;
    out.windFromDeg = (p.windFromDeg + turn * a + 360) % 360;
    return out;
  }
  return hours[hours.length - 1].w;
}

/** The only way out for the weather code: it can ask for a page, never send one. */
export const ask = (url: string): Promise<Response> => fetch(url, { signal: AbortSignal.timeout(20000) });

async function json(url: string) {
  const res = await ask(url);
  if (!res.ok) throw new Error(`the weather service answered ${res.status}`);
  return res.json();
}

/** The past three weeks and the next week. */
export async function fetchForecast(lat: number, lon: number): Promise<Hour[]> {
  const q = `latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=${VARS}&wind_speed_unit=ms&timezone=GMT&past_days=22&forecast_days=10`;
  return parseHours((await json(`https://api.open-meteo.com/v1/forecast?${q}`)).hourly, lat);
}

/** A past day, with the three weeks before it and the week after, as far as there are records. `day` is YYYY-MM-DD. */
export async function fetchPastDay(lat: number, lon: number, day: string): Promise<Hour[]> {
  const shift = (d: number) => new Date(Date.parse(day + "T00:00Z") + d * 86400e3).toISOString().slice(0, 10);
  const q = `latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=${VARS}&wind_speed_unit=ms&timezone=GMT&start_date=${shift(-22)}&end_date=${[shift(8), new Date(Date.now() - 86400e3).toISOString().slice(0, 10)].sort()[0]}`;
  const hours = parseHours((await json(`https://archive-api.open-meteo.com/v1/archive?${q}`)).hourly, lat);
  if (!hours.length || hours[hours.length - 1].time.getTime() < Date.parse(day + "T20:00Z")) throw new Error("no records for that day yet");
  return hours;
}

export interface Station {
  name: string;
  time: Date;
  /** m/s; null when the station didn't report it. */
  windSpeed: number | null;
  windGust: number | null;
  windFromDeg: number | null;
  tempC: number | null;
  rh: number | null;
}

/** Latest reading from the nearest station that reports wind. */
export async function fetchStation(lat: number, lon: number): Promise<Station | null> {
  const list = await json(`https://api.weather.gov/points/${lat.toFixed(4)},${lon.toFixed(4)}/stations`);
  for (const s of (list.features ?? []).slice(0, 3)) {
    const p = (await json(`https://api.weather.gov/stations/${s.properties.stationIdentifier}/observations/latest`)).properties;
    if (typeof p?.windSpeed?.value !== "number") continue;
    const kmh = (v?: { value: number | null }) => (typeof v?.value === "number" ? v.value / 3.6 : null);
    return {
      name: s.properties.name, time: new Date(p.timestamp), windSpeed: kmh(p.windSpeed), windGust: kmh(p.windGust),
      windFromDeg: p.windDirection?.value ?? null, tempC: p.temperature?.value ?? null, rh: p.relativeHumidity?.value ?? null,
    };
  }
  return null;
}

/** Names of the warnings in force at the canyon, such as "Red Flag Warning". */
export async function fetchWarnings(lat: number, lon: number): Promise<string[]> {
  const j = await json(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`);
  return (j.features ?? []).map((f: { properties: { event: string } }) => f.properties.event);
}
