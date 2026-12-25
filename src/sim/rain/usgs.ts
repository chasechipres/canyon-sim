// How big a flood to expect on a creek nobody measures, from its size and its rain: the US Geological Survey's equations for
// Utah's northern Wasatch (Kenney, Wilkowske and Wright 2007, Scientific Investigations Report 2007-5158, region 2).
// They were fitted to 32 gauged creeks of 2 to 84 square miles, most of whose floods are melting snow.

/** [times, power of square miles, base raised to inches of rain and snow a year, typical error] by how rare, in years. */
const REGION_2: Record<number, [number, number, number, number]> = {
  2: [0.585, 0.847, 1.07, 0.71],
  5: [1.56, 0.747, 1.07, 0.58],
  10: [2.51, 0.703, 1.06, 0.53],
  50: [5.36, 0.635, 1.06, 0.5],
  100: [6.92, 0.613, 1.06, 0.5],
};
export const YEARS = Object.keys(REGION_2).map(Number);
/** Square miles the equations were fitted on. Smaller creeks are a stretch. */
export const FITTED: [number, number] = [2.14, 84.1];

/** Rain and snow in a year on the canyon's creeks, inches. An estimate until the map has a measured one. */
export const YEARLY_IN = 28;

export interface Expected {
  /** Peak flow, m³/s, and the range two floods in three would fall in. */
  flow: number;
  low: number;
  high: number;
}
export function expected(km2: number, years: number, inches = YEARLY_IN): Expected {
  const [a, b, c, e] = REGION_2[years], flow = (a * (km2 / 2.58999) ** b * c ** inches) / 35.3147;
  // An average error of e in the flow is about ln(1 + e^2) of variance in its logarithm.
  const s = Math.exp(Math.sqrt(Math.log(1 + e * e)));
  return { flow, low: flow / s, high: flow * s };
}
/** The other way round: the land, km², whose flood once in 100 years this is, m³/s. */
export function areaOf(flow: number, inches = YEARLY_IN): number {
  const [a, b, c] = REGION_2[100];
  return ((flow * 35.3147) / (a * c ** inches)) ** (1 / b) * 2.58999;
}
