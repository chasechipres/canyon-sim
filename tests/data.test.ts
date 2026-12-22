import { test } from "node:test";
import assert from "node:assert/strict";
import { readMap, readTrees } from "../src/map/readFiles.ts";

const map = readMap();
const n = map.meta.grid.px;

test("map layers cover the same square and hold sensible values", () => {
  assert.equal(map.grids.fuel.length, n * n);
  assert.equal(n * map.meta.grid.cell_m, map.meta.size_m);
  const codes = new Set(map.grids.fuel);
  for (const c of codes) assert.ok((c >= 91 && c <= 99) || (c >= 101 && c <= 204), `fuel code ${c}`);
  for (const e of map.elev) assert.ok(e > 1850 && e < 2600, `elevation ${e}`);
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
