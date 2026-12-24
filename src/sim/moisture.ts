// How dry the fuel is. Dead twigs and grass follow the air with a lag; sun, slope and shade decide what air they
// feel. Live plants follow the last three weeks of weather.
import { sunPosition, type Weather } from "./weather.ts";
import type { Moisture } from "./rothermel.ts";

/** Moisture dead fuel would settle at, %, from air temperature and humidity (Simard 1968, as used by the NFDRS). */
export function equilibriumMoisture(tempC: number, rh: number): number {
  const t = tempC * 1.8 + 32;
  const h = Math.min(100, Math.max(0, rh));
  if (h < 10) return 0.03229 + 0.281073 * h - 0.000578 * h * t;
  if (h < 50) return 2.22749 + 0.160107 * h - 0.01478 * t;
  return 21.0606 + 0.005565 * h * h - 0.00035 * h * t - 0.483199 * h;
}

/**
 * Air right at the fuel: sunlit fuel is hotter, and the air touching it drier, than the air a weather station
 * measures; wind evens that out (Byram and Jemison 1943, as given by Rothermel and others 1986, INT-359).
 * @param solar sunshine reaching this spot, W/m^2
 */
export function airAtFuel(tempC: number, rh: number, solar: number, windMs: number): { tempC: number; rh: number } {
  const cal = solar * 0.001433; // W/m^2 to cal/cm^2/min
  const warmerF = cal / (0.015 * windMs * 2.237 + 0.026);
  return { tempC: tempC + warmerF / 1.8, rh: rh * Math.exp(-0.033 * warmerF) };
}

/**
 * Probability that a firebrand landing on fine dead fuel starts a fire (Schroeder 1969, as given by Rothermel 1983,
 * INT-143).
 * @param fuelC temperature of the fuel itself
 */
export function ignitionProbability(fuelC: number, fineMoisturePct: number): number {
  const m = fineMoisturePct;
  const qig = 144.512 - 0.266 * fuelC - 0.00058 * fuelC * fuelC - 0.01 * fuelC * m + 18.54 * (1 - Math.exp(-0.151 * m)) + 6.4 * m;
  const x = (400 - qig) / 10;
  return x <= 0 ? 0 : Math.min(1, (0.000048 * Math.pow(x, 4.3)) / 50);
}

// Places that dry alike share a class: flat, or facing one of 8 ways on a gentle or steep slope; in the open, light
// shade or deep shade.
const SHADES = [0, 0.4, 0.8]; // share of sun the plants above block
const STEEPNESS = [0.18, 0.42]; // tan slope the class stands for
export const SITE_CLASSES = 17 * SHADES.length;

/**
 * @param aspect compass bearing the slope faces, radians
 * @param tallCover cover by plants taller than 2 m, 0..1
 */
export function siteClass(tanSlope: number, aspect: number, tallCover: number): number {
  const shade = tallCover < 0.2 ? 0 : tallCover < 0.6 ? 1 : 2;
  if (tanSlope < 0.08) return shade;
  const facing = Math.round(((aspect / (2 * Math.PI) + 1) % 1) * 8) % 8;
  return (1 + facing + (tanSlope < 0.3 ? 0 : 8)) * SHADES.length + shade;
}

/** Sunshine reaching the fuel in a class, given sunshine on open flat ground. */
export function sunOnSite(k: number, solar: number, sun: { elevation: number; azimuth: number }): number {
  const shade = 1 - SHADES[k % SHADES.length];
  const site = Math.floor(k / SHADES.length);
  if (solar <= 0 || sun.elevation <= 0.02) return 0;
  let beam = 1;
  if (site > 0) {
    const aspect = ((site - 1) % 8) * (Math.PI / 4);
    const t = STEEPNESS[site - 1 < 8 ? 0 : 1];
    const cosInc = (Math.sin(sun.elevation) + t * Math.cos(sun.elevation) * Math.cos(sun.azimuth - aspect)) / Math.hypot(1, t);
    beam = Math.min(3, Math.max(0, cosInc / Math.sin(sun.elevation)));
  }
  // About a quarter of sunshine is scattered light that reaches every slope (estimate).
  return Math.min(1100, solar * (0.25 + 0.75 * beam)) * shade;
}

const LAG_H = [1, 10, 100]; // the time lags that define the 1, 10 and 100 hour fuel classes
const SOAKED = [32, 26, 22]; // % they head for in steady rain (estimate)

/** Dead fuel moisture for every class of site, moving with the weather. */
export class DeadFuel {
  /** 1, 10 and 100 hour moisture per class, %. */
  readonly m = new Float32Array(SITE_CLASSES * 3);
  /** Temperature of the fine fuel per class, C. */
  readonly fuelC = new Float32Array(SITE_CLASSES);
  private lat: number;
  private lon: number;

  constructor(lat: number, lon: number) {
    this.lat = lat;
    this.lon = lon;
  }

  private target(k: number, w: Weather, sun: { elevation: number; azimuth: number }): number {
    // Fuel sits in much less wind than 10 m up; a third is typical in the open (Albini and Baughman 1979).
    const air = airAtFuel(w.tempC, w.rh, sunOnSite(k, w.solar, sun), w.windSpeed * 0.35);
    this.fuelC[k] = air.tempC;
    return Math.max(1.5, equilibriumMoisture(air.tempC, air.rh));
  }

  /** Start as if the weather had been like this for a while; bigger fuel holds on to older, damper air (estimate). */
  settle(w: Weather, date: Date) {
    const sun = sunPosition(date, this.lat, this.lon);
    for (let k = 0; k < SITE_CLASSES; k++) {
      const t = this.target(k, w, sun);
      this.m[3 * k] = t;
      this.m[3 * k + 1] = t + 1;
      this.m[3 * k + 2] = t + 2.5;
    }
  }

  advance(hours: number, w: Weather, date: Date) {
    const sun = sunPosition(date, this.lat, this.lon);
    const wet = w.rain > 0.1;
    for (let k = 0; k < SITE_CLASSES; k++) {
      const t = this.target(k, w, sun);
      for (let j = 0; j < 3; j++) {
        const goal = wet ? SOAKED[j] : t;
        this.m[3 * k + j] += (goal - this.m[3 * k + j]) * (1 - Math.exp(-hours / LAG_H[j]));
      }
    }
  }

  /** Run through past hours, oldest first, to arrive at today's moisture. */
  spinUp(hours: { time: Date; w: Weather }[]) {
    if (!hours.length) return;
    this.settle(hours[0].w, hours[0].time);
    for (const h of hours) this.advance(1, h.w, h.time);
  }

  /** Moisture for the spread model, as fractions. */
  at(k: number, w: Weather): Moisture {
    return { d1: this.m[3 * k] / 100, d10: this.m[3 * k + 1] / 100, d100: this.m[3 * k + 2] / 100, herb: w.liveHerb / 100, woody: w.liveWoody / 100 };
  }
}

/**
 * Live fuel moisture from daily weather: the Growing Season Index (Jolly, Nemani and Running 2005) averaged over 21
 * days, turned into moisture as the 2016 National Fire Danger Rating System does.
 * @param days oldest first: lowest temperature (C), highest vapour pressure deficit (Pa) and daylight (hours)
 */
export function liveMoisture(days: { minC: number; vpd: number; daylight: number }[]): { herb: number; woody: number } {
  const ramp = (v: number, lo: number, hi: number) => Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  const last = days.slice(-21);
  const gsi = last.reduce((a, d) => a + ramp(d.minC, -2, 5) * (1 - ramp(d.vpd, 900, 4100)) * ramp(d.daylight, 10, 11), 0) / Math.max(1, last.length);
  const greened = Math.max(0, (gsi - 0.5) / 0.5);
  return { herb: 30 + 220 * greened, woody: 60 + 140 * greened };
}

// What live plants hold through a northern Utah year, %, on the first of the month and between: the middle of 9,016 samples
// of Gambel oak and sagebrush, and 725 of grass, cut in Utah north of 39 N and southern Idaho from 1995 to 2022
// (Globe-LFMC 2.0, CC0, doi.org/10.6084/m9.figshare.c.6980418). Oak and sagebrush count the same while oak has leaves.
// Grass wasn't cut in winter, and on 1 April last year's dead grass still carries the fire, so those months are estimates.
const SHRUB_YEAR = [100, 96, 109, 150, 190, 176, 128, 101, 91, 90, 88, 93, 100];
const GRASS_YEAR = [30, 30, 30, 40, 176, 142, 66, 40, 30, 30, 30, 30, 30];

/**
 * Live moisture for the time of year. The Growing Season Index alone turns brush dormant in a hot, dry August, when oak is
 * in full leaf, and green again in a mild October, when it's dropping its leaves.
 */
export function seasonalMoisture(date: Date): { herb: number; woody: number } {
  const m = date.getUTCMonth(), days = Date.UTC(date.getUTCFullYear(), m + 1, 0) / 86400e3 - Date.UTC(date.getUTCFullYear(), m, 1) / 86400e3 + 1;
  const a = (date.getUTCDate() - 1) / days, at = (y: number[]) => y[m] * (1 - a) + y[m + 1] * a;
  return { herb: at(GRASS_YEAR), woody: at(SHRUB_YEAR) };
}

/** Vapour pressure deficit, Pa (Tetens 1930). */
export function vapourDeficit(tempC: number, rh: number): number {
  return 610.8 * Math.exp((17.27 * tempC) / (tempC + 237.3)) * (1 - Math.min(100, rh) / 100);
}

/** Hours of daylight (sunrise equation). */
export function daylight(date: Date, lat: number): number {
  const day = (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86400000;
  const dec = 0.409 * Math.sin((2 * Math.PI * day) / 365 - 1.39);
  const x = -Math.tan((lat * Math.PI) / 180) * Math.tan(dec);
  return (24 / Math.PI) * Math.acos(Math.min(1, Math.max(-1, x)));
}
