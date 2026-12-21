// Weather to fuel moisture and wind at the flames.

/** What the simulation needs from the weather. Speeds are at 10 m above ground, like forecasts give them. */
export interface Weather {
  /** Mean wind, m/s, 10 m above ground. */
  windSpeed: number;
  /** Gusts, m/s, 10 m above ground. */
  windGust: number;
  /** Direction the wind blows FROM, degrees clockwise from north (forecast convention). */
  windFromDeg: number;
  tempC: number;
  /** Relative humidity, %. */
  rh: number;
  /** Live herbaceous fuel moisture, % (30 = cured grass, 120+ = green). */
  liveHerb: number;
  /** Live woody fuel moisture, % (60 = drought-stressed shrubs, 150 = spring flush). */
  liveWoody: number;
  /** Snow depth on the ground, m. Fire doesn't spread over snow. */
  snowDepth: number;
}

/**
 * Equilibrium moisture content of dead fuel, %, from air temperature and humidity (Simard 1968, the equations
 * behind the National Fire Danger Rating System and Fosberg's fine dead fuel moisture tables).
 */
export function equilibriumMoisture(tempC: number, rh: number): number {
  const t = tempC * 1.8 + 32;
  const h = Math.min(100, Math.max(0, rh));
  if (h < 10) return 0.03229 + 0.281073 * h - 0.000578 * h * t;
  if (h < 50) return 2.22749 + 0.160107 * h - 0.01478 * t;
  return 21.0606 + 0.005565 * h * h - 0.00035 * h * t - 0.483199 * h;
}

/** Dead fuel moisture by size class (fractions). 10 h and 100 h fuels lag the air, so they sit a little wetter. */
export function deadMoisture(w: Weather): { d1: number; d10: number; d100: number } {
  const emc = Math.max(2, equilibriumMoisture(w.tempC, w.rh));
  return { d1: emc / 100, d10: (emc + 1) / 100, d100: (emc + 2.5) / 100 };
}

/** Wind 20 ft above the vegetation from wind 10 m above ground (the factor fire behavior guides use). */
export const TEN_M_TO_20_FT = 1 / 1.15;

/**
 * Wind adjustment factor: midflame wind over 20 ft wind (Albini & Baughman 1979, as in BehavePlus).
 * @param fuelDepthFt surface fuel bed depth, ft
 * @param canopyCover fraction 0..1
 * @param canopyHeightFt ft
 * @param crownRatio fraction of tree height with crown, 0..1
 */
export function windAdjustmentFactor(fuelDepthFt: number, canopyCover: number, canopyHeightFt: number, crownRatio = 0.4): number {
  const fill = (canopyCover * crownRatio) / 3;
  if (fill > 0.05 && canopyHeightFt >= 6) {
    const h = canopyHeightFt;
    return 0.555 / (Math.sqrt(fill * h) * Math.log((20 + 0.36 * h) / (0.13 * h)));
  }
  const h = Math.max(0.1, fuelDepthFt);
  return Math.min(1, 1.83 / Math.log((20 + 0.36 * h) / (0.13 * h)));
}

/**
 * Probability that a firebrand landing on fine dead fuel starts a fire (Schroeder 1969, as given by
 * Rothermel 1983, "How to predict the spread and intensity of forest and range fires", GTR INT-143).
 * @param tempC air temperature
 * @param fineMoisturePct 1 h fuel moisture, %
 * @param shade fraction of the fuel shaded, 0..1
 */
export function ignitionProbability(tempC: number, fineMoisturePct: number, shade = 0): number {
  // Fuel temperature: unshaded fuel in sun runs well above air temperature.
  const tf = tempC + 25 * (1 - shade);
  const m = fineMoisturePct;
  const qig = 144.512 - 0.266 * tf - 0.00058 * tf * tf - 0.01 * tf * m + 18.54 * (1 - Math.exp(-0.151 * m)) + 6.4 * m;
  const x = (400 - qig) / 10;
  if (x <= 0) return 0;
  return Math.min(1, (0.000048 * Math.pow(x, 4.3)) / 50);
}

export interface Preset {
  id: string;
  label: string;
  weather: Weather;
}

export const PRESETS: Preset[] = [
  {
    id: "redflag",
    label: "Red flag afternoon",
    weather: { windSpeed: 9, windGust: 16, windFromDeg: 225, tempC: 32, rh: 9, liveHerb: 30, liveWoody: 70, snowDepth: 0 },
  },
  {
    id: "summer",
    label: "Dry July afternoon",
    weather: { windSpeed: 4.5, windGust: 9, windFromDeg: 240, tempC: 29, rh: 15, liveHerb: 50, liveWoody: 90, snowDepth: 0 },
  },
  {
    id: "fall",
    label: "Windy fall day",
    weather: { windSpeed: 7, windGust: 14, windFromDeg: 300, tempC: 18, rh: 20, liveHerb: 30, liveWoody: 80, snowDepth: 0 },
  },
  {
    id: "spring",
    label: "Green spring day",
    weather: { windSpeed: 4, windGust: 8, windFromDeg: 200, tempC: 16, rh: 40, liveHerb: 150, liveWoody: 160, snowDepth: 0 },
  },
];
