// The real weather over the canyon, asked for directly by the browser from Open-Meteo: free, no key. It asks for the middle of the
// canyon, whoever is looking and wherever they are, and sends nothing else.
import { between, type Weather } from "./weather.ts";

export interface Hour {
  time: number;
  w: Weather;
}

const VARS = ["temperature_2m", "precipitation", "snowfall", "snow_depth", "weather_code", "cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "visibility", "wind_speed_10m", "wind_gusts_10m", "wind_direction_10m"];
type Row = Record<string, (number | string | null)[]>;

/** Open-Meteo's hourly block, as weather. */
export function parseHours(h: Row): Hour[] {
  const num = (k: string, i: number, none = 0) => (typeof h[k]?.[i] === "number" ? (h[k][i] as number) : none);
  // What fell is given for the hour before. Halfway between two of those is about how hard it falls on the hour.
  const rate = (k: string, i: number) => (num(k, i) + num(k, i + 1, num(k, i))) / 2;
  const hours: Hour[] = [];
  (h.time as string[]).forEach((t, i) => {
    if (typeof h.temperature_2m?.[i] !== "number" || typeof h.wind_speed_10m?.[i] !== "number") return;
    const windSpeed = num("wind_speed_10m", i), code = num("weather_code", i), all = num("cloud_cover", i) / 100;
    // Thin high cloud covers a sky without hiding the sun: it counts for a third, by eye.
    const low = num("cloud_cover_low", i, 100 * all) / 100, mid = num("cloud_cover_mid", i) / 100, high = num("cloud_cover_high", i) / 100;
    const snow = rate("snowfall", i) / 0.7; // cm on the ground to mm of water, as Open-Meteo counts it
    hours.push({ time: Date.parse(`${t}Z`), w: {
      tempC: num("temperature_2m", i), windSpeed, windGust: Math.max(windSpeed, num("wind_gusts_10m", i)), windFromDeg: num("wind_direction_10m", i),
      cloud: Math.min(all, 1 - (1 - low) * (1 - 0.85 * mid) * (1 - 0.35 * high)), snow, rain: Math.max(0, rate("precipitation", i) - snow), snowDepth: num("snow_depth", i),
      sight: num("visibility", i, 24000), fog: code === 45 || code === 48 ? 1 : 0, thunder: code >= 95 ? 1 : 0, // the World Meteorological Organization's codes
    } });
  });
  return hours;
}

/** Weather at a time, blended between the hours either side. */
export function weatherAt(hours: Hour[], at: number): Weather {
  const k = hours.findIndex((h) => h.time > at);
  if (k <= 0) return hours[k < 0 ? hours.length - 1 : 0].w;
  const a = hours[k - 1], b = hours[k];
  return between(a.w, b.w, (at - a.time) / (b.time - a.time));
}

/** The past day and the next two. */
export async function fetchWeather(lat: number, lon: number): Promise<Hour[]> {
  const q = `latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=${VARS}&wind_speed_unit=ms&timezone=GMT&past_days=1&forecast_days=2`;
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`the weather service answered ${res.status}`);
  const hours = parseHours((await res.json()).hourly);
  if (!hours.length) throw new Error("the weather service had nothing for here");
  return hours;
}
