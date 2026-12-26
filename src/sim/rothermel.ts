// Rothermel's (1972) surface fire spread model with Albini's (1976) changes, following BehavePlus's open-source
// core (firelab/behave: surfaceFuelbedIntermediates.cpp, surfaceFireReactionIntensity.cpp, surfaceFire.cpp,
// fireSize.cpp) so results match BehavePlus. tests/rothermel.test.ts checks this file against values printed by
// that code (tests/behave-reference.cpp).
//
// Work is split in two so the simulation can run it for every cell, every time the weather changes:
//   prepareFuelbed(model, moisture)   everything that depends only on the fuel and its moisture (once per model)
//   surfaceSpread(bed, wind, slope)   wind and slope effects and the fire ellipse (once per cell)
// Units inside are Rothermel's (ft, lb, BTU, min); the helpers at the bottom convert to metric.

import { type FuelModel } from "./fuelModels.ts";

/** Fuel moisture, as fractions (0.06 = 6%). */
export interface Moisture {
  d1: number;
  d10: number;
  d100: number;
  herb: number;
  woody: number;
}

export interface Fuelbed {
  burnable: boolean;
  /** No-wind, no-slope spread rate, ft/min. */
  r0: number;
  /** Reaction intensity, BTU/ft^2/min. */
  reactionIntensity: number;
  /** Heat per unit area, BTU/ft^2. */
  heatPerArea: number;
  /** Residence time, min. */
  residenceTime: number;
  sigma: number;
  packingRatio: number;
  relativePackingRatio: number;
  windB: number;
  windC: number;
  windE: number;
  /** relativePackingRatio to the power windE. */
  windP: number;
  /** phiS = slopeK * tan^2(slope). */
  slopeK: number;
  /** Wind factor phiW for a midflame wind in ft/min (precomputed parts). */
  windK: number;
}

const NONE: Fuelbed = {
  burnable: false, r0: 0, reactionIntensity: 0, heatPerArea: 0, residenceTime: 0, sigma: 0, packingRatio: 0,
  relativePackingRatio: 0, windB: 0, windC: 0, windE: 0, windP: 0, slopeK: 0, windK: 0,
};

const DENSITY = 32; // lb/ft^3, Albini 1976 p. 91
const SILICA_TOTAL = 0.0555;
const SILICA_EFFECTIVE = 0.01;

function sizeBin(sav: number): number {
  // BehavePlus groups particles into five size classes by SAV to weight the load (Albini 1976).
  if (sav >= 1200) return 0;
  if (sav >= 192) return 1;
  if (sav >= 96) return 2;
  if (sav >= 48) return 3;
  if (sav >= 16) return 4;
  return -1;
}

export function prepareFuelbed(m: FuelModel, moisture: Moisture): Fuelbed {
  if (!m.burnable) return NONE;
  const depth = m.depth;
  // Particles: dead 1h, 10h, 100h, cured herb; live herb, woody.
  const loadD = [m.load1h, m.load10h, m.load100h, 0];
  const loadL = [m.loadHerb, m.loadWoody];
  const savD = [m.sav1h, 109, 30, m.savHerb];
  const savL = [m.savHerb, m.savWoody];
  const mD = [moisture.d1, moisture.d10, moisture.d100, moisture.d1];
  const mL = [moisture.herb, moisture.woody];
  const hasLive = loadL[0] > 0 || loadL[1] > 0;

  // Dynamic models: part of the live herb load cures into dead (Scott & Burgan 2005).
  if (m.dynamic) {
    if (mL[0] < 0.3) {
      loadD[3] = loadL[0];
      loadL[0] = 0;
    } else if (mL[0] <= 1.2) {
      loadD[3] = loadL[0] * (1.333 - 1.11 * mL[0]);
      loadL[0] -= loadD[3];
    }
  }

  const areaD = loadD.map((w, i) => (w * savD[i]) / DENSITY);
  const areaL = loadL.map((w, i) => (w * savL[i]) / DENSITY);
  const totalD = areaD.reduce((a, b) => a + b, 0);
  const totalL = areaL.reduce((a, b) => a + b, 0);
  const fD = areaD.map((a) => (totalD > 1e-7 ? a / totalD : 0));
  const fL = areaL.map((a) => (totalL > 1e-7 ? a / totalL : 0));
  const fDead = totalD / (totalD + totalL);
  const fLive = 1 - fDead;

  const sorted = (f: number[], sav: number[]) => {
    const bins = [0, 0, 0, 0, 0];
    sav.forEach((s, i) => {
      const b = sizeBin(s);
      if (b >= 0) bins[b] += f[i];
    });
    return sav.map((s) => (sizeBin(s) >= 0 ? bins[sizeBin(s)] : 0));
  };
  const gD = sorted(fD, savD);
  const gL = sorted(fL, savL);

  // Moisture of extinction: dead from the model, live from Albini 1976 p. 89.
  const mxDead = m.mxDead;
  let mxLive = mxDead;
  if (hasLive) {
    let fineDead = 0;
    let fineDeadMoist = 0;
    loadD.forEach((w, i) => {
      const k = savD[i] > 1e-7 ? w * Math.exp(-138 / savD[i]) : 0;
      fineDead += k;
      fineDeadMoist += k * mD[i];
    });
    const fineDeadMoisture = fineDead > 1e-7 ? fineDeadMoist / fineDead : 0;
    let fineLive = 0;
    loadL.forEach((w, i) => {
      if (savL[i] > 1e-7) fineLive += w * Math.exp(-500 / savL[i]);
    });
    const ratio = fineLive > 1e-7 ? fineDead / fineLive : 0;
    mxLive = Math.max(mxDead, 2.9 * ratio * (1 - fineDeadMoisture / mxDead) - 0.226);
  }

  // Weighted properties per life state (Rothermel 1972 eq. 24 and following).
  let wnDead = 0, wnLive = 0, heatDead = 0, heatLive = 0, silDead = 0, silLive = 0;
  let moistDead = 0, moistLive = 0, savDead = 0, savLive = 0, loadDead = 0, loadLive = 0;
  for (let i = 0; i < 4; i++) {
    if (savD[i] <= 1e-7) continue;
    const wn = loadD[i] * (1 - SILICA_TOTAL);
    heatDead += fD[i] * m.heatDead;
    silDead += fD[i] * SILICA_EFFECTIVE;
    moistDead += fD[i] * mD[i];
    savDead += fD[i] * savD[i];
    loadDead += loadD[i];
    wnDead += gD[i] * wn;
  }
  for (let i = 0; i < 2; i++) {
    if (savL[i] <= 1e-7) continue;
    const wn = loadL[i] * (1 - SILICA_TOTAL);
    heatLive += fL[i] * m.heatLive;
    silLive += fL[i] * SILICA_EFFECTIVE;
    moistLive += fL[i] * mL[i];
    savLive += fL[i] * savL[i];
    loadLive += loadL[i];
    wnLive += gL[i] * wn;
  }
  const sigma = fDead * savDead + fLive * savLive;
  const bulkDensity = (loadDead + loadLive) / depth;
  const packingRatio = (loadD.reduce((a, b) => a + b, 0) + loadL.reduce((a, b) => a + b, 0)) / (depth * DENSITY);
  const relativePackingRatio = packingRatio / (3.348 / Math.pow(sigma, 0.8189));

  // Heat sink (eq. 77) and propagating flux ratio (eq. 42).
  let heatSink = 0;
  for (let i = 0; i < 4; i++) {
    if (savD[i] > 1e-7) heatSink += fDead * fD[i] * (250 + 1116 * mD[i]) * Math.exp(-138 / savD[i]);
  }
  for (let i = 0; i < 2; i++) {
    if (savL[i] > 1e-7) heatSink += fLive * fL[i] * (250 + 1116 * mL[i]) * Math.exp(-138 / savL[i]);
  }
  heatSink *= bulkDensity;
  const xi = Math.exp((0.792 + 0.681 * Math.sqrt(sigma)) * (packingRatio + 0.1)) / (192 + 0.2595 * sigma);

  // Reaction intensity (eq. 27).
  const A = 133 / Math.pow(sigma, 0.7913);
  const s15 = Math.pow(sigma, 1.5);
  const gammaMax = s15 / (495 + 0.0594 * s15);
  const gamma = gammaMax * Math.pow(relativePackingRatio, A) * Math.exp(A * (1 - relativePackingRatio));
  const etaM = (mf: number, mx: number) => {
    const r = mx > 0 ? mf / mx : 0;
    if (mf >= mx || r > 1) return 0;
    return 1 - 2.59 * r + 5.11 * r * r - 3.52 * r * r * r;
  };
  const etaS = (sil: number) => {
    const d = Math.pow(sil, 0.19);
    return d < 1e-6 ? 0 : Math.min(1, 0.174 / d);
  };
  const ir =
    gamma * wnDead * heatDead * etaM(moistDead, mxDead) * etaS(silDead) +
    gamma * wnLive * heatLive * etaM(moistLive, mxLive) * etaS(silLive);

  const r0 = heatSink < 1e-7 ? 0 : (ir * xi) / heatSink;
  const residenceTime = sigma < 1e-7 ? 0 : 384 / sigma;
  const windC = 7.47 * Math.exp(-0.133 * Math.pow(sigma, 0.55));
  const windB = 0.02526 * Math.pow(sigma, 0.54);
  const windE = 0.715 * Math.exp(-0.000359 * sigma);
  return {
    burnable: r0 > 0,
    r0,
    reactionIntensity: ir,
    heatPerArea: ir * residenceTime,
    residenceTime,
    sigma,
    packingRatio,
    relativePackingRatio,
    windB,
    windC,
    windE,
    windP: Math.pow(relativePackingRatio, windE),
    slopeK: 5.275 * Math.pow(packingRatio, -0.3),
    windK: windC * Math.pow(relativePackingRatio, -windE),
  };
}

export interface Spread {
  /** Head fire spread rate, ft/min. */
  ros: number;
  /** Direction of maximum spread, radians, measured the same way as the wind direction given. */
  dir: number;
  /** Ellipse eccentricity (0 = circle). */
  ecc: number;
  /** Length-to-width ratio. */
  lw: number;
  /** Effective wind speed, mph. */
  effectiveWindMph: number;
  /** Head fire fireline intensity, BTU/ft/s. */
  intensity: number;
}

/** x to the power p, for x above 0. Twice as fast as Math.pow, and as good to fifteen figures. */
export const power = (x: number, p: number) => Math.exp(p * Math.log(x));

/**
 * Head fire spread for one cell.
 * @param midflameFtMin midflame wind speed, ft/min
 * @param windDir direction the wind blows toward, radians from upslope (0 = straight upslope)
 * @param tanSlope slope as rise over run
 */
export function surfaceSpread(bed: Fuelbed, midflameFtMin: number, windDir: number, tanSlope: number): Spread {
  if (!bed.burnable) return { ros: 0, dir: 0, ecc: 0, lw: 1, effectiveWindMph: 0, intensity: 0 };
  const phiW = midflameFtMin < 1e-7 ? 0 : power(midflameFtMin, bed.windB) * bed.windK;
  const phiS = Math.min(bed.slopeK * tanSlope * tanSlope, 0.9 * bed.reactionIntensity);
  // Vector sum of the wind and slope effects (BehavePlus calculateDirectionOfMaxSpread).
  const slopeRate = bed.r0 * phiS;
  const windRate = bed.r0 * phiW;
  const x = slopeRate + windRate * Math.cos(windDir);
  const y = windRate * Math.sin(windDir);
  const vec = Math.sqrt(x * x + y * y);
  const ros = bed.r0 + vec;
  let dir = vec > 0 ? Math.atan2(y, x) : 0;
  if (Math.abs(dir) < (0.5 * Math.PI) / 180) dir = 0;
  const phiE = ros / bed.r0 - 1;
  // Effective wind speed (ft/min), then mph, for the ellipse (Anderson 1983 as in BehavePlus).
  const ewsFtMin = phiE > 0 ? power((phiE * bed.windP) / bed.windC, 1 / bed.windB) : 0;
  const ews = ewsFtMin / 88;
  let lw = 1;
  if (ews > 1e-7) lw = Math.min(8, 0.936 * Math.exp(0.1147 * ews) + 0.461 * Math.exp(-0.0692 * ews) - 0.397);
  const ecc = lw > 1 ? Math.sqrt(lw * lw - 1) / lw : 0;
  return { ros, dir, ecc, lw, effectiveWindMph: ews, intensity: (bed.heatPerArea * ros) / 60 };
}

/** `ros` of surfaceSpread by itself: all a crown fire asks of the ground under it. */
export function headSpread(bed: Fuelbed, midflameFtMin: number, windDir: number, tanSlope: number): number {
  if (!bed.burnable) return 0;
  const phiW = midflameFtMin < 1e-7 ? 0 : power(midflameFtMin, bed.windB) * bed.windK;
  const phiS = Math.min(bed.slopeK * tanSlope * tanSlope, 0.9 * bed.reactionIntensity), windRate = bed.r0 * phiW;
  const x = bed.r0 * phiS + windRate * Math.cos(windDir), y = windRate * Math.sin(windDir);
  return bed.r0 + Math.sqrt(x * x + y * y);
}

/** Spread rate at angle `theta` (radians) from the head direction, from the ignition point (BehavePlus). */
export function rosAtAngle(s: Spread, theta: number): number {
  return (s.ros * (1 - s.ecc)) / (1 - s.ecc * Math.cos(theta));
}

/** Flame length, ft, from fireline intensity in BTU/ft/s (Byram 1959). */
export function flameLengthFt(intensityBtuFtS: number): number {
  return intensityBtuFtS < 1e-7 ? 0 : 0.45 * Math.pow(intensityBtuFtS, 0.46);
}

export const FT_PER_MIN_TO_M_PER_S = 0.3048 / 60;
export const MPH_TO_FT_PER_MIN = 88;
export const BTU_FT_S_TO_KW_M = 3.46414;
