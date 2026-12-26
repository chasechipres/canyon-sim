// Where each creek's bed runs and how deep and wide water gets in it, for drawing (data/creeks.bin, made by scripts/wet_roads.ts).

import type { Drains } from "./drains.ts";

/** Creeks fed by at least this many 10 m cells (10 ha) are drawn. */
export const DRAWN_CELLS = 1000;

export interface Bed {
  /** Cell of the whole map, from the north-west corner, row by row. */
  cell: number;
  /** The bed from the cell's middle, m east and north, and its height, m. */
  x: number;
  y: number;
  z: number;
  /** Depth of water, m, at a twentieth of `flow` and at `flow`, and how far from the bed it spreads then, m. */
  low: number;
  high: number;
  reach: number;
  /** Twice the flood the USGS expects once in 100 years here, m³/s. */
  flow: number;
}

// Column by column, so it packs small. Heights are in steps of 2 cm.
const Z = 0.02, FLOW = 200;
export function packBeds(b: Bed[], base: number): Uint8Array {
  const n = b.length, out = new Uint8Array(4 + n * 12), v = new DataView(out.buffer), byte = (x: number) => Math.min(255, Math.max(0, Math.round(x))), signed = (x: number) => Math.min(127, Math.max(-127, Math.round(x)));
  v.setUint32(0, n, true);
  b.forEach((p, k) => {
    v.setUint32(4 + 4 * k, p.cell - (b[k - 1]?.cell ?? 0), true);
    v.setUint16(4 + 4 * n + 2 * k, Math.round((p.z - base) / Z), true);
    v.setUint16(4 + 6 * n + 2 * k, Math.min(65535, Math.round(p.flow * FLOW)), true);
    out[4 + 8 * n + k] = signed(p.x * 6) + 128;
    out[4 + 9 * n + k] = signed(p.y * 6) + 128;
    out[4 + 10 * n + k] = (byte(p.low * 20) & 15) | (byte(Math.min(15, (p.high - p.low) * 5)) << 4);
    out[4 + 11 * n + k] = byte(p.reach * 4);
  });
  return out;
}
/** `mine` picks the cells wanted, so the rest aren't kept. */
export function readBeds(raw: Uint8Array, base: number, mine: (cell: number) => boolean = () => true): Bed[] {
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), n = v.getUint32(0, true);
  const out: Bed[] = [];
  for (let k = 0, cell = 0; k < n; k++) {
    cell += v.getUint32(4 + 4 * k, true);
    if (!mine(cell)) continue;
    const deep = raw[4 + 10 * n + k], low = Math.max(0.03, (deep & 15) / 20);
    out.push({
      cell,
      z: base + v.getUint16(4 + 4 * n + 2 * k, true) * Z,
      flow: v.getUint16(4 + 6 * n + 2 * k, true) / FLOW,
      x: (raw[4 + 8 * n + k] - 128) / 6,
      y: (raw[4 + 9 * n + k] - 128) / 6,
      low,
      high: low + Math.max(0.5, deep >> 4) / 5,
      reach: raw[4 + 11 * n + k] / 4,
    });
  }
  return out;
}

/** The creeks of a window as lines to draw: one point for each cell, each joined to the next one down. Metres are the map's own. */
export interface Lines {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  low: Float32Array;
  high: Float32Array;
  reach: Float32Array;
  full: Float32Array;
  /** The next point down, or -1, and the way to the last one, m. */
  next: Int32Array;
  along: Float32Array;
  /** Place of each point in the drains' list. */
  place: Int32Array;
}
/** `where` is the window's west and north edges, m, and its first column and row on the whole map, `wide` cells across. */
export function linesIn(beds: Bed[], wide: number, where: { west: number; north: number; col: number; row: number }, d: Drains): Lines {
  const mine: { b: Bed; q: number; c: number; r: number }[] = [];
  for (const b of beds) {
    const c = (b.cell % wide) - where.col, r = Math.floor(b.cell / wide) - where.row;
    if (c >= 0 && r >= 0 && c < d.cols && r < d.rows) mine.push({ b, q: d.at[r * d.cols + c], c, r });
  }
  mine.sort((a, b) => a.q - b.q); // upstream first
  const n = mine.length, number = new Map(mine.map((m, k) => [m.q, k])), of = (f: (m: (typeof mine)[number]) => number) => Float32Array.from(mine, f);
  const out: Lines = {
    x: of(({ b, c }) => where.west + (c + 0.5) * d.size + b.x),
    y: of(({ b, r }) => where.north - (r + 0.5) * d.size + b.y),
    z: of(({ b }) => b.z),
    low: of(({ b }) => b.low),
    high: of(({ b }) => b.high),
    reach: of(({ b }) => b.reach),
    full: of(({ b }) => b.flow),
    next: Int32Array.from(mine, ({ q }) => number.get(d.down[q]) ?? -1),
    along: new Float32Array(n),
    place: Int32Array.from(mine, ({ q }) => q),
  };
  for (let k = n - 1; k >= 0; k--) {
    const to = out.next[k];
    if (to >= 0) out.along[k] = out.along[to] + Math.hypot(out.x[to] - out.x[k], out.y[to] - out.y[k]);
  }
  return out;
}
