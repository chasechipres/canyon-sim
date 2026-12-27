import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACES } from "../src/app/pins.ts";
import { past } from "../src/map/around.ts";
import { readGround, readMap, readSquare } from "../src/map/readFiles.ts";
import { squaresIn } from "../src/map/window.ts";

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

test("every pin is where people can go, with all of Tollgate's roads, and the limit is well inside the detailed map", () => {
  for (const { name, at: [e, n] } of PLACES) assert.ok(past(e, n).by < -500, name);
  const own = /Tollgate|Forest Meadow|Pine Meadow|Arapaho|Elk Road|Navajo/, [w, s, e, n] = meta.fine, found = new Set<string>();
  for (const q of squaresIn(meta, { x: meta.whole[0], y: meta.whole[1], wide: meta.whole[2] - meta.whole[0], tall: meta.whole[3] - meta.whole[1] })) for (const r of readSquare(q).roads) if (own.test(r.name)) {
    found.add(r.name);
    for (const [x, y] of r.line) assert.ok(past(x, y).by < -100, `${r.name} at ${x}, ${y}`);
  }
  assert.ok(found.size >= 8, [...found].join());
  for (let k = 0; k <= 400; k++) for (const [x, y] of [[w + ((e - w) * k) / 400, s + 600], [w + ((e - w) * k) / 400, n - 600], [w + 600, s + ((n - s) * k) / 400], [e - 600, s + ((n - s) * k) / 400]]) assert.ok(past(x, y).by >= 0, `${x}, ${y}`);
  // About where the first view is held on a computer (src/app/explore.ts), with room to sway: outside, it would slide in by itself.
  assert.ok(past(2110, 860).by < -200);
  // Straight out is straight out: a step that way is a step further past it.
  for (const [x, y] of [[8000, 3000], [-1000, 6000], [3700, 11900], [5000, 0]]) { const a = past(x, y), b = past(x + 100 * a.east, y + 100 * a.north); assert.ok(Math.abs(b.by - a.by - 100) < 0.01, `${x}, ${y}`); }
});

test("the pins on roads are on them, and Elk Road's is well away from every building", () => {
  const elk = at["Elk Road"], around = ["2-2", "3-2", "2-3", "3-3"];
  assert.ok(off("West Elk Road", elk, around) < 1);
  assert.ok(off("Tollgate Canyon Road", at["Tollgate Entrance"], ["3-5"]) < 1);
  const home = Math.min(...around.flatMap((q) => readSquare(q).buildings).flatMap((b) => b.ring).map(([x, y]) => Math.hypot(x - elk[0], y - elk[1])));
  assert.ok(home > 100, `a building ${home} m away`);
});
