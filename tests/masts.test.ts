import { test } from "node:test";
import assert from "node:assert/strict";
import { mastsOn, withSheds } from "../src/map/masts.ts";
import { readGround, readMap, readRoofs, readSquare } from "../src/map/readFiles.ts";
import { shapes } from "../src/scene/masts.ts";

const { meta } = readMap(), masts = mastsOn(meta);

test("every tower on Lewis Peak stands on the map's own ground, under the height that needs a red light", async () => {
  const level = meta.ground.levels - 1, side = meta.ground.root_m / 2 ** level, [west, , , north] = meta.whole;
  assert.equal(masts.length, 8);
  for (const { at: [x, y], ground, top } of masts) {
    const c = Math.floor((x - west) / side), r = Math.floor((north - y) / side), { px, height } = await readGround(level, c, r);
    const h = height[(Math.round((north - y - r * side) / side * px) + 1) * (px + 3) + Math.round((x - west - c * side) / side * px) + 1];
    assert.ok(Math.abs(h - ground) < 1, `${ground} m for ground at ${h} m`);
    assert.ok(top < 60.96);
  }
});

test("the buildings by the towers are sheds, and no others are", () => {
  const was = readSquare("3-1").buildings, tops = readRoofs("3-1"), { buildings, roofs } = withSheds(meta, "3-1", was, tops), sheds = buildings.filter((b) => b.kind === "shed");
  assert.equal(buildings.length, was.length + 6);
  assert.equal(sheds.length, 4 + 6);
  assert.ok(sheds.every((b) => masts.some(({ at }) => b.ring.some(([x, y]) => Math.hypot(x - at[0], y - at[1]) < 30))));
  assert.ok(roofs.slice(tops.length).every((r) => buildings[r.b].kind === "shed"));
  assert.ok(was.every((b) => b.kind !== "shed"), "the square itself is left as it was");
  assert.equal(withSheds(meta, "1-3", readSquare("1-3").buildings, []).buildings.filter((b) => b.kind === "shed").length, 0);
});

test("the towers are as tall as measured and cheap to draw", () => {
  const zero = meta.elev.min_m, { pos, normal, out } = shapes(masts, meta.size_m / 2, zero);
  for (const { at, ground, top } of masts) {
    let up = -Infinity;
    for (let i = 0; i < pos.length; i += 3) if (Math.hypot(pos[i] + meta.size_m / 2 - at[0], meta.size_m / 2 - pos[i + 2] - at[1]) < 3) up = Math.max(up, pos[i + 1] + zero - ground);
    assert.ok(Math.abs(up - top) < 0.2, `${up} m for ${top} m`);
  }
  assert.ok(pos.every(Number.isFinite) && normal.every(Number.isFinite) && out.every(Number.isFinite));
  assert.ok(pos.length / 9 < 9000, `${pos.length / 9} triangles`);
});
