// How much of the rain soaks in: the curve number method of the US soil survey (NRCS TR-55, 1986), with the tables as the Army
// Corps of Engineers gives them for its flood model HEC-HMS (hec.usace.army.mil/confluence/hmsdocs/hmstrm/cn-tables). A curve number runs
// from 0, all of it soaks in, to 100, all of it runs off. It comes from what grows on the ground, the soil and the slope.

/** What the ground is, for soaking up rain, and the table row each is taken for. */
export const COVERS = ["Water", "Paved road", "Gravel road", "Bare or dirt", "Roof", "Lawn", "Grass", "Sagebrush and grass", "Oak brush and aspen", "Evergreen woods"] as const;
export const WATER = 0, PAVED = 1, GRAVEL = 2, BARE = 3, ROOF = 4, LAWN = 5, GRASS = 6, SAGE = 7, OAK = 8, WOODS = 9;

/** Curve numbers on soil groups A (soaks up most), B, C and D (hardly any), for ground of average wetness. TR-55 gives rangeland none
 * for group A, and this map has no such soil: those rows repeat B. */
export const TABLE: [number, number, number, number][] = [
  [100, 100, 100, 100],
  [83, 89, 92, 93], // 2-2a, streets and roads: paved, open ditches, with the verges
  [76, 85, 89, 91], // 2-2a, streets and roads: gravel, with the verges
  [72, 82, 87, 89], // 2-2a, streets and roads: dirt, with the verges
  [98, 98, 98, 98], // 2-2a, roofs
  [39, 61, 74, 80], // 2-2a, open space, good
  [71, 71, 81, 89], // 2-2d, herbaceous, fair: 30 to 70% of the ground covered
  [51, 51, 63, 70], // 2-2d, sagebrush with grass, fair
  [30, 30, 41, 48], // 2-2d, oak-aspen, good: over 70% covered by brush, trees and litter
  [30, 55, 70, 77], // 2-2c, woods, good
];
/** Manning's roughness for a thin sheet of water (TR-55, table 3-1): how much each slows it. */
export const SHEET_ROUGHNESS = [0.03, 0.03, 0.03, 0.05, 0.03, 0.24, 0.15, 0.13, 0.4, 0.4];

/** The cover of a fire fuel code. Heavy brush is the canyon's oak and maple, and trees over brush its maple and aspen. */
export function coverOf(fuel: number): number {
  if (fuel === 98) return WATER;
  if (fuel === 91) return PAVED;
  if (fuel === 93) return LAWN;
  if (fuel >= 101 && fuel <= 109) return GRASS;
  if (fuel >= 121 && fuel <= 124) return SAGE;
  if (fuel >= 141 && fuel <= 165) return OAK;
  if (fuel >= 181 && fuel <= 204) return WOODS;
  return BARE;
}

/** How wet the ground is before the storm: the tables' average, or their dry and wet ends (NRCS's conditions I and III). */
export type Wetness = "dry" | "usual" | "soaked";

/** The same ground's curve number when it's dry or soaked (Hawkins, Hjelmfelt and Zevenbergen 1985). */
export const wetter = (cn: number, wet: Wetness) => (wet === "dry" ? cn / (2.281 - 0.01281 * cn) : wet === "soaked" ? cn / (0.427 + 0.00573 * cn) : cn);

/** The curve number of a cover on a soil that's part A, B, C and D, on ground this steep (rise over run). The tables are taken to
 * be for a 5% slope, and steeper ground sheds more: Sharpley and Williams 1990, as in the SWAT model's manual. This is how much
 * runs off. How fast is another matter, and slope comes into that through Manning's formula (creek.ts). */
export function curveNumber(cover: number, soil: number[], slope: number): number {
  const cn = TABLE[cover].reduce((sum, v, k) => sum + v * soil[k], 0);
  if (cover === WATER || cover === PAVED || cover === ROOF) return cn;
  return cn + ((wetter(cn, "soaked") - cn) / 3) * (1 - 2 * Math.exp(-13.86 * slope));
}

/** Rain that has run off, mm, once `rain` mm has fallen. */
export function runoff(rain: number, cn: number): number {
  if (cn <= 0) return 0;
  const s = 25400 / cn - 254, start = 0.2 * s;
  return rain <= start ? 0 : (rain - start) ** 2 / (rain + 0.8 * s);
}
