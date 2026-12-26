// Fire getting across roads. A 10 m cell with a road in it never burns, but a real road is 5 to 24 m of bare ground: tall
// flames lean over it and burning bits blow across. Only a wide road or a gentle fire stops there.

/** Fire gentler than this, kW/m, doesn't get across: a hand-dug line holds it (flames of 4 ft, the usual fire line limit). */
export const HELD = 346;

/**
 * Chance that a fire front gets across bare ground, for every 100 m of front: Wilson 1988 (doi.org/10.1139/x88-104), from 113
 * grass fires lit against firebreaks in Australia, as CSIRO's Spark uses it for roads (Swedosh and others 2021, MODSIM).
 * @param intensity of the front as it arrives, kW/m
 * @param width of the bare ground, m
 * @param trees anything woody and tall within 20 m of it on the burning side, to throw burning bits
 */
export function crossing(intensity: number, width: number, trees: boolean): number {
  return 1 / (1 + Math.exp(-(1.36 + 0.00036 * intensity - (trees ? 0.38 : 0.99) * width)));
}
/** The same for a shorter stretch of front, m, if each stretch has its own luck. */
export const crossingOver = (perHundred: number, m: number) => 1 - (1 - perHundred) ** (m / 100);
