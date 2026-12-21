// Live weather from Open-Meteo (free, no key, open data from national weather services). The browser asks it
// directly for the canyon's coordinates: current conditions plus the next 48 hours, hour by hour.
import type { Weather } from "../fire/weather.ts";

export interface Forecast {
  fetched: Date;
  /** Hourly steps starting at the current hour. */
  hours: { time: Date; w: Omit<Weather, "liveHerb" | "liveWoody"> }[];
  now: Omit<Weather, "liveHerb" | "liveWoody">;
}

const VARS = "temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,wind_gusts_10m,snow_depth";

export async function fetchForecast(lat: number, lon: number): Promise<Forecast> {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: VARS,
    hourly: VARS,
    wind_speed_unit: "ms",
    timezone: "GMT",
    forecast_days: "3",
  });
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!res.ok) throw new Error(`weather service answered ${res.status}`);
  const j = await res.json();
  const pick = (o: Record<string, number>, i?: number) => {
    const g = (k: string) => (i === undefined ? o[k] : (o[k] as unknown as number[])[i]) ?? 0;
    return {
      tempC: g("temperature_2m"),
      rh: g("relative_humidity_2m"),
      windSpeed: g("wind_speed_10m"),
      windFromDeg: g("wind_direction_10m"),
      windGust: Math.max(g("wind_gusts_10m"), g("wind_speed_10m")),
      snowDepth: g("snow_depth"),
    };
  };
  const now = pick(j.current);
  const start = Date.now() - 3600_000;
  const hours = (j.hourly.time as string[])
    .map((t, i) => ({ time: new Date(t + "Z"), w: pick(j.hourly, i) }))
    .filter((h) => h.time.getTime() >= start);
  return { fetched: new Date(), hours, now };
}

/** Weather at a time, blending between forecast hours. */
export function weatherAt(f: Forecast, at: Date): Forecast["now"] {
  const t = at.getTime();
  const h = f.hours;
  if (!h.length) return f.now;
  if (t <= h[0].time.getTime()) return h[0].w;
  for (let i = 1; i < h.length; i++) {
    const t1 = h[i].time.getTime();
    if (t <= t1) {
      const t0 = h[i - 1].time.getTime();
      const a = (t - t0) / (t1 - t0);
      const p = h[i - 1].w, q = h[i].w;
      const lerp = (x: number, y: number) => x + (y - x) * a;
      // Blend wind direction the short way round.
      let d = q.windFromDeg - p.windFromDeg;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      return {
        tempC: lerp(p.tempC, q.tempC),
        rh: lerp(p.rh, q.rh),
        windSpeed: lerp(p.windSpeed, q.windSpeed),
        windGust: lerp(p.windGust, q.windGust),
        windFromDeg: (p.windFromDeg + d * a + 360) % 360,
        snowDepth: lerp(p.snowDepth, q.snowDepth),
      };
    }
  }
  return h[h.length - 1].w;
}
