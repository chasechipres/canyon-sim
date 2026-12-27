// Draws the picture that's up while the site loads: the height lines and ridges of the opening view, from the same map and the same spot as the
// real one, so the canyon fades in exactly under them. Run `npm run opening` after changing the map or the view (src/scene/opening.ts).
// It writes src/app/opening.svg, which vite.config.ts puts in the page.
import { writeFileSync } from "node:fs";
import type { Meta } from "../src/map/decode.ts";
import { readGround, readMeta } from "../src/map/readFiles.ts";
import { DOTS, OPENING, stamp } from "../src/scene/opening.ts";

const meta: Meta = readMeta(), S = meta.size_m, zero = meta.elev.min_m;
/** Height lines every so many metres: near, further back than MID, and further than FAR, where they stand much closer together from here. By eye. */
const STEP = 15, MID = 4500, FAR = 9000;
/** Rays across what DOTS measures, and how many dots a line may stray. By eye: finer than a big screen shows. */
const RAYS = 750, STRAY = 0.7;

interface Grid { w: number; h: number; step: number; west: number; north: number; at: Float32Array }
/** The ground of one level as one grid, smoothed over `soft` of its cells, so lines run calmly instead of round every bush. */
async function grid(level: number, from: "" | "far/", [west, south, east, north]: number[], step: number, soft: number): Promise<Grid> {
  const [ow, , , on] = from ? meta.far.whole : meta.whole, side = meta.ground.root_m / 2 ** level, w = Math.floor((east - west) / step), h = Math.floor((north - south) / step);
  const at = new Float32Array(w * h), tiles = new Map<string, Awaited<ReturnType<typeof readGround>>>();
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = west - ow + i * step, y = on - north + j * step, tx = Math.floor(x / side), ty = Math.floor(y / side), key = `${tx}-${ty}`;
    if (!tiles.has(key)) tiles.set(key, await readGround(level, tx, ty, from));
    const { px, height } = tiles.get(key)!, r = px + 3;
    at[j * w + i] = height[Math.round((y / side - ty) * px + 1) * r + Math.round((x / side - tx) * px + 1)] - zero;
  }
  const reach = Math.ceil(3 * soft), share = Array.from({ length: 2 * reach + 1 }, (_, k) => Math.exp(-0.5 * ((k - reach) / soft) ** 2)), all = share.reduce((a, b) => a + b);
  for (const [lines, long, line, one] of [[h, w, w, 1], [w, h, 1, w]]) for (let l = 0; l < lines; l++) {
    const row = Float32Array.from({ length: long }, (_, i) => at[l * line + i * one]);
    for (let i = 0; i < long; i++) at[l * line + i * one] = share.reduce((sum, s, k) => sum + s * row[Math.min(long - 1, Math.max(0, i + k - reach))], 0) / all;
  }
  return { w, h, step, west, north, at };
}
const grids = [await grid(3, "", meta.whole, 20, 1.6), await grid(1, "far/", meta.far.only[1], 40, 1), await grid(0, "far/", meta.far.whole, 80, 0.8)];
/** Metres above the lowest spot, east and north of the map's corner, or NaN off the map. */
function height(e: number, n: number): number {
  for (const g of grids) {
    const x = (e - g.west) / g.step, y = (g.north - n) / g.step, i = Math.floor(x), j = Math.floor(y), k = j * g.w + i, u = x - i, v = y - j;
    if (i < 0 || j < 0 || i >= g.w - 1 || j >= g.h - 1) continue;
    return (g.at[k] * (1 - u) + g.at[k + 1] * u) * (1 - v) + (g.at[k + g.w] * (1 - u) + g.at[k + g.w + 1] * u) * v;
  }
  return NaN;
}

type Dot = [number, number];
/** Join pieces of lines end to end. */
function joined(pieces: [Dot, Dot][]): Dot[][] {
  const key = (p: Dot) => `${p[0].toFixed(3)} ${p[1].toFixed(3)}`, ends = new Map<string, number[]>(), used = new Set<number>(), out: Dot[][] = [];
  pieces.forEach((p, k) => p.forEach((d) => ends.set(key(d), [...(ends.get(key(d)) ?? []), k])));
  const on = (line: Dot[]) => {
    for (;;) {
      const last = line.at(-1)!, k = ends.get(key(last))!.find((q) => !used.has(q));
      if (k === undefined) return line;
      used.add(k);
      line.push(key(pieces[k][0]) === key(last) ? pieces[k][1] : pieces[k][0]);
    }
  };
  pieces.forEach((p, k) => {
    if (used.has(k)) return;
    used.add(k);
    out.push(on(on([p[0], p[1]]).reverse()));
  });
  return out;
}
/** Leave out what hardly bends the line. */
function fewer(line: Dot[], stray: number): Dot[] {
  if (line.length < 3) return line;
  const [a, b] = [line[0], line.at(-1)!], dx = b[0] - a[0], dy = b[1] - a[1], long = Math.hypot(dx, dy);
  let most = 0, at = 0;
  line.forEach(([x, y], k) => {
    const off = long < 1e-6 ? Math.hypot(x - a[0], y - a[1]) : Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / long;
    if (off > most) [most, at] = [off, k];
  });
  return most <= stray ? [a, b] : [...fewer(line.slice(0, at + 1), stray).slice(0, -1), ...fewer(line.slice(at), stray)];
}
const long = (line: Dot[]) => line.reduce((sum, p, k) => sum + (k ? Math.hypot(p[0] - line[k - 1][0], p[1] - line[k - 1][1]) : 0), 0);
/** As a path, in whole dots from the middle of the picture. */
function path(lines: Dot[][]): string {
  return lines.map((line) => {
    let [x, y] = line[0].map(Math.round);
    const by = line.slice(1).map(([a, b]) => {
      const dx = Math.round(a) - x, dy = Math.round(b) - y;
      x += dx;
      y += dy;
      return dx || dy ? `${dx}${dy < 0 ? "" : " "}${dy}` : "";
    }).filter(Boolean);
    const [sx, sy] = line[0].map(Math.round);
    return by.length ? `M${sx}${sy < 0 ? "" : " "}${sy}l${by.join(" ").replace(/ -/g, "-")}` : "";
  }).join("");
}

/** The lines of one view. `across` and `down` are how far it reaches from the middle, on the picture's plane: enough for every screen that gets it. */
function drawing([e, n, up, te, tn, tup]: number[], across: number, down: number): string {
  const eye = [e, n, height(e, n) + up], to = [te - e, tn - n, height(te, tn) + tup - eye[2]], far = Math.hypot(...to), ahead = to.map((v) => v / far);
  const flat = Math.hypot(ahead[0], ahead[1]), right = [ahead[1] / flat, -ahead[0] / flat, 0], above = [-ahead[0] * ahead[2] / flat, -ahead[1] * ahead[2] / flat, flat];
  const w = Math.round(2 * across * RAYS), h = Math.round(2 * down * RAYS), high = new Float32Array(w * h).fill(NaN), away = new Float32Array(w * h).fill(1e6);
  /** How far away the ground is in the picture's column i and row j, m, or a million for the sky. */
  const cast = (i: number, j: number) => {
    const u = (i - w / 2) / RAYS, v = (h / 2 - j) / RAYS, way = ahead.map((a, k) => a + u * right[k] + v * above[k]), over = (t: number) => eye[2] + way[2] * t - height(eye[0] + way[0] * t, eye[1] + way[1] * t);
    for (let t = 100, last = t; t < 45_000;) {
      const gap = over(t);
      if (Number.isNaN(gap)) break;
      if (gap < 0) {
        for (let k = 0; k < 14; k++) over((last + t) / 2) < 0 ? (t = (last + t) / 2) : (last = (last + t) / 2);
        return { t, z: eye[2] + way[2] * t };
      }
      last = t;
      t += Math.max(3, t * 0.0015, 0.3 * gap);
    }
    return { t: 1e6, z: NaN };
  };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) ({ t: away[j * w + i], z: high[j * w + i] } = cast(i, j));
  const spot = (i: number, j: number): Dot => [((i - w / 2) / RAYS) * DOTS, ((j - h / 2) / RAYS) * DOTS], apart = (a: number, b: number) => Math.abs(Math.log(away[a] / away[b])) > 0.1;
  // Height lines: cell by cell, except across the edge of a hill, where near and far ground meet on the picture only.
  const near: [Dot, Dot][] = [], mid: [Dot, Dot][] = [], beyond: [Dot, Dot][] = [], ridges: [Dot, Dot][] = [];
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    const c = [j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i], z = c.map((k) => high[k]), xy: Dot[] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
    if (z.some(Number.isNaN) || apart(c[0], c[2]) || apart(c[1], c[3])) continue;
    const d = away[c[0]], step = d > FAR ? 4 * STEP : d > MID ? 2 * STEP : STEP, list = d > FAR ? beyond : d > 3000 ? mid : near;
    for (let level = Math.ceil(Math.min(...z) / step) * step; level < Math.max(...z); level += step) {
      const cut: Dot[] = [];
      for (let k = 0; k < 4; k++) {
        const [a, b] = [z[k], z[(k + 1) % 4]], [p, q] = [xy[k], xy[(k + 1) % 4]];
        if (a < level === b < level) continue;
        const t = (level - a) / (b - a);
        cut.push(spot(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t));
      }
      for (let k = 0; k + 1 < cut.length; k += 2) list.push([cut[k], cut[k + 1]]);
    }
  }
  // Ridges: the edge between near ground and what's behind it, or the sky.
  const edge = (i: number) => Array.from({ length: h - 1 }, (_, j) => j).filter((j) => apart(j * w + i, (j + 1) * w + i)).map((j) => {
    let up = j, low = j + 1; // exactly where, or a ridge would run in steps
    for (let k = 0; k < 7; k++) {
      const mid = (up + low) / 2;
      if (Math.abs(Math.log(cast(i, mid).t / away[(j + 1) * w + i])) > 0.05) up = mid;
      else low = mid;
    }
    return low;
  });
  let left = edge(0);
  for (let i = 1; i < w; i++) {
    const here = edge(i);
    for (const j of here) {
      const from = left.filter((q) => Math.abs(q - j) <= 4).sort((a, b) => Math.abs(a - j) - Math.abs(b - j))[0];
      if (from !== undefined) ridges.push([spot(i - 1, from), spot(i, j)]);
    }
    left = here;
  }
  const svg = [["near", near, 40], ["mid", mid, 40], ["beyond", beyond, 50], ["ridges", ridges, 60]] as const;
  return svg.map(([name, pieces, least]) => `<path class="${name}" d="${path(joined([...pieces]).filter((l) => long(l) > least).map((l) => fewer(l, STRAY)))}"/>`).join("");
}

const tall = drawing(OPENING.tall, 0.45, 0.53), wide = drawing(OPENING.wide, 1.3, 0.45);
writeFileSync(new URL("../src/app/opening.svg", import.meta.url), `<svg data-of="${stamp(meta)}"><defs><g id="tall">${tall}</g><g id="wide">${wide}</g></defs></svg>\n`);
