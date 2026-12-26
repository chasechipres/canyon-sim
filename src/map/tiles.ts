// Unpacks the map's tiles. scripts/tiles.py and scripts/lidar.py write them and describe the formats. No browser needed.

/** Heights at the corners of a square grid, metres above sea level, with one extra row all round for slopes. */
export interface TileGround {
  /** Steps along one side; there are px + 1 corners, and px + 3 numbers a row. */
  px: number;
  height: Float32Array;
}

export function decodeGround(b: Uint8Array): TileGround {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), w = v.getUint16(0, true), step = v.getUint16(2, true) / 1e4, low = v.getInt32(4, true), N = w * w;
  if (b.byteLength !== 8 + 2 * N) throw new Error("a ground tile is cut short");
  const q = new Int32Array(N), height = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const z = b[8 + i] | (b[8 + N + i] << 8), e = z & 1 ? -((z + 1) >> 1) : z >> 1;
    const left = i % w ? q[i - 1] : 0, up = i >= w ? q[i - w] : 0;
    q[i] = e + (i % w && i >= w ? left + up - q[i - w - 1] : left + up);
    height[i] = (q[i] + low) * step;
  }
  return { px: w - 3, height };
}

/** Slope at every corner, for lighting finer than the mesh: x and z of the surface direction, 0..255. */
export function tileNormals(g: TileGround, side: number): Uint8Array {
  const m = g.px + 1, w = g.px + 3, d = 2 * (side / g.px), out = new Uint8Array(2 * m * m), h = g.height;
  for (let r = 0, k = 0; r < m; r++) {
    for (let c = 0; c < m; c++, k += 2) {
      const i = (r + 1) * w + c + 1, gx = (h[i + 1] - h[i - 1]) / d, gz = (h[i + w] - h[i - w]) / d, len = Math.sqrt(gx * gx + gz * gz + 1);
      out[k] = Math.round((0.5 - (0.5 * gx) / len) * 255);
      out[k + 1] = Math.round((0.5 - (0.5 * gz) / len) * 255);
    }
  }
  return out;
}

/** Corners along one side of a tile's relief. */
export const RELIEF = 65;
/** How far off a tile of ground starts to be drawn, in its own sides, about (Terrain.reach). At twice that the next bigger one takes over. */
export const FROM = 1.5;
/** How much the land bends, for shading it from afar: ridges are above the middle, hollows below. It's measured across a share
 * of the view, so for each tile at the nearest and the furthest it's drawn from. In red and green across about a hundredth of
 * the way there; in blue and alpha with a wider look added. Worked out once here, not again for every picture. */
export function tileRelief(px: number, normals: Uint8Array): Uint8Array {
  const m = px + 1, w = m + 1, out = new Uint8Array(4 * RELIEF * RELIEF);
  // Running totals, for the average over any square in four steps.
  const total = (side: number) => {
    const s = new Int32Array(w * w);
    for (let r = 0, k = side; r < m; r++) for (let c = 1, row = 0; c < w; c++, k += 2) s[(r + 1) * w + c] = s[r * w + c] + (row += normals[k]);
    return s;
  };
  const east = total(0), south = total(1);
  const mean = (s: Int32Array, x: number, y: number, half: number) => {
    const a = Math.max(0, (x - half + 0.5) | 0), b = Math.min(m, (x + half + 1.5) | 0), c = Math.max(0, (y - half + 0.5) | 0) * w, d = Math.min(m, (y + half + 1.5) | 0) * w;
    return (s[d + b] - s[c + b] - s[d + a] + s[c + a]) / ((b - a) * (d - c)); // the rows are counted in numbers, w to a row
  };
  const by = (4 * w) / 255; // back to slopes from -1 to 1
  const bend = (x: number, y: number, wide: number) => {
    const e = Math.min(px, x + wide), v = Math.max(0, x - wide), s = Math.min(px, y + wide), n = Math.max(0, y - wide), half = 0.45 * wide;
    return by * wide * ((mean(east, e, y, half) - mean(east, v, y, half)) / (e - v) + (mean(south, x, s, half) - mean(south, x, n, half)) / (s - n));
  };
  for (let r = 0, k = 0; r < RELIEF; r++) for (let c = 0; c < RELIEF; c++, k += 4) for (let far = 0; far < 2; far++) {
    const x = (c * px) / (RELIEF - 1), y = (r * px) / (RELIEF - 1), wide = 0.011 * FROM * (far + 1) * px, fine = bend(x, y, wide);
    out[k + far] = Math.max(0, Math.min(255, 128 + 127.5 * fine));
    out[k + far + 2] = Math.max(0, Math.min(255, 128 + 127.5 * (fine + 0.8 * bend(x, y, 3.64 * wide))));
  }
  return out;
}

/** What a tree is, as scripts/lidar.py writes it. */
export const OAK = 0, EVERGREEN = 1, ASPEN = 2, MAPLE = 3;

/** Trees of one file, sorted into 16 smaller squares, tallest first in each. */
export interface TileTrees {
  count: number;
  /** Trees in each smaller square, row by row from the north-west. */
  parts: Uint32Array;
  /** Metres from the file's south-west corner, and the ground there above sea level. */
  x: Float32Array;
  y: Float32Array;
  ground: Float32Array;
  height: Float32Array;
  radius: Float32Array;
  /** OAK, EVERGREEN, ASPEN or MAPLE. */
  kind: Uint8Array;
  /** Colour of the sunlit crown in the photo: all reds, then greens, then blues. */
  rgb: Uint8Array;
}

export function decodeTrees(b: Uint8Array, base: number): TileTrees {
  const a = b.byteOffset % 4 ? b.slice() : b, parts = new Uint32Array(a.buffer, a.byteOffset, 16).slice(), n = parts.reduce((s, v) => s + v, 0);
  if (a.byteLength !== 64 + 12 * n) throw new Error("a tree file is cut short");
  const u16 = (skip: number, f: number, add = 0) => Float32Array.from(new Uint16Array(a.buffer, a.byteOffset + 64 + skip * n, n), (v) => v * f + add);
  const u8 = (skip: number, f: number) => Float32Array.from(a.subarray(64 + skip * n, 64 + (skip + 1) * n), (v) => v * f);
  return {
    count: n, parts, x: u16(0, 0.025), y: u16(2, 0.025), ground: u16(4, 0.025, base), height: u8(6, 0.15), radius: u8(7, 0.05),
    kind: a.slice(64 + 8 * n, 64 + 9 * n), rgb: a.slice(64 + 9 * n, 64 + 12 * n),
  };
}

/** One square of what grows there (files in fire/, made when the app simulated wildfires), row 0 in the north. */
export interface FireSquare {
  elev: Float32Array;
  fuel: Uint8Array;
  tallCover: Uint8Array;
  tallHeight: Float32Array;
  canopyBase: Float32Array;
  canopyDensity: Float32Array;
}

export function decodeFire(b: Uint8Array, base: number, step: number): FireSquare {
  const N = b.byteLength / 8, n = Math.sqrt(N);
  if (n % 1) throw new Error("a fire square is cut short");
  const elev = new Float32Array(N), layer = (k: number) => b.subarray(k * N, (k + 1) * N), real = (k: number, f: number) => {
    const from = layer(k), out = new Float32Array(N);
    for (let i = 0; i < N; i++) out[i] = from[i] * f;
    return out;
  };
  for (let i = 0, v = 0; i < N; i++) {
    const z = b[i] | (b[N + i] << 8), e = z & 1 ? -((z + 1) >> 1) : z >> 1;
    v = i % n ? v + e : e;
    elev[i] = base + v * step;
  }
  return { elev, fuel: layer(2).slice(), tallCover: layer(3).slice(), tallHeight: real(4, 0.1), canopyBase: real(5, 0.1), canopyDensity: real(6, 0.01) };
}

/** Undo gzip, in the browser, a worker or node. */
export async function unzip(b: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Response(b as BodyInit).body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/** A square of the world: its north-west corner and side, m. */
export interface Patch {
  left: number;
  top: number;
  side: number;
}
/** Whether any of it is within reach of a spot. */
export const reaches = (q: Patch, x: number, z: number, reach: number) => Math.hypot(Math.max(q.left - x, 0, x - q.left - q.side), Math.max(q.top - z, 0, z - q.top - q.side)) < reach;
