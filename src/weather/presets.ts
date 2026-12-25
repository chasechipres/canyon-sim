// Ready-made fire weather. Each starts at a real moment, and a fire burns through the real week that followed (week.ts,
// scripts/prep_days.py). Times are Mountain Daylight Time (UTC-6).
import type { Weather } from "../sim/weather.ts";

export interface Preset {
  id: string;
  label: string;
  date: string;
  /** One round, unchanging version of it, for the light on the first view and for scripts and tests that compare fires. */
  weather: Weather;
}

const w = (windSpeed: number, windGust: number, windFromDeg: number, tempC: number, rh: number, solar: number, liveHerb: number, liveWoody: number): Weather =>
  ({ windSpeed, windGust, windFromDeg, tempC, rh, solar, rain: 0, snowDepth: 0, liveHerb, liveWoody });

/** Under two hours before sunset, so a fire burns into dusk. What everyone starts with. */
export const EVENING: Preset = { id: "evening", label: "Red flag evening", date: "2025-08-04T18:40-06:00", weather: w(9, 16, 225, 31, 9, 260, 30, 70) };

export const PRESETS: Preset[] = [
  EVENING,
  { id: "summer", label: "Dry July afternoon", date: "2023-07-11T14:00-06:00", weather: w(4.5, 9, 240, 29, 15, 850, 50, 90) },
  { id: "redflag", label: "Red flag afternoon", date: "2025-08-06T15:00-06:00", weather: w(9, 16, 225, 32, 9, 750, 30, 70) },
  { id: "fall", label: "Windy fall day", date: "2020-10-12T14:00-06:00", weather: w(7, 14, 300, 18, 20, 550, 30, 80) },
  { id: "night", label: "Dry summer night", date: "2021-08-10T23:00-06:00", weather: w(2, 5, 150, 17, 28, 0, 40, 80) },
  { id: "spring", label: "Green spring day", date: "2020-05-21T14:00-06:00", weather: w(4, 8, 200, 16, 40, 850, 150, 160) },
];

/** Past days worth replaying with their real weather. */
export const PAST_DAYS = [{ day: "2021-08-14", label: "14 Aug 2021, when the Parleys Canyon Fire started nearby" }];
