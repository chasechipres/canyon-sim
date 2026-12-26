// Works out how big a creek has to get to reach each stretch of road and each home, from the finest lidar ground, and
// writes data/wet-places.json for the rain simulation, with where each creek's bed runs in data/creeks.bin:
//   node scripts/wet_roads.ts
// It's done here once because it reads the whole map's finest ground, far more than a visitor should download.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Meta, Road } from "../src/map/decode.ts";
import { readSquare } from "../src/map/readFiles.ts";
import { decodeFire, decodeGround, type TileGround } from "../src/map/tiles.ts";
import { DRAWN_CELLS, packBeds, type Bed } from "../src/sim/rain/beds.ts";
import { CREEK_CELLS } from "../src/sim/rain/creek.ts";
import { overRoad } from "../src/sim/rain/culverts.ts";
import { drains } from "../src/sim/rain/drains.ts";
import { PASSABLE, STOPS, type WetPlaces } from "../src/sim/rain/places.ts";
import { expected } from "../src/sim/rain/usgs.ts";
import { flowAt, flowBy, GRAVELED, lowest, PAVEMENT, reaches, type Section } from "../src/sim/rain/section.ts";

const dir = new URL("../public/data/", import.meta.url), bytes = (f: string) => new Uint8Array(gunzipSync(readFileSync(new URL(f, dir))));
const meta = JSON.parse(readFileSync(new URL("meta.json", dir), "utf8")) as Meta, [west, south, east, north] = meta.whole;
const cell = meta.grid.cell_m, cols = (east - west) / cell, rows = (north - south) / cell, q = meta.square_m / cell;

// The whole map's 10 m ground, and its creeks.
const elev = new Float32Array(cols * rows), names: string[] = [];
for (let y = 0; y < rows / q; y++) for (let x = 0; x < cols / q; x++) {
  const s = decodeFire(bytes(`fire/${x}-${y}.bin`), meta.elev.base_m, meta.elev.step_m).elev;
  names.push(`${x}-${y}`);
  for (let r = 0; r < q; r++) elev.set(s.subarray(r * q, (r + 1) * q), (y * q + r) * cols + x * q);
}
const d = drains(elev, cols, cell);

// The finest ground, tile by tile.
const L = meta.ground.levels - 1, side = meta.ground.root_m / 2 ** L, tiles = new Map<string, TileGround | null>();
const have = new Set(readdirSync(new URL("ground/", dir)));
function heightAt(x: number, y: number): number {
  const c = Math.floor((x - west) / side), r = Math.floor((north - y) / side), name = `${L}-${c}-${r}.bin`;
  let t = tiles.get(name);
  if (t === undefined) {
    t = have.has(name) ? decodeGround(bytes(`ground/${name}`)) : null;
    if (tiles.size > 60) tiles.delete(tiles.keys().next().value!);
    tiles.set(name, t);
  }
  if (!t) return NaN;
  const w = t.px + 3, u = ((x - west) / side - c) * t.px + 1, v = ((north - y) / side - r) * t.px + 1, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * w + i, h = t.height;
  return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + w] * (1 - a) + h[k + w + 1] * a) * b;
}
/** Ground across a line through x, y, at right angles to (dx, dy), half metres `R` to either side. */
const STEP = 1;
const across = (x: number, y: number, dx: number, dy: number, R: number): Section => ({ step: STEP, ground: Float32Array.from({ length: (2 * R) / STEP + 1 }, (_, k) => heightAt(x - dy * (k * STEP - R), y + dx * (k * STEP - R))) });

const placeOf = (x: number, y: number) => Math.floor((north - y) / cell) * cols + Math.floor((x - west) / cell);
/** The biggest creek within R cells of a spot, as a grid cell, or -1. */
function creekBy(x: number, y: number, R: number): number {
  const i = placeOf(x, y), c = i % cols, r = Math.floor(i / cols);
  let best = -1, most = CREEK_CELLS - 1;
  for (let a = Math.max(0, r - R); a <= Math.min(rows - 1, r + R); a++) for (let b = Math.max(0, c - R); b <= Math.min(cols - 1, c + R); b++) {
    const area = d.area[d.at[a * cols + b]];
    if (area > most) {
      most = area;
      best = a * cols + b;
    }
  }
  return best;
}
/** More than a creek could ever carry: 25 times its flood in 100 years, as after a bad fire. Beyond that, a place is safe. */
const most = (at: number) => 25 * expected((d.area[at] * cell * cell) / 1e6, 100).flow;
const round = (v: number) => (v >= 1000 ? 999 : Number(v.toPrecision(3)));

const out: WetPlaces = { map: "", roads: [], crossings: [], homes: [] };
out.map = JSON.parse(readFileSync(new URL("../data/map.json", import.meta.url), "utf8")).release;
const water = new Set<number>(); // the Weber, lakes and ponds: their own levels aren't followed
for (const name of names) {
  const [x, y] = name.split("-").map(Number), fuel = decodeFire(bytes(`fire/${name}.bin`), 0, 1).fuel;
  fuel.forEach((v, k) => v === 98 && water.add((y * q + Math.floor(k / q)) * cols + x * q + (k % q)));
}

// Where the bed of each creek runs, for drawing water in it. The 10 m cells zigzag, so each point is moved to the lowest ground
// across the creek there and the line is smoothed.
{
  const list: number[] = [], N = d.cell.length, pos = new Map<number, [number, number]>(), up = new Int32Array(N).fill(-1);
  for (let k = 0; k < N; k++) if (d.area[k] >= DRAWN_CELLS && !water.has(d.cell[k])) list.push(k);
  for (const k of list) if (d.down[k] >= 0 && (up[d.down[k]] < 0 || d.area[k] > d.area[up[d.down[k]]])) up[d.down[k]] = k;
  const mid = (k: number): [number, number] => [west + ((d.cell[k] % cols) + 0.5) * cell, north - (Math.floor(d.cell[k] / cols) + 0.5) * cell];
  const walk = (k: number, next: Int32Array, steps: number) => {
    for (; steps && next[k] >= 0; steps--) k = next[k];
    return k;
  };
  /** The ground across the creek at a point, and which way the creek runs there. */
  const cut = (k: number, [x, y]: [number, number], R: number) => {
    const a = pos.get(walk(k, up, 2)) ?? mid(walk(k, up, 2)), b = pos.get(walk(k, d.down, 2)) ?? mid(walk(k, d.down, 2)), len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, dx = (b[0] - a[0]) / len, dy = (b[1] - a[1]) / len;
    return { s: across(x, y, dx, dy, R), dx, dy };
  };
  for (const k of list) {
    const at = mid(k), R = 14, { s, dx, dy } = cut(k, at, R), off = s.ground.every(Number.isFinite) ? lowest(s) * STEP - R : 0;
    pos.set(k, [at[0] - dy * off, at[1] + dx * off]);
  }
  for (let pass = 0; pass < 3; pass++) {
    const was = new Map(pos);
    for (const k of list) {
      const a = was.get(up[k]), b = was.get(d.down[k]), p = was.get(k)!;
      if (a && b) pos.set(k, [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]);
    }
  }
  const beds: Bed[] = [], level = new Float32Array(N).fill(Infinity);
  for (const k of list) { // upstream first
    const p = pos.get(k)!, m = mid(k), R = 60, { s } = cut(k, p, R), c = R / STEP;
    if (!s.ground.every(Number.isFinite)) continue;
    const bed = lowest(s, c - 4 / STEP, c + 4 / STEP), down = d.down[k];
    // Water never climbs: where the ground does, it's a road, and the creek goes under in a pipe.
    const z = Math.min(s.ground[bed], level[k]);
    if (down >= 0) level[down] = Math.min(level[down], z);
    const big = 2 * expected((d.area[k] * cell * cell) / 1e6, 100).flow, deep = (flow: number) => {
      let a = 0, b = 6;
      for (let j = 0; j < 22; j++) flowAt(s, bed, s.ground[bed] + (a + b) / 2, d.slope[k]) < flow ? (a = (a + b) / 2) : (b = (a + b) / 2);
      return b;
    };
    const low = deep(big / 20), high = deep(big), side = (way: number) => {
      let j = bed;
      while (j > 0 && j < s.ground.length - 1 && s.ground[j] < s.ground[bed] + high) j += way;
      return Math.abs(j - bed) * STEP;
    };
    beds.push({ cell: d.cell[k], x: p[0] - m[0], y: p[1] - m[1], z, low, high, reach: Math.max(side(-1), side(1)), flow: big });
  }
  beds.sort((a, b) => a.cell - b.cell);
  const file = gzipSync(packBeds(beds, meta.elev.base_m), { level: 9 });
  writeFileSync(new URL("../data/creeks.bin", import.meta.url), file);
  console.log(`${beds.length} points on creeks, ${Math.round(file.length / 1024)} KB`);
}

// Which local roads are paved isn't listed: from county roads up they are, so are streets with homes close together, and the rest
// are taken for gravel.
const homes = new Map<number, number>(), BLOCK = 100, block = (x: number, y: number) => Math.floor((north - y) / BLOCK) * 1000 + Math.floor((x - west) / BLOCK);
for (const name of names) for (const b of readSquare(name).buildings) if (b.area >= 70) homes.set(block(...b.ring[0]), (homes.get(block(...b.ring[0])) ?? 0) + 1);
const built = (x: number, y: number) => [-1, 0, 1].reduce((sum, a) => sum + [-1, 0, 1].reduce((s, b) => s + (homes.get(block(x + a * BLOCK, y + b * BLOCK)) ?? 0), 0), 0) >= 15;

const seen = new Set<number>();
let far = 0;
for (const name of names) for (const road of readSquare(name).roads as Road[]) {
  if (seen.has(road.id) || !STOPS.has(road.kind)) continue;
  const half = Math.max(1, Math.round(road.width / 2 / STEP));
  // Points every 10 m, with the way the road runs.
  const pts: { x: number; y: number; dx: number; dy: number; z: number; side: number; creek: number; head: number }[] = [];
  let left = 0;
  for (let k = 1; k < road.line.length; k++) {
    const [ax, ay] = road.line[k - 1], [bx, by] = road.line[k], len = Math.hypot(bx - ax, by - ay);
    if (!len) continue;
    for (; left < len; left += cell) {
      const x = ax + ((bx - ax) * left) / len, y = ay + ((by - ay) * left) / len;
      if (x < west + 60 || y < south + 60 || x > east - 60 || y > north - 60) continue;
      pts.push({ x, y, dx: (bx - ax) / len, dy: (by - ay) / len, z: 0, side: 0, creek: -1, head: 0 });
    }
    left -= len;
  }
  for (const p of pts) {
    const R = 30, s = across(p.x, p.y, p.dx, p.dy, R), mid = R / STEP;
    if (!s.ground.every(Number.isFinite)) continue;
    p.z = s.ground[mid];
    const creek = creekBy(p.x, p.y, 2);
    if (creek < 0 || water.has(creek)) continue;
    // The creek's bed is the lowest ground within 25 m on either side of the road.
    const bed = lowest(s, mid - 25 / STEP, mid + 25 / STEP), at = d.at[creek];
    Object.assign(p, { creek, side: Math.sign(bed - mid), head: p.z - s.ground[bed] });
    if (p.head < 0.05) continue; // the 10 m creek and the finest ground don't agree here
    // Where the creek runs along the road, the flow that puts the road's middle under water, then 6 and 12 inches deep.
    const to = d.down[at] >= 0 ? d.cell[d.down[at]] : creek, cx = (to % cols) - (creek % cols), cy = Math.floor(creek / cols) - Math.floor(to / cols), along = Math.abs(cx * p.dx + cy * p.dy) / (Math.hypot(cx, cy) || 1);
    if (along < 0.7) continue;
    const level = reaches(s, bed, mid), flows = PASSABLE.map((deep) => round(flowBy(s, bed, Math.max(level + 0.01, p.z + deep), d.slope[at], mid - half, mid + half, road.width >= 8 || built(p.x, p.y) ? PAVEMENT : GRAVELED)));
    // Water that spills onto a wide flat rubs on more ground, and the formula can say it carries less than a moment before.
    for (const j of [1, 2]) flows[j] = Math.max(flows[j], flows[j - 1]);
    if (flows[0] < most(at)) out.roads.push([placeOf(p.x, p.y), creek, ...flows] as WetPlaces["roads"][number]);
  }
  // Where the creek changes sides, it goes under.
  let last = -1000;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const swaps = a.creek >= 0 && b.creek >= 0 && a.side * b.side < 0 && Math.min(a.head, b.head) > 0.3;
    if (!swaps || k - last < 4) continue;
    last = k;
    const creek = d.area[d.at[a.creek]] > d.area[d.at[b.creek]] ? a.creek : b.creek, at = d.at[creek];
    // The road's dip here, 20 m either way, and how far its lowest point stands above the creek's bed on the higher side.
    const dip = pts.slice(Math.max(0, k - 2), k + 3).map((p) => p.z).filter(Boolean), low = Math.min(...dip), bed = Math.max(a.z - a.head, b.z - b.head);
    if (low - bed < 0.3) continue;
    out.crossings.push([placeOf(b.x, b.y), creek, round(low - bed), ...PASSABLE.slice(1).map((deep) => round(overRoad(dip.map((z) => z - low), cell, deep))), round(d.area[at] * cell * cell / 1e6)] as WetPlaces["crossings"][number]);
  }
  seen.add(road.id);
  far++;
}

for (const name of names) readSquare(name).buildings.forEach((b, k) => {
  if (b.area < 70) return;
  const cx = b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length, cy = b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length;
  if (cx < west + 100 || cy < south + 100 || cx > east - 100 || cy > north - 100) return;
  const creek = creekBy(cx, cy, 5);
  if (creek < 0 || water.has(creek)) return;
  // Across the creek and through the home.
  const wx = west + ((creek % cols) + 0.5) * cell, wy = north - (Math.floor(creek / cols) + 0.5) * cell, len = Math.hypot(cx - wx, cy - wy);
  const ux = len > 5 ? (cx - wx) / len : 0, uy = len > 5 ? (cy - wy) / len : 1, R = 90, s = across(wx, wy, uy, -ux, R);
  if (!s.ground.every(Number.isFinite)) return;
  const mid = R / STEP, bed = lowest(s, mid - 12 / STEP, mid + 12 / STEP), home = Math.min(s.ground.length - 1, mid + Math.round(len / STEP));
  if (home <= bed) return;
  const flow = flowAt(s, bed, Math.max(reaches(s, bed, home), b.floor) + 0.01, d.slope[d.at[creek]]);
  if (flow < most(d.at[creek])) out.homes.push([name, k, creek, round(flow)]);
});

writeFileSync(new URL("../data/wet-places.json", import.meta.url), JSON.stringify(out).replaceAll("],[", "],\n[") + "\n");
console.log(`${far} roads: ${out.roads.length} stretches a creek could reach, ${out.crossings.length} places one goes under, ${out.homes.length} homes`);
