import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readGround, readMap, readRoofs, readSquare, readTrees } from "../src/map/readFiles.ts";
import { squaresIn } from "../src/map/window.ts";

const map = readMap();
const n = map.meta.grid.px;

test("map layers cover the same square and hold sensible values", () => {
  assert.equal(map.grids.fuel.length, n * n);
  assert.equal(n * map.meta.grid.cell_m, map.meta.size_m);
  const codes = new Set(map.grids.fuel);
  for (const c of codes) assert.ok((c >= 91 && c <= 99) || (c >= 101 && c <= 204), `fuel code ${c}`);
  // The file's own low and high points must come back out, or every slope is wrong.
  const low = map.elev.reduce((a, b) => Math.min(a, b)), high = map.elev.reduce((a, b) => Math.max(a, b));
  assert.ok(low > map.meta.elev.min_m - 0.1 && high < map.meta.elev.max_m + 0.1, `${low} to ${high} m, expected ${map.meta.elev.min_m} to ${map.meta.elev.max_m}`);
  assert.ok(map.grids.tallCover.every((v) => v <= 100));
});

const [WEST, SOUTH, EAST, NORTH] = map.meta.whole;

test("trees stand inside their squares, on the ground, with believable sizes, and match the cover layer", async () => {
  const { trees, elev, size_m: S } = map.meta, side = trees.file_m, across = S / side, cells = side / 10;
  const left = (map.window.x - WEST) / side, top = (NORTH - map.window.y - S) / side;
  let wooded = 0, withTree = 0, total = 0, off = 0;
  for (let x = 0; x < across; x++) for (let y = 0; y < across; y++) {
    const t = await readTrees(map.meta, left + x, top + y), perCell = new Uint16Array(cells * cells);
    total += t.count;
    for (let i = 0; i < t.count; i++) {
      if (!(t.x[i] >= 0 && t.x[i] <= side + 0.1 && t.y[i] >= 0 && t.y[i] <= side + 0.1)) assert.fail(`a tree at ${t.x[i]}, ${t.y[i]}`);
      if (!(t.height[i] >= 1.5 && t.height[i] <= 50)) assert.fail(`height ${t.height[i]}`);
      if (!(t.ground[i] > elev.min_m - 20 && t.ground[i] < elev.max_m + 20)) assert.fail(`ground ${t.ground[i]}`);
      const c = Math.min(cells - 1, Math.floor(t.x[i] / 10)), r = Math.min(cells - 1, Math.floor((side - t.y[i]) / 10));
      perCell[r * cells + c]++;
      off += Math.abs(t.ground[i] - map.elev[(y * cells + r) * n + x * cells + c]);
    }
    for (let r = 0; r < cells; r++) for (let c = 0; c < cells; c++) if (map.grids.tallCover[(y * cells + r) * n + x * cells + c] >= 50) {
      wooded++;
      if (perCell[r * cells + c]) withTree++;
    }
  }
  assert.ok(total > 1e6 && total <= trees.count);
  assert.ok(off / total < 2, `trees stand ${off / total} m off the ground on average`);
  assert.ok(withTree / wooded > 0.85, `only ${withTree} of ${wooded} wooded cells hold a tree: layers are misaligned`);
});

test("most roofs were measured, and the numbers make sense", () => {
  let measured = 0, all = 0;
  for (let y = 0; y * map.meta.square_m < NORTH - SOUTH; y++) for (let x = 0; x * map.meta.square_m < EAST - WEST; x++) {
    const { buildings: b } = readSquare(`${x}-${y}`), roofs = readRoofs(`${x}-${y}`);
    measured += roofs.length;
    all += b.length;
    for (const r of roofs) {
      const home = b[r.b];
      assert.ok(home.eave! <= home.ridge! && home.ridge! < 60, `building ${r.b} of ${x}-${y} is ${home.ridge} m tall`);
      assert.ok(r.off < 1);
      for (const f of r.faces) assert.ok(f.c.length >= 3 && f.c.length === f.h.length && f.c.every((i) => 2 * i + 1 < r.xy.length));
    }
    assert.ok(b.every((h) => h.floor > map.meta.elev.min_m - 20 && h.floor < map.meta.elev.max_m && h.rgb.length === 3));
  }
  assert.equal(measured, map.meta.roofs.measured + (map.meta.roofs.fitted ?? 0));
  assert.equal(all, map.meta.roofs.of);
  assert.ok(measured / all > 0.7);
});

test("every tile is there, and all sizes agree on how high the ground is", async () => {
  const { ground, size_m: S } = map.meta, missing: string[] = [];
  const need = (f: string) => existsSync(new URL(`../public/data/${f}`, import.meta.url)) || missing.push(f);
  for (let l = 0; l < ground.levels; l++) {
    const side = ground.root_m / 2 ** l;
    for (let x = 0; x * side < EAST - WEST; x++) for (let y = 0; y * side < NORTH - SOUTH; y++) for (const f of [`ground/${l}-${x}-${y}.bin`, `photo/${l}-${x}-${y}.avif`]) need(f);
  }
  for (let x = 0; x * map.meta.trees.file_m < EAST - WEST; x++) for (let y = 0; y * map.meta.trees.file_m < NORTH - SOUTH; y++) need(`trees/${x}-${y}.bin`);
  assert.deepEqual(missing, []);
  // Look the same spots up at every level and in the 10 m grid. Metres east and south of the map's corner.
  for (const [e, s] of [[2500, 9900], [3840, 1500], [11000, 3000], [6010, 6010], [812, 11333]]) {
    const cell = map.elev[Math.floor(s / 10) * n + Math.floor(e / 10)], we = e + map.window.x - WEST, ws = s + NORTH - map.window.y - S;
    for (let l = 1; l < ground.levels; l++) {
      const side = ground.root_m / 2 ** l, x = Math.floor(we / side), y = Math.floor(ws / side), g = await readGround(l, x, y);
      const h = g.height[(Math.round(((ws - y * side) / side) * g.px) + 1) * (g.px + 3) + Math.round(((we - x * side) / side) * g.px) + 1];
      assert.ok(Math.abs(h - cell) < 4 + 0.3 * (side / g.px), `level ${l} at ${e}, ${s}: ${h} m against ${cell} m`);
    }
  }
});

test("the mountains around have every tile they say, and at the map's edge they're as high as the map", async () => {
  const { ground: { root_m }, far } = map.meta, missing: string[] = [], [w, s, e, nn] = far.whole, inside = (b: number[], x: number, y: number, side: number) => x >= b[0] && y - side >= b[1] && x + side <= b[2] && y <= b[3];
  for (const [l, box] of Object.entries({ 0: far.whole, ...far.only })) {
    const side = root_m / 2 ** Number(l), up = Number(l) ? 2 * side : side; // four quarters of a bigger tile come together
    for (const v of [box[0] - w, box[1] - s, e - box[2], nn - box[3]]) assert.equal(v % up, 0, `level ${l}: ${box}`);
    for (let x = box[0]; x < box[2]; x += side) for (let y = box[3]; y > box[1]; y -= side) if (!inside(map.meta.whole, x, y, side)) {
      const name = `${l}-${(x - w) / side}-${(nn - y) / side}`;
      for (const f of [`far/ground/${name}.bin`, `far/photo/${name}.avif`]) if (!existsSync(new URL(`../public/data/${f}`, import.meta.url))) missing.push(f);
    }
  }
  assert.deepEqual(missing, []);
  // The finest of them just north and just west of the map, against the map's own tiles there.
  const side = root_m / 8, off = async (own: [number, number], theirs: [number, number], row: (r: number, px: number) => [number, number, number, number]) => {
    const [a, b] = await Promise.all([readGround(3, ...own), readGround(3, ...theirs, "far/")]);
    return Array.from({ length: a.px + 1 }, (_, r) => { const [i, j, p, q] = row(r, a.px); return Math.abs(a.height[(j + 1) * (a.px + 3) + i + 1] - b.height[(q + 1) * (b.px + 3) + p + 1]); }).sort((x, y) => x - y);
  };
  const c = (WEST - w) / side, r = (nn - NORTH) / side;
  for (const d of [await off([4, 0], [c + 4, r - 1], (k, px) => [k, 0, k, px]), await off([0, 3], [c - 1, r + 3], (k, px) => [0, k, px, k])]) assert.ok(d[128] < 1.5 && d[230] < 5, `${d[128]} m typically, ${d[230]} m`);
});

test("neighbouring ground tiles meet without a step, also between squares of the map", async () => {
  for (const [l, x, y] of [[3, 2, 5], [3, 3, 5], [5, 7, 20], [5, 15, 11], [2, 0, 1]]) {
    const [a, b] = await Promise.all([readGround(l, x, y), readGround(l, x + 1, y)]), w = a.px + 3, v = b.px + 3, k = b.px / a.px;
    if (k < 1) continue;
    for (let r = 0; r <= a.px; r++) assert.ok(Math.abs(a.height[(r + 1) * w + a.px + 1] - b.height[(r * k + 1) * v + 1]) < (k > 1 ? 0.6 : 0.13), `${l}-${x}-${y}, row ${r}`);
  }
});

test("roads are cut where squares meet, and join up again", () => {
  // Every cut end on a line between squares needs a partner on the other side at the same spot.
  const ends = new Map<string, number>(), q = map.meta.square_m, S = map.meta.size_m;
  for (const name of squaresIn(map.meta, map.window)) for (const r of readSquare(name).roads) for (const [x, y] of [r.line[0], r.line.at(-1)!]) {
    const on = (v: number, from: number) => v - from > 1 && v - from < S - 1 && Math.abs(v - Math.round(v / q) * q) < 0.01;
    if (on(x, map.window.x) || on(y, map.window.y)) ends.set(`${r.id} ${x.toFixed(1)} ${y.toFixed(1)}`, (ends.get(`${r.id} ${x.toFixed(1)} ${y.toFixed(1)}`) ?? 0) + 1);
  }
  const alone = [...ends].filter(([, k]) => k < 2);
  assert.ok(ends.size > 5);
  assert.ok(alone.length <= 0.05 * ends.size, `${alone.length} of ${ends.size} road ends don't join: ${alone.slice(0, 3).map((a) => a[0])}`);
});

test("lakes and ponds are water in the plants' grid too, at the height of the ground there", () => {
  let checked = 0;
  for (const name of squaresIn(map.meta, map.window)) for (const w of readSquare(name).water ?? []) {
    const area = Math.abs(w.ring.reduce((s, a, k) => { const b = w.ring[(k + 1) % w.ring.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
    if (area < 1500) continue; // smaller than a few cells
    const xs = w.ring.map((p) => p[0] - map.window.x), ys = w.ring.map((p) => p[1] - map.window.y);
    /** Another pond can lie inside a winding river's bounding box, so check the outline itself. */
    const inside = (x: number, y: number) => w.ring.reduce((odd, [ax, ay], k) => {
      const [bx, by] = w.ring[(k + 1) % w.ring.length];
      return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !odd : odd;
    }, false);
    let water = 0, dry = 0;
    const heights = w.heights ?? [w.level], low = Math.min(...heights), high = Math.max(...heights);
    assert.ok(!w.heights || w.heights.length === w.ring.length, `${w.id}: a height for every point`);
    for (let c = Math.floor(Math.min(...xs) / 10); c <= Math.max(...xs) / 10; c++) for (let r = Math.floor(Math.min(...ys) / 10); r <= Math.max(...ys) / 10; r++) {
      const i = (n - 1 - r) * n + c;
      if (map.grids.fuel[i] === 98 && inside((c + 0.5) * 10 + map.window.x, (r + 0.5) * 10 + map.window.y)) {
        water++;
        if (map.elev[i] < low - 3 || map.elev[i] > high + 3) dry++;
      }
    }
    assert.ok(water * 100 > 0.6 * area, `${w.id}: ${water * 100} m2 of water for a ${Math.round(area)} m2 pond`);
    // Steep shores share a cell with the water, which only matters for small ponds.
    if (area > 10000) assert.ok(dry < 0.02 * water, `${w.id} is at ${low} to ${high} m, but ${dry} of its ${water} cells aren't`);
    checked++;
  }
  assert.ok(checked > 3);
});

test("a few trees are evergreens, and every kind grows somewhere", async () => {
  const count = [0, 0, 0, 0], across = map.meta.size_m / map.meta.trees.file_m, left = (map.window.x - WEST) / map.meta.trees.file_m, top = (NORTH - map.window.y - map.meta.size_m) / map.meta.trees.file_m;
  for (let k = 0; k < across; k++) for (const v of (await readTrees(map.meta, left + k, top + across - 1 - k)).kind) count[v]++;
  const all = count.reduce((a, v) => a + v, 0);
  assert.ok(count.every((v) => v > 0.002 * all) && count[1] < 0.5 * all, count.join());
});
