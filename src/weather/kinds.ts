// Weather to pick, and how much snow usually lies here at each time of year.
import type { Weather } from "./weather.ts";

export interface Kind {
  id: string;
  name: string;
  w: Weather;
}
const w = (more: Partial<Weather>): Weather => ({ tempC: 10, windSpeed: 3, windGust: 6, windFromDeg: 240, cloud: 0.02, rain: 0, snow: 0, snowDepth: 0, sight: 49000, fog: 0, thunder: 0, ...more });

/** Round numbers for each, chosen to look like what they're called. Winds here mostly come from the southwest, and with snow from the northwest. */
export const KINDS: Kind[] = [
  { id: "clear", name: "Clear", w: w({}) },
  { id: "clouds", name: "Some clouds", w: w({ cloud: 0.5, windSpeed: 5, windGust: 9 }) },
  { id: "fog", name: "Valley fog", w: w({ cloud: 0.12, fog: 1, sight: 650, windSpeed: 0.6, windGust: 1 }) },
  { id: "rain", name: "Rain", w: w({ cloud: 1, rain: 7, sight: 7000, windSpeed: 4, windGust: 8 }) },
  { id: "storm", name: "Thunderstorm", w: w({ cloud: 1, rain: 32, sight: 5500, windSpeed: 7, windGust: 13, thunder: 1 }) },
  { id: "snow", name: "Snow", w: w({ cloud: 1, snow: 2.4, sight: 4000, tempC: -4, windSpeed: 3, windGust: 6, windFromDeg: 310 }) },
];

/** Water in the snow at Parleys Summit (7,590 ft, SNOTEL station 684), inches: the middle of 1991 to 2020 on the 1st and the 15th of
 * each month from October, by the Natural Resources Conservation Service. */
const SWE = [0, 0, 0, 0.8, 2.6, 3.8, 6.2, 7.4, 10, 11.4, 12.6, 13.8, 14.2, 10.8, 4.2, 0, 0, 0, 0, 0, 0, 0, 0, 0];

/** How much of the canyon is under snow on a usual day, 0 to 1. The ground turns white with the first 2 inches of water. In spring the
 * canyon, lower than the station, is bare a few weeks before it: an estimate. */
export function usualCover(date: Date): number {
  const half = ((date.getUTCMonth() + 3) % 12) * 2, d = date.getUTCDate(), k = d < 15 ? half : half + 1, on = d < 15 ? (d - 1) / 14 : Math.min(1, (d - 15) / 16);
  const swe = SWE[k] + (SWE[(k + 1) % 24] - SWE[k]) * on, spring = k >= 12 ? 9 : 0;
  return Math.min(1, Math.max(0, (swe - spring) / 2));
}
