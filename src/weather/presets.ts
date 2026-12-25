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
export const EVENING: Preset = { id: "evening", label: "Red flag evening", date: "2026-08-20T18:20-06:00", weather: w(9, 16, 225, 31, 9, 260, 30, 70) };

export const PRESETS: Preset[] = [
  EVENING,
  { id: "summer", label: "Dry July afternoon", date: "2026-07-20T14:00-06:00", weather: w(4.5, 9, 240, 29, 15, 850, 50, 90) },
  { id: "redflag", label: "Red flag afternoon", date: "2026-08-20T15:00-06:00", weather: w(9, 16, 225, 32, 9, 750, 30, 70) },
  { id: "fall", label: "Windy fall day", date: "2026-10-05T14:00-06:00", weather: w(7, 14, 300, 18, 20, 550, 30, 80) },
  { id: "night", label: "Dry summer night", date: "2026-08-10T23:00-06:00", weather: w(2, 5, 150, 17, 28, 0, 40, 80) },
  { id: "spring", label: "Green spring day", date: "2026-05-25T14:00-06:00", weather: w(4, 8, 200, 16, 40, 850, 150, 160) },
];

/** Past days worth replaying with their real weather. */
export const PAST_DAYS = [{ day: "2021-08-14", label: "14 Aug 2021, when the Parleys Canyon Fire started nearby" }];
