// Ready-made fire weather. Times are Mountain Daylight Time (UTC-6), so the sun is in the right place.
import type { Weather } from "../sim/weather.ts";

export interface Preset {
  id: string;
  label: string;
  date: string;
  weather: Weather;
}

const w = (windSpeed: number, windGust: number, windFromDeg: number, tempC: number, rh: number, solar: number, liveHerb: number, liveWoody: number): Weather =>
  ({ windSpeed, windGust, windFromDeg, tempC, rh, solar, rain: 0, snowDepth: 0, liveHerb, liveWoody });

/** Under two hours before sunset, so a fire burns into dusk. What everyone starts with. */
export const EVENING: Preset = { id: "evening", label: "Dry and windy", date: "2026-08-20T18:20-06:00", weather: w(9, 16, 225, 31, 9, 260, 30, 70) };

export const PRESETS: Preset[] = [
  EVENING,
  { id: "summer", label: "Hot summer day", date: "2026-07-20T14:00-06:00", weather: w(4.5, 9, 240, 29, 15, 850, 50, 90) },
  { id: "redflag", label: "Red flag afternoon", date: "2026-08-20T15:00-06:00", weather: w(9, 16, 225, 32, 9, 750, 30, 70) },
  { id: "spring", label: "Cool spring day", date: "2026-05-25T14:00-06:00", weather: w(4, 8, 200, 16, 40, 850, 150, 160) },
];
