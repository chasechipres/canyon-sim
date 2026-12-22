import { test } from "node:test";
import assert from "node:assert/strict";
import { toGrid } from "../src/map/decode.ts";
import { readDem, readMap, readTrees } from "../src/map/readFiles.ts";

const map = readMap();
const n = map.meta.grid.px;

test("map layers cover the same square and hold sensible values", () => {
  assert.equal(map.grids.fuel.length, n * n);
  assert.equal(n * map.meta.grid.cell_m, map.meta.size_m);
  const codes = new Set(map.grids.fuel);
  for (const c of codes) assert.ok((c >= 91 && c <= 99) || (c >= 101 && c <= 204), `fuel code ${c}`);
  // The file's own low and high points must come back out, or every slope is wrong.
  const low = map.elev.reduce((a, b) => Math.min(a, b)), high = map.elev.reduce((a, b) => Math.max(a, b));
  assert.ok(Math.abs(low - map.meta.dem.min_m) < 3 && Math.abs(high - map.meta.dem.max_m) < 3, `${low} to ${high} m, expected ${map.meta.dem.min_m} to ${map.meta.dem.max_m}`);
  assert.ok(map.grids.tallCover.every((v) => v <= 100));
  assert.ok(map.grids.canopyDensity.every((v) => v < 0.6), "bulk density above anything LANDFIRE maps");
});

test("trees sit inside the map, with believable sizes, and match the cover layer", () => {
  const t = readTrees();
  assert.equal(t.count, map.meta.trees.count);
  assert.ok(t.count > 100_000);
  const perCell = new Uint16Array(n * n);
  for (let i = 0; i < t.count; i++) {
    assert.ok(t.x[i] >= 0 && t.x[i] <= map.meta.size_m && t.y[i] >= 0 && t.y[i] <= map.meta.size_m);
    assert.ok(t.height[i] >= 1.5 && t.height[i] <= 35, `height ${t.height[i]}`);
    const c = Math.min(n - 1, Math.floor(t.x[i] / 10)), r = Math.min(n - 1, Math.floor((map.meta.size_m - t.y[i]) / 10));
    perCell[r * n + c]++;
  }
  let wooded = 0, withTree = 0;
  for (let i = 0; i < n * n; i++) if (map.grids.tallCover[i] >= 50) { wooded++; if (perCell[i]) withTree++; }
  assert.ok(withTree / wooded > 0.85, `only ${withTree} of ${wooded} wooded cells hold a tree: layers are misaligned`);
});

test("most roofs were measured, and the numbers make sense", () => {
  const b = map.features.buildings;
  const seen = b.filter((x) => x.ridge !== undefined);
  assert.ok(seen.length / b.length > 0.7);
  for (const x of seen) assert.ok(x.eave! <= x.ridge! && x.ridge! < 25);
});

test("the small elevation files agree with the full one", () => {
  const { meta, elev } = readMap(), dem = readDem(meta), full = toGrid(dem, meta.dem.px, meta.grid.px);
  let worst = 0;
  elev.forEach((v, i) => (worst = Math.max(worst, Math.abs(v - full[i]))));
  assert.ok(worst < 0.05, `elev.png is off by up to ${worst} m`);
  const small = toGrid(readDem(meta, "dem-small.png"), 512, meta.grid.px);
  let sum = 0;
  small.forEach((v, i) => (sum += Math.abs(v - full[i])));
  assert.ok(sum / small.length < 1, `dem-small.png is off by ${sum / small.length} m on average`);
});
