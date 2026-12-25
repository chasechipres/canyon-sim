// Wind that differs from place to place: a coarse grid of winds over the map, such as a 3 km weather model gives. The
// terrain solver (wind.ts) then bends each one around the ground, as WindNinja does with the same kind of input
// (Wagenbrenner and others 2016).

/** Winds 10 m above ground at one moment. */
export interface WindField {
  cols: number;
  rows: number;
  /** Fire cell to grid position: grid column = a + b col + c row, grid row = d + e col + f row. */
  place: [number, number, number, number, number, number];
  /** m/s, one value per grid point. */
  speed: ArrayLike<number>;
  gust: ArrayLike<number>;
  /** Direction it blows from, degrees clockwise from north. */
  fromDeg: ArrayLike<number>;
}

/** Winds hour by hour, as plain data, so the page can hand them to a worker. */
export interface HourlyWinds {
  /** ms since 1970, in order. */
  times: number[];
  fields: WindField[];
}

/** The same winds for a bigger window, where the old one starts dc cells further east and dr further south. */
export function shiftWinds<W extends HourlyWinds | undefined>(w: W, dc: number, dr: number): W {
  return w && { ...w, fields: w.fields.map((f): WindField => {
    const [a, b, c, d, e, g] = f.place;
    return { ...f, place: [a - b * dc - c * dr, b, c, d - e * dc - g * dr, e, g] };
  }) };
}

/** The affine fit from map metres to grid positions, given where three corners of the map fall on the grid. */
export function placeOnGrid(n: number, toGrid: (col: number, row: number) => [number, number]): WindField["place"] {
  const o = toGrid(0, 0), e = toGrid(n - 1, 0), s = toGrid(0, n - 1), k = n - 1;
  return [o[0], (e[0] - o[0]) / k, (s[0] - o[0]) / k, o[1], (e[1] - o[1]) / k, (s[1] - o[1]) / k];
}

/**
 * Speed and direction over the map in blocks of `block` cells, for one share of the gust.
 * @returns [east, north] per block, m/s
 */
export function spreadOut(f: WindField, n: number, block: number, gustShare: number, turnDeg: number, scale: number, rows = n): Float32Array {
  const m = Math.ceil(n / block), down = Math.ceil(rows / block), out = new Float32Array(2 * m * down);
  const u = new Float64Array(f.cols * f.rows), v = new Float64Array(f.cols * f.rows);
  for (let p = 0; p < u.length; p++) {
    const s = (f.speed[p] + gustShare * Math.max(0, f.gust[p] - f.speed[p])) * scale, a = ((270 - f.fromDeg[p] - turnDeg) * Math.PI) / 180;
    u[p] = s * Math.cos(a);
    v[p] = s * Math.sin(a);
  }
  const [a, b, c, d, e, g] = f.place;
  for (let r = 0; r < down; r++) {
    for (let q = 0; q < m; q++) {
      const col = (q + 0.5) * block - 0.5, row = (r + 0.5) * block - 0.5;
      // Off the grid's edge, use the edge.
      const x = Math.min(f.cols - 1, Math.max(0, a + b * col + c * row)), y = Math.min(f.rows - 1, Math.max(0, d + e * col + g * row));
      const x0 = Math.min(f.cols - 2, Math.floor(x)), y0 = Math.min(f.rows - 2, Math.floor(y)), fx = x - x0, fy = y - y0, i = y0 * f.cols + x0;
      const mix = (w: Float64Array) => (w[i] * (1 - fx) + w[i + 1] * fx) * (1 - fy) + (w[i + f.cols] * (1 - fx) + w[i + f.cols + 1] * fx) * fy;
      out[2 * (r * m + q)] = mix(u);
      out[2 * (r * m + q) + 1] = mix(v);
    }
  }
  return out;
}

/** Winds between two hours, blended as arrows so a turning wind goes the short way round. */
export function between(a: WindField, b: WindField, share: number): WindField {
  const speed = new Float32Array(a.speed.length), gust = new Float32Array(speed.length), fromDeg = new Float32Array(speed.length);
  for (let p = 0; p < speed.length; p++) {
    const mix = (f: (x: number) => number) => a.speed[p] * f((a.fromDeg[p] * Math.PI) / 180) * (1 - share) + b.speed[p] * f((b.fromDeg[p] * Math.PI) / 180) * share;
    const x = mix(Math.sin), y = mix(Math.cos);
    speed[p] = Math.hypot(x, y);
    gust[p] = Math.max(speed[p], a.gust[p] * (1 - share) + b.gust[p] * share);
    fromDeg[p] = ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
  }
  return { ...a, speed, gust, fromDeg };
}

/** Winds at t seconds after `start`, from fields at known times (ms since 1970, in order). Null outside them, so the fire falls back on its one wind. */
export function windsOver(times: number[], fields: WindField[], start: number): (t: number) => WindField | null {
  return (t) => {
    const now = start + t * 1000, k = times.findIndex((x) => x >= now);
    if (k < 0 || now < times[0]) return null;
    return k === 0 ? fields[0] : between(fields[k - 1], fields[k], (now - times[k - 1]) / (times[k] - times[k - 1]));
  };
}
