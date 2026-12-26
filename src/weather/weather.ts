// The weather over the canyon at one moment, the sun, and how both come out as something to draw. No page and no drawing here.
import type { Airs } from "../scene/air.ts";

/** Winds are 10 m above ground, as forecasts give them. Amounts that fall are mm of water an hour. */
export interface Weather {
  tempC: number;
  windSpeed: number;
  windGust: number;
  /** Direction the wind blows FROM, degrees clockwise from north. */
  windFromDeg: number;
  /** Share of the sky that's covered, 0 to 1. */
  cloud: number;
  rain: number;
  snow: number;
  /** Snow lying on the ground, m. */
  snowDepth: number;
  /** How far one can see, m. */
  sight: number;
  /** Whether there's fog, and thunder: 0 or 1, and in between while it comes or goes. */
  fog: number;
  thunder: number;
}

const RAD = Math.PI / 180;

/**
 * Where the sun is: elevation above the horizon and compass bearing, radians. Low-precision solar position
 * (Astronomical Almanac), good to about 0.01 degrees, far finer than a picture needs.
 */
export function sunPosition(date: Date, lat: number, lon: number): { elevation: number; azimuth: number } {
  const d = date.getTime() / 86400000 - 10957.5; // days since 2000-01-01 12:00 UTC
  const g = (357.529 + 0.98560028 * d) * RAD;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) * 15 * RAD;
  const h = gmst + lon * RAD - ra;
  const p = lat * RAD;
  const elevation = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(h));
  const azimuth = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(h));
  return { elevation, azimuth: (azimuth + 2 * Math.PI) % (2 * Math.PI) };
}

/** Between two moments' weather, the short way round for the wind's direction. */
export function between(a: Weather, b: Weather, share: number): Weather {
  const out = { ...a };
  for (const k of Object.keys(a) as (keyof Weather)[]) out[k] = a[k] + (b[k] - a[k]) * share;
  const turn = ((b.windFromDeg - a.windFromDeg + 540) % 360) - 180;
  out.windFromDeg = (a.windFromDeg + turn * share + 360) % 360;
  return out;
}

/** In a few words, as someone would say it. Rain is light under 2.5 mm an hour and heavy over 7.6, as the National Weather Service
 * has it. Snow goes by water too: heavy is about an inch an hour. */
export function inWords(w: Weather): string {
  const wind = w.windGust > 17 ? ", strong wind" : w.windGust > 11 ? ", windy" : "", how = (v: number, some: number, much: number) => (v < some ? "light " : v > much ? "heavy " : "");
  if (w.thunder > 0.5) return "thunderstorm";
  if (w.snow > 0.1 && w.rain > 0.1) return `rain and snow${wind}`;
  if (w.snow > 0.1) return `${how(w.snow, 1, 2.5)}snow${wind}`;
  if (w.rain > 0.1) return `${how(w.rain, 2.5, 7.6)}rain${wind}`;
  if (w.fog > 0.5) return "fog";
  return (w.cloud < 0.15 ? "clear" : w.cloud < 0.55 ? "partly cloudy" : w.cloud < 0.9 ? "mostly cloudy" : "overcast") + wind;
}

const fit = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** Slow ups and downs between -1 and 1 that never quite repeat. */
const waves = (t: number) => 0.5 * Math.sin(t) + 0.3 * Math.sin(2.17 * t + 1.3) + 0.2 * Math.sin(4.7 * t + 4.1);

/** What lies and hangs about from the weather there has been: 0 to 1 each. */
export type Ground = Pick<Airs, "wet" | "cover" | "laden">;

/** The weather as it's drawn at a moment. Gusts come and go between the mean wind and the forecast's gust, and showers thicken and
 * thin out: how fast is an estimate, by eye.
 * @param t seconds, for the gusts and showers */
export function drawn(w: Weather, t: number, ground: Ground): Airs {
  const gust = fit(0.35 + 0.75 * waves(t * 0.23)) ** 1.5, speed = w.windSpeed + (Math.max(w.windGust, w.windSpeed) - w.windSpeed) * gust, from = w.windFromDeg * RAD;
  const shower = 1 + 0.35 * waves(t * 0.11 + 2), rain = w.rain * shower, snow = w.snow * shower;
  // Fog lies in the valleys, so its thickness goes there and the air above it stays clear. Light left after a distance goes by
  // Koschmieder: 2% of it at as far as one can see. Anything a forecast gives over 20 km it calls clear.
  const clear = w.sight >= 20000 ? 49000 : fit(w.sight, 1800, 49000);
  return {
    cloud: fit(w.cloud), gloom: fit(0.13 * Math.sqrt(rain) + 0.06 * Math.sqrt(snow) + 0.25 * w.thunder),
    sight: clear + (Math.max(clear, 25000) - clear) * fit(w.fog), mist: (fit(w.fog) * 3.9) / fit(w.sight, 300, 4000),
    east: -Math.sin(from) * speed, south: Math.cos(from) * speed, rain, snow, ...ground,
  };
}

/** How the ground changes over some seconds. Rain wets it in half a minute, and it dries over a few. Snow that someone picked covers
 * it in about a minute, far faster than real snow, so there's something to see.
 * @param base how much of it is under snow without what falls now
 * @param quick whether time runs fast, for weather someone picked */
export function weathered(g: Ground, w: Weather, base: number, dt: number, quick: boolean): Ground {
  const toward = (v: number, to: number, up: number, down: number) => (to > v ? Math.min(to, v + dt / up) : Math.max(to, v - dt / down)), slow = quick ? 1 : 30;
  const snowing = w.snow > 0.1;
  return {
    wet: toward(g.wet, w.rain > 0.1 ? fit(0.5 + w.rain / 8) : 0, 25, 180 * slow),
    cover: toward(g.cover, snowing && quick ? 1 : Math.max(base, 0), snowing ? 55 : 4, 4),
    laden: toward(g.laden, snowing ? 1 : 0.3 * base, 60 * slow, 120 * slow),
  };
}
