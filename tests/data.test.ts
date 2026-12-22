import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readGround, readMap, readRoofs, readTrees } from "../src/map/readFiles.ts";

const map = readMap();
const n = map.meta.grid.px;

test("map layers cover the same square and hold sensible values", () => {
  assert.equal(map.grids.fuel.length, n * n);
  assert.equal(n * map.meta.grid.cell_m, map.meta.size_m);
  const codes = new Set(map.grids.fuel);
  for (const c of codes) assert.ok((c >= 91 && c <= 99) || (c >= 101 && c <= 204), `fuel code ${c}`);
  // The file's own low and high points must come back out, or every slope is wrong.
  const low = map.elev.reduce((a, b) => Math.min(a, b)), high = map.elev.reduce((a, b) => Math.max(a, b));
  assert.ok(Math.abs(low - map.meta.elev.min_m) < 3 && Math.abs(high - map.meta.elev.max_m) < 3, `${low} to ${high} m, expected ${map.meta.elev.min_m} to ${map.meta.elev.max_m}`);
  assert.ok(map.grids.tallCover.every((v) => v <= 100));
  assert.ok(map.grids.canopyDensity.every((v) => v < 0.6), "bulk density above anything LANDFIRE maps");
});

test("trees stand inside their squares, on the ground, with believable sizes, and match the cover layer", async () => {
  const { trees, size_m: S, elev } = map.meta, side = S / trees.files;
  let wooded = 0, withTree = 0, total = 0, off = 0;
  for (let x = 0; x < trees.files; x++) for (let y = 0; y < trees.files; y++) {
    const t = await readTrees(map.meta, x, y), cells = n / trees.files, perCell = new Uint16Array(cells * cells);
    total += t.count;
    for (let i = 0; i < t.count; i++) {
      assert.ok(t.x[i] >= 0 && t.x[i] <= side + 0.1 && t.y[i] >= 0 && t.y[i] <= side + 0.1);
      assert.ok(t.height[i] >= 1.5 && t.height[i] <= 35, `height ${t.height[i]}`);
      assert.ok(t.ground[i] > elev.min_m - 20 && t.ground[i] < elev.max_m + 20);
      const c = Math.min(cells - 1, Math.floor(t.x[i] / 10)), r = Math.min(cells - 1, Math.floor((side - t.y[i]) / 10)), at = ((trees.files - 1 - y) * cells + r) * n + x * cells + c;
      perCell[r * cells + c]++;
      off += Math.abs(t.ground[i] - map.elev[at]);
    }
    for (let r = 0; r < cells; r++) for (let c = 0; c < cells; c++) if (map.grids.tallCover[((trees.files - 1 - y) * cells + r) * n + x * cells + c] >= 50) {
      wooded++;
      if (perCell[r * cells + c]) withTree++;
    }
  }
  assert.equal(total, trees.count);
  assert.ok(off / total < 2, `trees stand ${off / total} m off the ground on average`);
  assert.ok(withTree / wooded > 0.85, `only ${withTree} of ${wooded} wooded cells hold a tree: layers are misaligned`);
});

test("most roofs were measured, and the numbers make sense", () => {
  const b = map.features.buildings, roofs = readRoofs();
  assert.equal(roofs.length, map.meta.roofs.measured);
  assert.ok(roofs.length / b.length > 0.7);
  for (const r of roofs) {
    const home = b[r.b];
    assert.ok(home.eave! <= home.ridge! && home.ridge! < 30, `building ${r.b} is ${home.ridge} m tall`);
    assert.ok(r.off < 1);
    for (const f of r.faces) assert.ok(f.c.length >= 3 && f.c.length === f.h.length && f.c.every((i) => 2 * i + 1 < r.xy.length));
  }
  assert.ok(b.every((x) => x.floor > 1700 && x.floor < 2900 && x.rgb.length === 3));
});

test("every tile is there, and all sizes agree on how high the ground is", async () => {
  const { ground, photo, size_m: S } = map.meta;
  assert.equal(ground.levels, photo.levels);
  for (let l = 0; l < ground.levels; l++) for (let x = 0; x < 2 ** l; x++) for (let y = 0; y < 2 ** l; y++) for (const f of [`ground/${l}-${x}-${y}.bin`, `photo/${l}-${x}-${y}.webp`]) assert.ok(existsSync(new URL(`../public/data/${f}`, import.meta.url)), `${f} is missing`);
  // Look the same spots up at every level and in the simulation's own grid.
  for (const [e, s] of [[2500, 9900], [3840, 1500], [11000, 3000], [6010, 6010], [812, 11333]]) {
    const cell = map.elev[Math.floor(s / 10) * n + Math.floor(e / 10)];
    for (let l = 1; l < ground.levels; l++) {
      const side = S / 2 ** l, x = Math.floor(e / side), y = Math.floor(s / side), g = await readGround(l, x, y);
      const h = g.height[(Math.round(((s - y * side) / side) * g.px) + 1) * (g.px + 3) + Math.round(((e - x * side) / side) * g.px) + 1];
      assert.ok(Math.abs(h - cell) < 4 + 0.3 * (side / g.px), `level ${l} at ${e}, ${s}: ${h} m against ${cell} m`);
    }
  }
});

test("neighbouring ground tiles meet without a step", async () => {
  const [a, b] = await Promise.all([readGround(3, 2, 5), readGround(3, 3, 5)]), w = a.px + 3;
  for (let r = 1; r < w - 1; r++) assert.ok(Math.abs(a.height[r * w + a.px + 1] - b.height[r * w + 1]) < 0.13);
});
