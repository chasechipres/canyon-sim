// The small forms of the ground and the trees, for the site and the Claude page (scripts/small_map.ts makes them). Both are
// a list of yes-or-no choices squeezed by how likely each was in the same kind of place before: a range coder, as in 7-Zip.
// One function walks the choices for both ways. Going in, `bit` is told the choice; coming out, it says what it was.
import type { TileGround, TileTrees } from "./tiles.ts";

/** How likely a no is, for each kind of place, out of 32768: a quick guess and a slow one, averaged. */
export class Odds {
  readonly quick: Uint16Array;
  readonly slow: Uint16Array;
  constructor(n: number) {
    this.quick = new Uint16Array(n).fill(16384);
    this.slow = new Uint16Array(n).fill(16384);
  }
  no(i: number): number {
    return (this.quick[i] + this.slow[i]) >>> 1;
  }
  learn(i: number, v: number) {
    if (v) {
      this.quick[i] -= (this.quick[i] - 31) >> 4;
      this.slow[i] -= (this.slow[i] - 127) >> 7;
    } else {
      this.quick[i] += (32737 - this.quick[i]) >> 4;
      this.slow[i] += (32641 - this.slow[i]) >> 7;
    }
  }
}
export interface Coder {
  readonly writing: boolean;
  bit(o: Odds, i: number, v: number): number;
  /** An even chance. */
  even(v: number): number;
}

export class Reader implements Coder {
  readonly writing = false;
  private range = 0xffffffff;
  private code = 0;
  private at = 1;
  private readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
    for (let i = 0; i < 4; i++) this.code = ((this.code << 8) | b[this.at++]) >>> 0;
  }
  private more() {
    while (this.range < 0x1000000) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.b[this.at++]) >>> 0;
    }
  }
  bit(o: Odds, i: number): number {
    const no = (this.range >>> 15) * o.no(i), v = this.code < no ? 0 : 1;
    if (v) {
      this.code -= no;
      this.range -= no;
    } else this.range = no;
    o.learn(i, v);
    this.more();
    return v;
  }
  even(): number {
    this.range >>>= 1;
    const v = this.code < this.range ? 0 : 1;
    if (v) this.code -= this.range;
    this.more();
    return v;
  }
}

// ---- The ground: a wavelet transform (Cohen, Daubechies and Feauveau's 9/7, as in JPEG 2000), rounded.

/** How often the grid is halved. */
const HALVES = 6;
const A = -1.586134342059924, B = -0.052980118572961, G = 0.882911075530934, D = 0.443506852043971, K = 1.230174104914001 / Math.SQRT2;
const sizes = (w: number) => {
  const s = [w];
  for (let l = 0; l < HALVES; l++) s.push((s[l] + 1) >> 1);
  return s;
};

/** Add k times both neighbours to every second row of an n x n square, or of its columns. */
function lift(a: Float32Array, n: number, k: number, odd: number, across: boolean) {
  if (across) {
    for (let r = 0, o = 0; r < n; r++, o += n) for (let c = odd; c < n; c += 2) a[o + c] += k * (a[o + (c ? c - 1 : 1)] + a[o + (c < n - 1 ? c + 1 : n - 2)]);
  } else {
    for (let r = odd; r < n; r += 2) {
      const o = r * n, u = (r ? r - 1 : 1) * n, d = (r < n - 1 ? r + 1 : n - 2) * n;
      for (let c = 0; c < n; c++) a[o + c] += k * (a[u + c] + a[d + c]);
    }
  }
}

/** Heights to waves, in place: the coarse shape ends up in the corner, ever finer waves around it. */
export function toWaves(h: Float32Array, w: number) {
  for (const n of sizes(w).slice(0, HALVES)) {
    const a = new Float32Array(n * n), half = (n + 1) >> 1;
    for (let r = 0; r < n; r++) a.set(h.subarray(r * w, r * w + n), r * n);
    for (const across of [true, false]) [[A, 1], [B, 0], [G, 1], [D, 0]].forEach(([k, odd]) => lift(a, n, k, odd, across));
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) h[(r & 1 ? half + (r >> 1) : r >> 1) * w + (c & 1 ? half + (c >> 1) : c >> 1)] = a[r * n + c] * (r & 1 ? K : 1 / K) * (c & 1 ? K : 1 / K);
  }
}
/** And back. */
export function fromWaves(h: Float32Array, w: number) {
  for (const n of sizes(w).slice(0, HALVES).reverse()) {
    const a = new Float32Array(n * n), half = (n + 1) >> 1, ee = K * K, oo = 1 / ee;
    for (let r = 0, k = 0; r < n; r++) {
      const from = (r & 1 ? half + (r >> 1) : r >> 1) * w, even = r & 1 ? 1 : ee, odd = r & 1 ? oo : 1;
      for (let c = 0; c < n; c++, k++) a[k] = c & 1 ? h[from + half + (c >> 1)] * odd : h[from + (c >> 1)] * even;
    }
    for (const across of [false, true]) [[D, 0], [G, 1], [B, 0], [A, 1]].forEach(([k, odd]) => lift(a, n, -k, odd, across));
    for (let r = 0; r < n; r++) h.set(a.subarray(r * n, r * n + n), r * w);
  }
}

/** Sizes counted one by one; bigger ones are rare. */
const ONES = 14, PLACES = 12;
/** What kind of place it is, by how big the waves around it are. */
const BUSY = Uint8Array.from({ length: 256 }, (_, s) => (s < 3 ? s : [4, 6, 9, 13, 20, 32, 56, 110, 255].findIndex((v) => s <= v) + 3));

/** Every wave of a w x w grid, coarse to fine. */
export function walkWaves(q: Int32Array, w: number, by: Coder) {
  const s = sizes(w), near = new Uint8Array(w * w), odds = new Odds((HALVES + 1) * 3 * PLACES * ONES), big = new Odds(3 * 32);
  const band = (top: number, bottom: number, left: number, right: number, set: number, way: number, up: number, side: number) => {
    for (let r = top; r < bottom; r++) for (let c = left; c < right; c++) {
      const i = r * w + c, first = r === top, edge = c === left, west = edge ? 0 : near[i - 1];
      const around = 2 * west + (c > left + 1 ? near[i - 2] : west) + (first ? 0 : 2 * near[i - w] + (edge ? 0 : near[i - w - 1]) + (c < right - 1 ? near[i - w + 1] : 0)) + (up < 0 ? 0 : near[(up + ((r - top) >> 1)) * w + side + ((c - left) >> 1)]);
      const at = ((set * 3 + way) * PLACES + BUSY[around > 255 ? 255 : around]) * ONES, is = q[i], size = is < 0 ? -is : is;
      let m = 0;
      while (m < ONES && by.bit(odds, at + m, m < size ? 1 : 0)) m++;
      if (m === ONES) {
        const rest = size - ONES + 1, more = 31 - Math.clz32(rest);
        let n = 0, v = 1;
        while (by.bit(big, way * 32 + n, n < more ? 1 : 0)) n++;
        for (let k = n - 1; k >= 0; k--) v = 2 * v + by.even((rest >> k) & 1);
        m = v + ONES - 1;
      }
      q[i] = m && by.even(is < 0 ? 1 : 0) ? -m : m;
      near[i] = m > 60 ? 60 : m;
    }
  };
  band(0, s[HALVES], 0, s[HALVES], HALVES, 0, -1, 0);
  for (let l = HALVES - 1; l >= 0; l--) {
    const n = s[l], k = s[l + 1], up = l < HALVES - 1 ? s[l + 2] : -1;
    band(0, k, k, n, l, 0, up < 0 ? -1 : 0, up);
    band(k, n, 0, k, l, 1, up, 0);
    band(k, n, k, n, l, 2, up, up);
  }
}

/** u16 numbers along a side, u16 rounding step in 0.1 mm, i16 height it's measured from in m, then the waves. */
export function decodeWaves(b: Uint8Array): TileGround {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), w = v.getUint16(0, true), step = v.getUint16(2, true) / 1e4, mean = v.getInt16(4, true), q = new Int32Array(w * w);
  walkWaves(q, w, new Reader(b.subarray(6)));
  const height = Float32Array.from(q, (n) => n * step);
  fromWaves(height, w);
  for (let i = 0; i < height.length; i++) height[i] += mean;
  return { px: w - 3, height };
}

// ---- The trees: where each stands, square within square, then what it's like beside the tree before it.

/** Trees stand on the lidar's half-metre grid. */
const GRID = 0.5;
/** Ground under a tree is kept to this, m, and its colour to this many of 256. */
const SOIL = 0.1, SHADE = 4;
/** What walkTrees goes through, in the order it does. Positions in half metres from the smaller square's north-west corner. */
export interface TreeList {
  parts: Uint32Array;
  x: Uint16Array;
  y: Uint16Array;
  /** In steps of SOIL, 0.15 m, 0.05 m and SHADE. */
  ground: Int32Array;
  height: Uint8Array;
  radius: Uint8Array;
  kind: Uint8Array;
  rgb: Int16Array;
}

/** A whole number near 0: how many digits it has, then the digits, the first by its odds. */
function number(by: Coder, o: Odds, at: number, v: number): number {
  const size = v < 0 ? -v : v, digits = 32 - Math.clz32(size);
  let n = 0;
  while (n < 17 && by.bit(o, at + n, n < digits ? 1 : 0)) n++;
  if (!n) return 0;
  let m = 1;
  if (n > 1) m = 2 + by.bit(o, at + 18 + n, (size >> (n - 2)) & 1);
  for (let k = n - 3; k >= 0; k--) m = 2 * m + by.even((size >> k) & 1);
  return by.bit(o, at + 36, v < 0 ? 1 : 0) ? -m : m;
}
const NUMBER = 37;

/** Crown width as scripts/lidar.py works it out, from the nearest other tree: it seldom has to be written down. */
function crowns(t: TreeList, from: number, n: number, out: Uint8Array) {
  const C = 8, W = 95, cells = Array.from({ length: W * W }, (): number[] => []);
  for (let i = from; i < from + n; i++) cells[((t.y[i] / C) | 0) * W + ((t.x[i] / C) | 0)].push(i);
  for (let i = from; i < from + n; i++) {
    const h = 0.15 * t.height[i], most = t.kind[i] === 1 ? 0.6 + 0.15 * h : 0.9 + 0.22 * h, cx = (t.x[i] / C) | 0, cy = (t.y[i] / C) | 0, reach = most / 0.62 / GRID;
    let best = reach * reach;
    for (let ring = 0; ring * C - C < Math.sqrt(best); ring++) {
      for (let r = Math.max(0, cy - ring); r <= Math.min(W - 1, cy + ring); r++) for (let c = Math.max(0, cx - ring); c <= Math.min(W - 1, cx + ring); c++) {
        if (Math.max(Math.abs(r - cy), Math.abs(c - cx)) !== ring) continue;
        for (const j of cells[r * W + c]) if (j !== i) best = Math.min(best, (t.x[i] - t.x[j]) ** 2 + (t.y[i] - t.y[j]) ** 2);
      }
    }
    out[i] = Math.round(Math.max(0.7, Math.min(most, 0.62 * GRID * Math.sqrt(best))) / 0.05);
  }
}

export function walkTrees(t: TreeList, by: Coder) {
  const counts = new Odds(NUMBER), where = new Odds(11 * 4 * 16), kinds = new Odds(16 * 4), heights = new Odds(4 * 8 * NUMBER), soils = new Odds(NUMBER * 4), shades = new Odds(3 * 3 * NUMBER), widths = new Odds(NUMBER);
  let from = 0;
  for (let p = 0; p < 16; p++) {
    const n = (t.parts[p] = number(by, counts, 0, t.parts[p]));
    if (!n) continue;
    // Which quarters have trees, down to single half metres. The list has them in this order.
    let at = from;
    const quarter = (x: number, y: number, depth: number, end: number, alone: number) => {
      // Going in, the trees from `at` to `end` are the ones in this square.
      if (depth === 10) {
        t.x[at] = x;
        t.y[at] = y;
        at++;
        return;
      }
      const half = 512 >> depth, stops = [end, end, end, end];
      let have = 0, left = 0;
      for (let k = 0, i = at; k < 4; k++) {
        while (by.writing && i < end && (t.x[i] >= x + half ? 1 : 0) + (t.y[i] >= y + half ? 2 : 0) === k) i++;
        const some = i > (k ? stops[k - 1] : at) ? 1 : 0;
        stops[k] = i;
        // If the first three are empty, the last isn't.
        const v = k === 3 && !have ? 1 : by.bit(where, ((depth * 4 + alone) * 16) + (1 << k) + have, some);
        have |= v << k;
        left += v;
      }
      for (let k = 0; k < 4; k++) if ((have >> k) & 1) quarter(x + (k & 1 ? half : 0), y + (k & 2 ? half : 0), depth + 1, stops[k], left === 1 ? 1 : left === 2 ? 2 : 3);
    };
    quarter(0, 0, 0, from + n, 0);

    const N = t.kind.length;
    let east = 0, south = 0, wasKind = 0;
    for (let i = from; i < from + n; i++) {
      // The nearest of the trees just before it.
      let j = -1, best = 1e9;
      for (let k = i - 1; k >= from && k > i - 14; k--) {
        const d = (t.x[i] - t.x[k]) ** 2 + (t.y[i] - t.y[k]) ** 2;
        if (d < best) {
          best = d;
          j = k;
        }
      }
      const near = j < 0 ? 0 : t.kind[j], kc = (near * 4 + wasKind) * 4, high = by.bit(kinds, kc, t.kind[i] >> 1), kind = (t.kind[i] = 2 * high + by.bit(kinds, kc + 1 + high, t.kind[i] & 1));
      wasKind = kind;
      const h = j < 0 ? 30 : t.height[j], steady = i > from + 1 ? (h + t.height[i - 1]) >> 1 : h;
      t.height[i] = steady + number(by, heights, (kind * 8 + Math.min(7, steady >> 3)) * NUMBER, t.height[i] - steady);
      // The slope so far says how much higher it stands.
      const dx = j < 0 ? 0 : t.x[i] - t.x[j], dy = j < 0 ? 0 : t.y[i] - t.y[j], guess = j < 0 ? (from ? t.ground[from - 1] : 0) : t.ground[j] + Math.round(east * dx + south * dy);
      const miss = number(by, soils, best < 60 ? 0 : best < 300 ? NUMBER : best < 3000 ? 2 * NUMBER : 3 * NUMBER, t.ground[i] - guess);
      t.ground[i] = guess + miss;
      if (j >= 0) {
        const f = (0.35 * miss) / (best + 8);
        east += f * dx;
        south += f * dy;
      }
      // Green, then how much redder and bluer it is than that.
      let was = 0;
      for (const [c, b] of [[0, 1], [1, 0], [2, 2]]) {
        const v = t.rgb[b * N + i] - (c ? t.rgb[N + i] : 0), old = j < 0 ? (c ? 0 : 20) : t.rgb[b * N + j] - (c ? t.rgb[N + j] : 0), before = j < 0 || i === from + 1 ? old : t.rgb[b * N + i - 1] - (c ? t.rgb[N + i - 1] : 0), base = (2 * old + before + 1) >> 2 === old ? old : Math.round((old + before) / 2);
        const d = number(by, shades, (c * 3 + was) * NUMBER, v - base);
        was = Math.min(2, Math.abs(d) >> 1);
        t.rgb[b * N + i] = base + d + (c ? t.rgb[N + i] : 0);
      }
    }
    const wide = t.radius.slice();
    crowns(t, from, n, wide);
    for (let i = from; i < from + n; i++) t.radius[i] = wide[i] + number(by, widths, 0, t.radius[i] - wide[i]);
    from += n;
  }
}

/** u32 trees in the file, then the walk. Comes out as decodeTrees gives them: tallest first in each smaller square. */
export function decodeTreeList(b: Uint8Array, base: number, side: number): TileTrees {
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true), t: TreeList = emptyList(n), part = side / 4;
  walkTrees(t, new Reader(b.subarray(4)));
  const order = Uint32Array.from({ length: n }, (_, i) => i), out: TileTrees = {
    count: n, parts: t.parts, x: new Float32Array(n), y: new Float32Array(n), ground: new Float32Array(n), height: new Float32Array(n), radius: new Float32Array(n), kind: new Uint8Array(n), rgb: new Uint8Array(3 * n),
  };
  for (let p = 0, from = 0; p < 16; from += t.parts[p++]) {
    order.subarray(from, from + t.parts[p]).sort((a, b) => t.height[b] - t.height[a] || a - b);
    for (let i = from; i < from + t.parts[p]; i++) {
      const j = order[i];
      out.x[i] = (p & 3) * part + (t.x[j] + 0.5) * GRID;
      out.y[i] = side - (p >> 2) * part - (t.y[j] + 0.5) * GRID;
      out.ground[i] = base + t.ground[j] * SOIL;
      out.height[i] = t.height[j] * 0.15;
      out.radius[i] = t.radius[j] * 0.05;
      out.kind[i] = t.kind[j];
      for (let c = 0; c < 3; c++) out.rgb[c * n + i] = Math.min(255, t.rgb[c * n + j] * SHADE);
    }
  }
  return out;
}
export const emptyList = (n: number): TreeList => ({ parts: new Uint32Array(16), x: new Uint16Array(n), y: new Uint16Array(n), ground: new Int32Array(n), height: new Uint8Array(n), radius: new Uint8Array(n), kind: new Uint8Array(n), rgb: new Int16Array(3 * n) });

/** Trees as the map's own files have them, in the order and the steps walkTrees wants. */
export function treeList(t: TileTrees, base: number, side: number): TreeList {
  const n = t.count, out = emptyList(n), part = side / 4;
  out.parts.set(t.parts);
  const px = new Uint16Array(n), py = new Uint16Array(n), key = new Float64Array(n);
  const spread = (v: number) => {
    let k = 0;
    for (let b = 9; b >= 0; b--) k = k * 4 + ((v >> b) & 1);
    return k;
  };
  for (let p = 0, from = 0; p < 16; from += t.parts[p++]) {
    for (let i = from; i < from + t.parts[p]; i++) {
      px[i] = Math.floor((t.x[i] - (p & 3) * part) / GRID);
      py[i] = Math.floor((side - (p >> 2) * part - t.y[i]) / GRID);
      key[i] = spread(px[i]) + 2 * spread(py[i]);
    }
    const order = Uint32Array.from({ length: t.parts[p] }, (_, i) => from + i).sort((a, b) => key[a] - key[b]);
    order.forEach((j, k) => {
      const i = from + k;
      if (k && key[j] === key[order[k - 1]]) throw new Error("two trees in one spot");
      out.x[i] = px[j];
      out.y[i] = py[j];
      out.ground[i] = Math.round((t.ground[j] - base) / SOIL);
      out.height[i] = Math.round(t.height[j] / 0.15);
      out.radius[i] = Math.round(t.radius[j] / 0.05);
      out.kind[i] = t.kind[j];
      for (let c = 0; c < 3; c++) out.rgb[c * n + i] = Math.round(t.rgb[c * n + j] / SHADE);
    });
  }
  return out;
}
