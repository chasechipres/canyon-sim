// The 40 Scott & Burgan (2005) standard fire behavior fuel models plus the non-burnable codes, as used by
// LANDFIRE's FBFM40 layer. Values copied from BehavePlus's open-source core (firelab/behave, fuelModels.cpp,
// public domain, US Government work). Units are the ones Rothermel's equations use:
// depth ft, moisture of extinction fraction, heat BTU/lb, loads lb/ft^2, surface-area-to-volume 1/ft.
// Generated once from that file; edit by hand only to fix a value against Scott & Burgan, RMRS-GTR-153.

export interface FuelModel {
  code: number;
  name: string;
  label: string;
  depth: number;
  mxDead: number;
  heatDead: number;
  heatLive: number;
  load1h: number;
  load10h: number;
  load100h: number;
  loadHerb: number;
  loadWoody: number;
  sav1h: number;
  savHerb: number;
  savWoody: number;
  dynamic: boolean;
  burnable: boolean;
}

const M = (
  code: number, name: string, label: string, depth: number, mxDead: number, heatDead: number, heatLive: number,
  load1h: number, load10h: number, load100h: number, loadHerb: number, loadWoody: number,
  sav1h: number, savHerb: number, savWoody: number, dynamic: boolean,
): FuelModel => ({
  code, name, label, depth, mxDead, heatDead, heatLive, load1h, load10h, load100h, loadHerb, loadWoody,
  sav1h, savHerb, savWoody, dynamic, burnable: load1h + load10h + load100h + loadHerb + loadWoody > 0,
});

export const FUEL_MODELS: Record<number, FuelModel> = Object.fromEntries(
  [
    M(91, "NB1", "Urban, developed [91]", 1, 0.1, 8000, 8000, 0, 0, 0, 0, 0, 1500, 1500, 1500, false),
    M(92, "NB2", "Snow, ice [92]", 1, 0.1, 8000, 8000, 0, 0, 0, 0, 0, 1500, 1500, 1500, false),
    M(93, "NB3", "Agricultural [93]", 1, 0.1, 8000, 8000, 0, 0, 0, 0, 0, 1500, 1500, 1500, false),
    M(94, "NB4", "Future standard non-burnable [94]", 1, 0.1, 8000, 8000, 0, 0, 0, 0, 0, 1500, 1500, 1500, false),
    M(95, "NB5", "Future standard non-burnable [95]", 1, 0.1, 8000, 8000, 0, 0, 0, 0, 0, 1500, 1500, 1500, false),
    M(98, "NB8", "Open water [98]", 1, 0.1, 8000, 8000, 0, 0, 0, 0, 0, 1500, 1500, 1500, false),
    M(99, "NB9", "Bare ground [99]", 1, 0.1, 8000, 8000, 0, 0, 0, 0, 0, 1500, 1500, 1500, false),
    M(101, "GR1", "Short, sparse, dry climate grass (D)", 0.4, 0.15, 8000, 8000, 0.004591368228, 0, 0, 0.01377410468, 0, 2200, 2000, 1500, true),
    M(102, "GR2", "Low load, dry climate grass (D)", 1, 0.15, 8000, 8000, 0.004591368228, 0, 0, 0.04591368228, 0, 2000, 1800, 1500, true),
    M(103, "GR3", "Low load, very coarse, humid climate grass (D)", 2, 0.3, 8000, 8000, 0.004591368228, 0.01836547291, 0, 0.06887052342, 0, 1500, 1300, 1500, true),
    M(104, "GR4", "Moderate load, dry climate grass (D)", 2, 0.15, 8000, 8000, 0.01147842057, 0, 0, 0.08723599633, 0, 2000, 1800, 1500, true),
    M(105, "GR5", "Low load, humid climate grass (D)", 1.5, 0.4, 8000, 8000, 0.01836547291, 0, 0, 0.1147842057, 0, 1800, 1600, 1500, true),
    M(106, "GR6", "Moderate load, humid climate grass (D)", 1.5, 0.4, 9000, 9000, 0.004591368228, 0, 0, 0.1561065197, 0, 2200, 2000, 1500, true),
    M(107, "GR7", "High load, dry climate grass (D)", 3, 0.15, 8000, 8000, 0.04591368228, 0, 0, 0.2479338843, 0, 2000, 1800, 1500, true),
    M(108, "GR8", "High load, very coarse, humid climate grass (D)", 4, 0.3, 8000, 8000, 0.02295684114, 0.04591368228, 0, 0.3351698806, 0, 1500, 1300, 1500, true),
    M(109, "GR9", "Very high load, humid climate grass (D)", 5, 0.4, 8000, 8000, 0.04591368228, 0.04591368228, 0, 0.4132231405, 0, 1800, 1600, 1500, true),
    M(121, "GS1", "Low load, dry climate grass-shrub (D)", 0.9, 0.15, 8000, 8000, 0.009182736455, 0, 0, 0.02295684114, 0.02984389348, 2000, 1800, 1800, true),
    M(122, "GS2", "Moderate load, dry climate grass-shrub (D)", 1.5, 0.15, 8000, 8000, 0.02295684114, 0.02295684114, 0, 0.02754820937, 0.04591368228, 2000, 1800, 1800, true),
    M(123, "GS3", "Moderate load, humid climate grass-shrub (D)", 1.8, 0.4, 8000, 8000, 0.01377410468, 0.01147842057, 0, 0.0665748393, 0.05739210285, 1800, 1600, 1600, true),
    M(124, "GS4", "High load, humid climate grass-shrub (D)", 2.1, 0.4, 8000, 8000, 0.08723599633, 0.01377410468, 0.004591368228, 0.1561065197, 0.3259871442, 1800, 1600, 1600, true),
    M(141, "SH1", "Low load, dry climate shrub (D)", 1, 0.15, 8000, 8000, 0.01147842057, 0.01147842057, 0, 0.006887052342, 0.05968778696, 2000, 1800, 1600, true),
    M(142, "SH2", "Moderate load, dry climate shrub (S)", 1, 0.15, 8000, 8000, 0.06198347107, 0.1101928375, 0.03443526171, 0, 0.1767676768, 2000, 1800, 1600, false),
    M(143, "SH3", "Moderate load, humid climate shrub (S)", 2.4, 0.4, 8000, 8000, 0.02066115702, 0.1377410468, 0, 0, 0.2846648301, 1600, 1800, 1400, false),
    M(144, "SH4", "Low load, humid climate timber-shrub (S)", 3, 0.3, 8000, 8000, 0.03902662994, 0.05280073462, 0.009182736455, 0, 0.1170798898, 2000, 1800, 1600, false),
    M(145, "SH5", "High load, dry climate shrub (S)", 6, 0.15, 8000, 8000, 0.1652892562, 0.09641873278, 0, 0, 0.1331496786, 750, 1800, 1600, false),
    M(146, "SH6", "Low load, humid climate shrub (S)", 2, 0.3, 8000, 8000, 0.1331496786, 0.0665748393, 0, 0, 0.06427915519, 750, 1800, 1600, false),
    M(147, "SH7", "Very high load, dry climate shrub (S)", 6, 0.15, 8000, 8000, 0.160697888, 0.2433425161, 0.101010101, 0, 0.1561065197, 750, 1800, 1600, false),
    M(148, "SH8", "High load, humid climate shrub (S)", 3, 0.4, 8000, 8000, 0.09412304867, 0.1561065197, 0.03902662994, 0, 0.1997245179, 750, 1800, 1600, false),
    M(149, "SH9", "Very high load, humid climate shrub (D)", 4.4, 0.4, 8000, 8000, 0.2066115702, 0.1124885216, 0, 0.07116620753, 0.3213957759, 750, 1800, 1500, true),
    M(161, "TU1", "Light load, dry climate timber-grass-shrub (D)", 0.6, 0.2, 8000, 8000, 0.009182736455, 0.04132231405, 0.06887052342, 0.009182736455, 0.04132231405, 2000, 1800, 1600, true),
    M(162, "TU2", "Moderate load, humid climate timber-shrub (S)", 1, 0.3, 8000, 8000, 0.04361799816, 0.0826446281, 0.05739210285, 0, 0.009182736455, 2000, 1800, 1600, false),
    M(163, "TU3", "Moderate load, humid climate timber-grass-shrub (D)", 1.3, 0.3, 8000, 8000, 0.05050505051, 0.006887052342, 0.01147842057, 0.02984389348, 0.05050505051, 1800, 1600, 1400, true),
    M(164, "TU4", "Dwarf conifer understory (S)", 0.5, 0.12, 8000, 8000, 0.2066115702, 0, 0, 0, 0.09182736455, 2300, 1800, 2000, false),
    M(165, "TU5", "Very high load, dry climate timber-shrub (S)", 1, 0.25, 8000, 8000, 0.1836547291, 0.1836547291, 0.1377410468, 0, 0.1377410468, 1500, 1800, 750, false),
    M(181, "TL1", "Low load, compact conifer litter (S)", 0.2, 0.3, 8000, 8000, 0.04591368228, 0.101010101, 0.1652892562, 0, 0, 2000, 1800, 1600, false),
    M(182, "TL2", "Low load broadleaf litter (S)", 0.2, 0.25, 8000, 8000, 0.06427915519, 0.1056014692, 0.101010101, 0, 0, 2000, 1800, 1600, false),
    M(183, "TL3", "Moderate load conifer litter (S)", 0.3, 0.2, 8000, 8000, 0.02295684114, 0.101010101, 0.1285583104, 0, 0, 2000, 1800, 1600, false),
    M(184, "TL4", "Small downed logs (S)", 0.4, 0.25, 8000, 8000, 0.02295684114, 0.06887052342, 0.1928374656, 0, 0, 2000, 1800, 1600, false),
    M(185, "TL5", "High load conifer litter (S)", 0.6, 0.25, 8000, 8000, 0.05280073462, 0.1147842057, 0.202020202, 0, 0, 2000, 1800, 160, false),
    M(186, "TL6", "High load broadleaf litter (S)", 0.3, 0.25, 8000, 8000, 0.1101928375, 0.05509641873, 0.05509641873, 0, 0, 2000, 1800, 1600, false),
    M(187, "TL7", "Large downed logs (S)", 0.4, 0.25, 8000, 8000, 0.01377410468, 0.06427915519, 0.3719008264, 0, 0, 2000, 1800, 1600, false),
    M(188, "TL8", "Long-needle litter (S)", 0.3, 0.35, 8000, 8000, 0.2662993572, 0.06427915519, 0.05050505051, 0, 0, 1800, 1800, 1600, false),
    M(189, "TL9", "Very high load broadleaf litter (S)", 0.6, 0.35, 8000, 8000, 0.3053259871, 0.1515151515, 0.1905417815, 0, 0, 1800, 1800, 1600, false),
    M(201, "SB1", "Low load activity fuel (S)", 1, 0.25, 8000, 8000, 0.06887052342, 0.1377410468, 0.5050505051, 0, 0, 2000, 1800, 1600, false),
    M(202, "SB2", "Moderate load activity or low load blowdown (S)", 1, 0.25, 8000, 8000, 0.2066115702, 0.1951331497, 0.1836547291, 0, 0, 2000, 1800, 1600, false),
    M(203, "SB3", "High load activity fuel or moderate load blowdown (S)", 1.2, 0.25, 8000, 8000, 0.2525252525, 0.1262626263, 0.1377410468, 0, 0, 2000, 1800, 1600, false),
    M(204, "SB4", "High load blowdown (S)", 2.7, 0.25, 8000, 8000, 0.241046832, 0.160697888, 0.241046832, 0, 0, 2000, 1800, 1600, false),
  ].map((m) => [m.code, m]),
);

/** Fuel model for a LANDFIRE code; unknown codes count as bare ground (NB9). */
export function fuelModel(code: number): FuelModel {
  return FUEL_MODELS[code] ?? FUEL_MODELS[99];
}
