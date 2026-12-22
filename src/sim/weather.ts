// The weather the simulation runs on, and the sun.

/** Speeds are 10 m above ground, as forecasts give them. */
export interface Weather {
  /** Mean wind, m/s. */
  windSpeed: number;
  windGust: number;
  /** Direction the wind blows FROM, degrees clockwise from north. */
  windFromDeg: number;
  tempC: number;
  /** Relative humidity, %. */
  rh: number;
  /** Sunshine on flat ground, W/m^2. */
  solar: number;
  /** Rain or snow falling, mm per hour. */
  rain: number;
  /** Snow depth on the ground, m. Fire doesn't spread over snow. */
  snowDepth: number;
  /** Live fuel moisture, %: grass and other green plants (30 = cured, 120+ = green), and shrub leaves and twigs. */
  liveHerb: number;
  liveWoody: number;
}

/** Wind 20 ft above the plants from wind 10 m above ground (the factor fire behaviour guides use). */
export const TEN_M_TO_20_FT = 1 / 1.15;

const RAD = Math.PI / 180;

/**
 * Where the sun is: elevation above the horizon and compass bearing, radians. Low-precision solar position
 * (Astronomical Almanac), good to about 0.01 degrees, far finer than a slope needs.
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

/** Sunshine on flat ground under a clear sky, W/m^2 (Haurwitz 1945). */
export function clearSky(elevation: number): number {
  const s = Math.sin(elevation);
  return s <= 0 ? 0 : 1098 * s * Math.exp(-0.059 / s);
}

/** Compass point name. */
export function compass(deg: number): string {
  const names = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  return names[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
