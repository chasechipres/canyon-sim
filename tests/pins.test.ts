import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACES } from "../src/app/pins.ts";
import { readGround, readMap, readSquare } from "../src/map/readFiles.ts";

const { meta } = readMap(), at = Object.fromEntries(PLACES.map((p) => [p.name, p.at]));

test("the pin on Lewis Peak stands on the highest ground around", async () => {
  const [e, n] = at["Lewis Peak"], level = meta.ground.levels - 1, side = meta.ground.root_m / 2 ** level, [west, , , north] = meta.whole;
  let top = 0, here = 0, near = Infinity;
  for (let x = Math.floor((e - 300 - west) / side); x <= (e + 300 - west) / side; x++) for (let y = Math.floor((north - n - 300) / side); y <= (north - n + 300) / side; y++) {
    const { px, height } = await readGround(level, x, y), w = px + 3;
    for (let r = 0; r <= px; r++) for (let c = 0; c <= px; c++) {
      const h = height[(r + 1) * w + c + 1], off = Math.hypot(west + x * side + (c * side) / px - e, north - y * side - (r * side) / px - n);
      if (off < 300) top = Math.max(top, h);
      if (off < near) [near, here] = [off, h];
    }
  }
  assert.ok(near < 2 && top - here < 0.2, `${here} m under the pin, ${top} m at the top`);
});

/** How far a spot is from a road's line, m. */
function off(road: string, [x, y]: readonly [number, number], squares: string[]): number {
  let near = Infinity;
  for (const r of squares.flatMap((q) => readSquare(q).roads)) if (r.name === road) for (let i = 1; i < r.line.length; i++) {
    const [ax, ay] = r.line[i - 1], [bx, by] = r.line[i], t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
    near = Math.min(near, Math.hypot(ax + t * (bx - ax) - x, ay + t * (by - ay) - y));
  }
  return near;
}

test("the pins on roads are on them, and Elk Road's is well away from every building", () => {
  const elk = at["Elk Road"], around = ["5-1", "6-1", "5-2", "6-2"];
  assert.ok(off("West Elk Road", elk, around) < 1);
  assert.ok(off("Tollgate Canyon Road", at["Tollgate Entrance"], ["6-3"]) < 1);
  const home = Math.min(...around.flatMap((q) => readSquare(q).buildings).flatMap((b) => b.ring).map(([x, y]) => Math.hypot(x - elk[0], y - elk[1])));
  assert.ok(home > 100, `a building ${home} m away`);
});
