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

/** One square of what the fire runs on, row 0 in the north. */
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
  const elev = new Float32Array(N), layer = (k: number) => b.subarray(k * N, (k + 1) * N), real = (k: number, f: number) => Float32Array.from(layer(k), (v) => v * f);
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
