// Pipes under roads. What a pipe lets through depends on how high the water stands at its mouth: the Federal Highway
// Administration's inlet control formula for a corrugated metal pipe that sticks out of the bank (Hydraulic Design Series 5,
// table A.1: K 0.0340, M 1.50, c 0.0553, Y 0.54). Water the pipe can't take climbs until it runs over the road, as over a
// broad weir. No free source lists the canyon's pipes, so their sizes are assumed.
const FT = 0.3048, CFS = FT ** 3;

/** Inches across, for a road nobody has told us about. The community that looks after Tollgate Canyon Road wrote in 2023 that
 * it was replacing a pair of 24 inch pipes with a 36 inch one. An assumption everywhere else. */
export const USUAL_INCHES = 24;
export const SIZES = [18, 24, 36, 48, 60];

/** Height of water above the pipe's bottom, m, that it takes to push `flow` m³/s into a round pipe `inches` across. */
export function headFor(flow: number, inches: number, slope = 0.03): number {
  const D = inches / 12, A = (Math.PI * D * D) / 4, x = flow / CFS / (A * Math.sqrt(D));
  if (x <= 0) return 0;
  const over = (v: number) => D * (0.0553 * v * v + 0.54 - 0.5 * slope);
  const under = (v: number) => D * (critical(v, D) + 0.034 * v ** 1.5 - 0.5 * slope);
  if (x <= 3.5) return Math.max(0, under(x)) * FT;
  if (x >= 4) return over(x) * FT;
  return (under(3.5) + ((over(4) - under(3.5)) * (x - 3.5)) / 0.5) * FT;
}
/** Specific head of flow at critical depth in a round pipe, as a share of its width. `v` is flow over area and root width, feet. */
function critical(v: number, D: number): number {
  // Q² / g = A³ / T, solved for the depth by halving.
  const q = v * ((Math.PI * D * D) / 4) * Math.sqrt(D);
  let a = 1e-4, b = 2 * Math.PI - 1e-4;
  const at = (t: number) => ({ area: ((D * D) / 8) * (t - Math.sin(t)), top: D * Math.sin(t / 2), deep: (D / 2) * (1 - Math.cos(t / 2)) });
  for (let k = 0; k < 40; k++) {
    const m = (a + b) / 2, { area, top } = at(m);
    if ((q * q) / 32.174 > area ** 3 / Math.max(1e-6, top)) a = m;
    else b = m;
  }
  const { area, deep } = at(a);
  return (deep + (q / area) ** 2 / (2 * 32.174)) / D;
}

/** Flow a pipe takes with water standing `head` m above its bottom, m³/s. */
export function through(head: number, inches: number, slope = 0.03): number {
  if (inches <= 0 || head <= 0) return 0;
  let a = 0, b = 1;
  while (headFor(b, inches, slope) < head) b *= 2;
  for (let k = 0; k < 40; k++) {
    const m = (a + b) / 2;
    if (headFor(m, inches, slope) < head) a = m;
    else b = m;
  }
  return a;
}

/** Flow over a road, m³/s: `dip` holds how far each `step` metres of it stands above its lowest point. */
export function overRoad(dip: number[], step: number, deep: number): number {
  return dip.reduce((sum, up) => sum + 1.66 * step * Math.max(0, deep - up) ** 1.5, 0); // US customary 3.0, broad crest
}
