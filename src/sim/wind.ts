// Wind over the canyon. Air speeds up over ridges, slows in hollows and bends around hills. For hills like these the
// disturbance is close to linear in the terrain, so it can be solved once with Fourier transforms (Jackson and Hunt
// 1975) and then reused for any wind speed and direction.
import { TEN_M_TO_20_FT } from "./weather.ts";

/** In-place radix-2 FFT of each of n rows of length n. */
function fft(re: Float64Array, im: Float64Array, n: number, inverse: boolean) {
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = (inverse ? 1 : -1) * Math.sin((2 * Math.PI * i) / n);
  }
  const a = new Float64Array(n), b = new Float64Array(n);
  const bits = Math.log2(n);
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) rev[i] = (rev[i >> 1] >> 1) | ((i & 1) << (bits - 1));
  for (let o = 0; o < n * n; o += n) {
    for (let i = 0; i < n; i++) {
      a[rev[i]] = re[o + i];
      b[rev[i]] = im[o + i];
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1, step = n / len;
      for (let s = 0; s < n; s += len) {
        for (let k = 0; k < half; k++) {
          const c = cos[k * step], d = sin[k * step];
          const p = s + k, r = p + half;
          const x = a[r] * c - b[r] * d, y = a[r] * d + b[r] * c;
          a[r] = a[p] - x;
          b[r] = b[p] - y;
          a[p] += x;
          b[p] += y;
        }
      }
    }
    const f = inverse ? 1 / n : 1;
    for (let i = 0; i < n; i++) {
      re[o + i] = a[i] * f;
      im[o + i] = b[i] * f;
    }
  }
}

function fft2(re: Float64Array, im: Float64Array, n: number, inverse: boolean) {
  fft(re, im, n, inverse);
  turn(re, n); // columns as rows: walking down a column of a big square is slow
  turn(im, n);
  fft(re, im, n, inverse);
  turn(re, n);
  turn(im, n);
}
/** Swap rows and columns, a small square at a time. */
function turn(a: Float64Array, n: number) {
  const B = Math.min(16, n);
  for (let R = 0; R < n; R += B) for (let C = R; C < n; C += B) {
    for (let r = R; r < R + B; r++) for (let c = Math.max(C, r + 1); c < C + B; c++) {
      const p = r * n + c, q = c * n + r, v = a[p];
      a[p] = a[q];
      a[q] = v;
    }
  }
}

// Near the ground, hills speed wind up about twice as much as frictionless flow would: 2h/L over a ridge of height h
// and half-width L (Taylor and Lee 1984, "Simple guidelines for estimating wind speed variations").
const NEAR_GROUND = 2;
const LEVEL_M = 12; // smooths out bumps smaller than the layer of air that drives a fire

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

type Solved = Record<"xx" | "xy" | "yy" | "gx" | "gy", Float32Array>;
const PARTS = ["xx", "xy", "yy", "gx", "gy"] as const;

export class TerrainWind {
  /** Cells of the coarser wind grid east to west and north to south, and how many fire cells each spans. */
  readonly m: number;
  readonly rows: number;
  readonly step: number;
  private readonly n: number;
  // The disturbance per unit wind: [u'; v'] = [xx xy; xy yy] [U; V]. x east, y north.
  private readonly xx: Float32Array;
  private readonly xy: Float32Array;
  private readonly yy: Float32Array;
  /** Slope of the smoothed ground, rise per metre east and north. */
  private readonly gx: Float32Array;
  private readonly gy: Float32Array;

  /** @param solved the answer, where it's known; `elev` isn't read then */
  constructor(elev: Float32Array, n: number, cell: number, step = 2, solved?: Solved) {
    if (n % step) throw new Error("wind grid must divide the fire grid evenly");
    const m = n / step, dx = cell * step;
    this.n = n;
    this.m = m;
    this.rows = solved ? solved.xx.length / m : m;
    this.step = step;
    if (solved) {
      ({ xx: this.xx, xy: this.xy, yy: this.yy, gx: this.gx, gy: this.gy } = solved);
      return;
    }
    if (elev.length !== n * n) throw new Error("the wind is solved on a square");
    const h = new Float64Array(m * m);
    let mean = 0;
    for (let r = 0; r < m; r++) {
      for (let c = 0; c < m; c++) {
        let s = 0;
        for (let a = 0; a < step; a++) for (let b = 0; b < step; b++) s += elev[(r * step + a) * n + c * step + b];
        h[r * m + c] = s / (step * step);
        mean += h[r * m + c];
      }
    }
    mean /= m * m;

    // Beyond the map, mirror the terrain and fade it to level ground, so the edges don't act like cliffs.
    let P = 1;
    while (P < 1.5 * m) P <<= 1; // at least a quarter of the map's width on every side
    const pad = (P - m) >> 1;
    const re = new Float64Array(P * P), im = new Float64Array(P * P);
    const mirror = (k: number) => {
      const q = ((k % (2 * m)) + 2 * m) % (2 * m);
      return q < m ? q : 2 * m - 1 - q;
    };
    const fade = (k: number) => 1 - smooth(0, pad, k < 0 ? -k : k >= m ? k - m + 1 : 0);
    for (let r = 0; r < P; r++) {
      for (let c = 0; c < P; c++) {
        const y = r - pad, x = c - pad;
        re[r * P + c] = (h[mirror(y) * m + mirror(x)] - mean) * fade(x) * fade(y);
      }
    }
    fft2(re, im, P, false);

    // Two real fields per inverse transform: one in the real part, one in the imaginary part.
    const long = new Float64Array(P * P), damp = new Float64Array(P * P);
    const wave = (c: number) => (2 * Math.PI * (c <= P / 2 ? c : c - P)) / (P * dx); // rows run south, so theirs is taken away
    for (let r = 0; r < P; r++) {
      for (let c = 0; c < P; c++) {
        if (c === P / 2 || r === P / 2) continue;
        long[r * P + c] = Math.hypot(wave(c), wave(r));
        damp[r * P + c] = Math.exp(-long[r * P + c] * LEVEL_M);
      }
    }
    /** `by` puts the first field's multiplier, p + iq, and the second's, s + it, together: p - t and q + s. */
    const pair = (by: (kx: number, ky: number, k: number, out: Float64Array) => void) => {
      const a = new Float64Array(P * P), b = new Float64Array(P * P), out = new Float64Array(2);
      for (let r = 0; r < P; r++) {
        const ky = -wave(r);
        for (let c = 0; c < P; c++) {
          const i = r * P + c;
          if (!long[i]) continue;
          by(wave(c), ky, long[i], out);
          const A = out[0] * damp[i], B = out[1] * damp[i];
          a[i] = re[i] * A - im[i] * B;
          b[i] = re[i] * B + im[i] * A;
        }
      }
      fft2(a, b, P, true);
      const first = new Float32Array(m * m), second = new Float32Array(m * m);
      for (let r = 0; r < m; r++) {
        for (let c = 0; c < m; c++) {
          first[r * m + c] = a[(r + pad) * P + c + pad];
          second[r * m + c] = b[(r + pad) * P + c + pad];
        }
      }
      return [first, second];
    };
    [this.xx, this.xy] = pair((kx, ky, k, out) => {
      out[0] = (NEAR_GROUND * kx * kx) / k;
      out[1] = (NEAR_GROUND * kx * ky) / k;
    });
    [this.yy] = pair((_, ky, k, out) => {
      out[0] = (NEAR_GROUND * ky * ky) / k;
    });
    [this.gx, this.gy] = pair((kx, ky, _, out) => {
      out[0] = -ky;
      out[1] = kx;
    });
  }

  /**
   * The wind over a bigger piece of ground that has this one in it. What's solved is kept as it is, so a fire burning there
   * doesn't notice. The rest is solved in squares as big as the first one, each with the new ground as near its middle as
   * the edges allow.
   * @param elev the bigger ground, n cells wide, with this one starting dc cells in and dr down
   * @param block the new ground comes in squares of this many cells
   * @param side cells along one side of what's solved at once
   */
  wider(elev: Float32Array, n: number, cell: number, dc: number, dr: number, block: number, side: number): TerrainWind {
    const { step } = this, m = n / step, rows = elev.length / n, N = m * (rows / step);
    const all = Object.fromEntries(PARTS.map((p) => [p, new Float32Array(N)])) as Solved;
    /** Copy w by h cells between fire grids, on their coarser wind grids. */
    const copy = (from: TerrainWind, c: number, r: number, w: number, h: number, toC: number, toR: number) => {
      for (const p of PARTS) for (let k = 0; k < h / step; k++) {
        const at = (r / step + k) * from.m + c / step;
        all[p].set(from[p].subarray(at, at + w / step), (toR / step + k) * m + toC / step);
      }
    };
    const pieces = new Map<string, { c: number; r: number; blocks: [number, number][] }>();
    const near = (at: number, most: number) => Math.min(most - side, Math.max(0, Math.round((at + (block - side) / 2) / block) * block));
    for (let r = 0; r < rows; r += block) for (let c = 0; c < n; c += block) {
      if (c >= dc && r >= dr && c < dc + this.n && r < dr + this.rows * step) continue;
      const pc = near(c, n), pr = near(r, rows), key = `${pc} ${pr}`, piece = pieces.get(key) ?? { c: pc, r: pr, blocks: [] };
      piece.blocks.push([c, r]);
      pieces.set(key, piece);
    }
    for (const { c, r, blocks } of pieces.values()) {
      const ground = new Float32Array(side * side);
      for (let k = 0; k < side; k++) ground.set(elev.subarray((r + k) * n + c, (r + k) * n + c + side), k * side);
      const solved = new TerrainWind(ground, side, cell, step);
      for (const [bc, br] of blocks) copy(solved, bc - c, br - r, block, block, bc, br);
    }
    copy(this, 0, 0, this.n, this.rows * step, dc, dr);
    return new TerrainWind(elev, n, cell, step, all);
  }

  /** Wind grid index for a fire cell. */
  index(i: number): number {
    const c = i % this.n, r = (i / this.n) | 0;
    return ((r / this.step) | 0) * this.m + ((c / this.step) | 0);
  }

  /**
   * Local wind at wind grid cell j, as [east, north], in the units of `speed`.
   * @param speed wind over open level ground, m/s
   * @param toward direction it blows toward, radians, 0 = east, counter-clockwise
   * @param solar sunshine on flat ground, W/m^2, for slope breezes. Leave out to skip them.
   * @param breezes how strong those are: 1 is normal
   */
  at(j: number, speed: number, toward: number, solar?: number, out: [number, number] = [0, 0], breezes = 1): [number, number] {
    const ex = Math.cos(toward), ey = Math.sin(toward);
    let u = ex + this.xx[j] * ex + this.xy[j] * ey;
    let v = ey + this.xy[j] * ex + this.yy[j] * ey;
    // The linear solution overshoots on steep ground: ease off beyond twice the open wind, and never quite calm.
    const f = Math.sqrt(u * u + v * v) || 1e-6;
    const eased = Math.max(0.25, f > 1 ? 1 + Math.tanh(f - 1) : f);
    // Air breaks away behind steep ridges and leaves a sheltered pocket (estimate: up to half the wind lost).
    const falling = -(this.gx[j] * ex + this.gy[j] * ey);
    const k = (speed * eased * (1 - 0.5 * smooth(0.25, 0.6, falling))) / f;
    u *= k;
    v *= k;
    if (solar !== undefined) {
      // Slope breezes: sun-warmed air creeps uphill by day, cool air drains down at night. Typical speeds, 3 to 8 mph
      // up and 2 to 5 mph down on steep slopes, are the usual fire weather guidance; a strong wind drowns them out.
      const g = Math.sqrt(this.gx[j] ** 2 + this.gy[j] ** 2);
      if (g > 0.02) {
        const breeze = (breezes * (solar > 40 ? 2.5 * Math.min(1, solar / 800) : -1.6) * Math.min(1, g / 0.4)) / (1 + (speed / 5) ** 2);
        u += (breeze * this.gx[j]) / g;
        v += (breeze * this.gy[j]) / g;
      }
    }
    out[0] = u;
    out[1] = v;
    return out;
  }

  /** The whole field, [east, north] interleaved, for drawing. */
  field(speed: number, toward: number, solar?: number): Float32Array {
    const out = new Float32Array(2 * this.m * this.rows);
    const w: [number, number] = [0, 0];
    for (let j = 0; j < this.m * this.rows; j++) {
      this.at(j, speed, toward, solar, w);
      out[2 * j] = w[0];
      out[2 * j + 1] = w[1];
    }
    return out;
  }
}

/** Direction the wind blows toward, as a map angle (0 = east, counter-clockwise), from the forecast's "from" bearing. */
export const towardAngle = (windFromDeg: number) => ((270 - windFromDeg) * Math.PI) / 180;

/**
 * Share of the 20 ft wind that reaches the flames (Albini and Baughman 1979, as in BehavePlus).
 * @param fuelDepthFt depth of the surface fuel, ft
 * @param cover cover by tall plants, 0..1
 * @param heightFt their height, ft
 */
export function windAtFlames(fuelDepthFt: number, cover: number, heightFt: number, crownRatio = 0.4): number {
  const fill = (cover * crownRatio) / 3;
  if (fill > 0.05 && heightFt >= 6) return 0.555 / (Math.sqrt(fill * heightFt) * Math.log((20 + 0.36 * heightFt) / (0.13 * heightFt)));
  const h = Math.max(0.1, fuelDepthFt);
  return Math.min(1, 1.83 / Math.log((20 + 0.36 * h) / (0.13 * h)));
}

export { TEN_M_TO_20_FT };
