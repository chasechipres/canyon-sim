// Luck that repeats. Every random draw is worked out from the fire's seed and what the draw is for (this home, this
// cell, this minute), not taken from a shared stream. Two runs with the same seed and one thing changed then face the
// same gusts and embers, so the difference between them is that change and not the dice.

export const GUST = 1, TURN = 2, EMBER = 3, HOME = 4, TANK = 5, START = 6, GAP = 7;

/** A number from 0 up to 1. */
export function luck(seed: number, what: number, a = 0, b = 0, c = 0): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(what + 0x7f4a7c15, 0xc2b2ae35);
  for (const v of [a, b, c]) {
    h = Math.imul(h ^ (h >>> 15) ^ v, 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Two bell-curve numbers from two even ones (Box and Muller 1958). */
export function bell(u: number, v: number): [number, number] {
  const r = Math.sqrt(-2 * Math.log(Math.max(1e-12, 1 - u)));
  return [r * Math.cos(2 * Math.PI * v), r * Math.sin(2 * Math.PI * v)];
}
