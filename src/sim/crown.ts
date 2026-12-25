// Fire in the treetops. Surface flames can light the crowns above them; if the crowns are dense enough the fire then
// runs from tree to tree. Method: Finney 1998 (FARSITE, RMRS-RP-4), from Van Wagner 1977 and 1993 and Rothermel
// 1991 (INT-438).
import type { FuelModel } from "./fuelModels.ts";
import { headSpread, prepareFuelbed, type Fuelbed, type Moisture, FT_PER_MIN_TO_M_PER_S } from "./rothermel.ts";

export const SURFACE = 0;
/** Single trees or groups go up, but the fire moves at the surface fire's pace. */
export const TORCHING = 1;
/** Fire running through the crowns. */
export const CROWNING = 2;

export interface CrownFire {
  kind: 0 | 1 | 2;
  /** Spread rate, m/s. */
  ros: number;
  /** Fireline intensity with the burning crowns added, kW/m. */
  intensity: number;
  /** Share of the crown burned, 0..1. */
  crownBurned: number;
}

/** Surface fire intensity needed to light the crowns, kW/m (Van Wagner 1977). */
export function torchingIntensity(canopyBaseM: number, foliarMoisturePct = 100): number {
  const x = 0.01 * canopyBaseM * (460 + 25.9 * foliarMoisturePct);
  return x * Math.sqrt(x);
}

// Anderson's (1982) fuel model 10, timber litter and understory: the one Rothermel's crown fire rates are tied to.
const FM10: FuelModel = {
  code: 10, name: "FM10", label: "Timber litter and understory", depth: 1, mxDead: 0.25, heatDead: 8000, heatLive: 8000,
  load1h: 0.138, load10h: 0.092, load100h: 0.23, loadHerb: 0, loadWoody: 0.092, sav1h: 2000, savHerb: 1500, savWoody: 1500,
  dynamic: false, burnable: true,
};

export function crownBed(m: Moisture): Fuelbed {
  return prepareFuelbed(FM10, m);
}

/** Spread rate of a crown fire running freely, m/s: 3.34 times fuel model 10 in 0.4 of the 20 ft wind (Rothermel 1991). */
export function runningCrownRate(bed: Fuelbed, wind20FtMin: number, windFromUpslope: number, tanSlope: number): number {
  return 3.34 * headSpread(bed, 0.4 * wind20FtMin, windFromUpslope, tanSlope) * FT_PER_MIN_TO_M_PER_S;
}

/**
 * What the crowns do above a surface fire.
 * @param ros surface spread rate, m/s
 * @param intensity surface fireline intensity, kW/m
 * @param running rate from runningCrownRate, m/s
 * @param baseM height to the bottom of the crowns, m
 * @param heightM height of the trees, m
 * @param density canopy bulk density, kg/m^3. LANDFIRE gives 0.01 or less to broadleaf stands to say "no crown fire".
 */
export function crownFire(ros: number, intensity: number, running: number, baseM: number, heightM: number, density: number, foliarMoisturePct = 100): CrownFire {
  const none: CrownFire = { kind: SURFACE, ros, intensity, crownBurned: 0 };
  if (density <= 0.015 || heightM <= baseM || ros <= 0) return none;
  const need = torchingIntensity(Math.max(0.1, baseM), foliarMoisturePct);
  if (intensity < need) return none;
  const r = ros * 60; // m/min, the units of the published equations
  const r0 = (r * need) / intensity; // surface rate at which the crowns first light
  const active = 3 / density; // rate a crown fire must reach to carry itself (Van Wagner 1977)
  const ac = -Math.log(0.1) / (0.9 * Math.max(1e-3, active - r0));
  const burned = active > r0 ? 1 - Math.exp(-ac * (r - r0)) : 1;
  const actual = r + burned * Math.max(0, running * 60 - r);
  const kind = actual >= active ? CROWNING : TORCHING;
  const speed = kind === CROWNING ? Math.max(r, actual) : r;
  // Heat per area of the surface fire plus the crowns that burn, at 18,000 kJ/kg.
  const heat = intensity / ros + burned * density * (heightM - baseM) * 18000;
  return { kind, ros: speed / 60, intensity: heat * (speed / 60), crownBurned: burned };
}

/** Flame length, m, from fireline intensity, kW/m: Byram 1959 at the surface, Thomas 1963 for crown fire. */
export function flameLength(intensity: number, kind = SURFACE): number {
  if (intensity <= 0) return 0;
  return kind === CROWNING ? 0.0266 * Math.pow(intensity, 2 / 3) : 0.0775 * Math.pow(intensity, 0.46);
}
