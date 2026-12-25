import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { restAt } from "../src/app/sheet.ts";
import { canyonTime, lasted } from "../src/app/dom.ts";
import { fromOldPlan, mergeTags, planFromJson, planToJson, readTags } from "../src/map/storage.ts";
import { emptyPlan } from "../src/map/scenario.ts";

const tag = (o: object) => ({ id: "a", kind: "propane", x: 10, y: 20, note: "by the shed", created: "2026-08-01", ...o });

test("tags survive export and import; junk doesn't get in", () => {
  const file = JSON.parse(JSON.stringify({ app: "canyon-sim", tags: [tag({}), tag({ kind: "constructor" }), tag({ x: -5 }), tag({ y: 1e9 }), null, tag({ x: "10" }), tag({ id: "b", note: "x".repeat(900) })] }));
  const t = readTags(file, [0, 0, 5000, 5000]);
  assert.deepEqual(t.map((x) => x.id), ["a", "b"]);
  assert.deepEqual(t[0], tag({}));
  assert.equal(t[1].note.length, 200);
  assert.throws(() => readTags({ hello: 1 }, [0, 0, 5000, 5000]), /no map tags/);
  assert.deepEqual(mergeTags([tag({ note: "old" }), tag({ id: "c" })] as never, t).map((x) => [x.id, x.note.length]), [["c", 11], ["a", 11], ["b", 200]]);
});

const square = (n: number, buildings: [number, number][] = [], corner = { x: 0, y: 0 }) => ({ corner, info: { n, rows: n, cell: 10, wide: 10 * n, tall: 10 * n }, buildings });

test("a plan survives being saved, and still fits when the map grows", () => {
  const small = square(20, [[35, 45], [150, 20]]), p = emptyPlan(400);
  p.land[19 * 20 + 3] = 3; // 35 m east, 5 m north
  p.land[7] = 1;
  p.hardened.add(1);
  p.clearEdge.add(0);
  const saved = JSON.parse(JSON.stringify(planToJson(p, small)));
  assert.deepEqual(planFromJson(saved, small), p);
  // A bigger map with the same corner, its buildings in another order and one redrawn 2 m away.
  const big = planFromJson(saved, square(50, [[400, 400], [152, 20], [35, 45]]));
  assert.equal(big.land[49 * 50 + 3], 3);
  assert.equal(big.land.reduce((a, v) => a + (v ? 1 : 0), 0), 2);
  assert.deepEqual([[...big.hardened], [...big.clearEdge]], [[1], [2]]);
  assert.deepEqual(planFromJson({ land: [[5000, 1, 1], [3, 3, 99]] }, small), emptyPlan(400));
  assert.deepEqual(planFromJson(null, small), emptyPlan(400));
});

test("a plan made in one fire window is kept when another is saved, and comes back in the first", () => {
  const here = square(20, [[35, 45]]), there = square(20, [[50, 60], [100, 100]], { x: -100, y: 0 }), p = emptyPlan(400), q = emptyPlan(400);
  p.land[0] = 1; // 5 m east, 195 m north: 105 m into the other window
  p.land[19] = 2; // 195 m east: outside the other window
  p.hardened.add(0); // 35 m east: 135 m into the other window, where no building is near
  q.land[5] = 3;
  q.hardened.add(0);
  const first = planToJson(p, here), both = planToJson(q, there, first);
  assert.deepEqual(both.land.map((l) => l[2]).sort(), [2, 3]); // the other window's own ground replaces what overlaps
  assert.deepEqual(both.hardened, [[-50, 60]]);
  assert.deepEqual(planFromJson(both, there), q);
  assert.equal(planFromJson(both, here).land[19], 2);
  assert.equal(planFromJson(first, there).land[10], 1);
});

test("ground painted on the first, 5 km map lands in the same place", () => {
  const now = planFromJson(fromOldPlan({ land: [[499 * 500 + 2, 2]], hardened: [4] }), square(1200));
  assert.equal(now.land[1199 * 1200 + 2], 2);
  assert.equal(now.hardened.size, 0);
});

test("clock hours land right in summer, winter and on the days the clocks change", () => {
  assert.equal(new Date(canyonTime("2026-07-20", 14)).toISOString(), "2026-07-20T20:00:00.000Z");
  assert.equal(new Date(canyonTime("2026-12-20", 14)).toISOString(), "2026-12-20T21:00:00.000Z");
  assert.equal(new Date(canyonTime("2026-03-08", 14)).toISOString(), "2026-03-08T20:00:00.000Z");
  assert.equal(new Date(canyonTime("2026-07-20", 0)).toISOString(), "2026-07-20T06:00:00.000Z");
  assert.equal(lasted(3900), "1 h 05 min");
});

test("tags never leave the browser: only storage and the tags panel touch them, and nothing uploads", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  for (const f of files) {
    const s = readFileSync(`src/${f}`, "utf8");
    assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|method:\s*["']P(OST|UT)|EventSource/.test(s), `${f} can send data out`);
    if (/\bfetch\(/.test(s)) assert.ok(["map/files.ts", "map/load.ts", "map/load.worker.ts", "sim/worker.ts", "sim/rain/rain.worker.ts", "weather/feeds.ts", "app/overlay.ts", "scene/models.ts"].includes(f), `${f} calls fetch`);
  }
  for (const f of files.filter((f) => f.startsWith("weather"))) {
    assert.ok(!/tag/i.test(readFileSync(`src/${f}`, "utf8").replace(/\/\/.*/g, "")), `${f} knows about tags`);
  }
});

test("the phone's panel comes to rest where it was let go, and a flick always gets it moving", () => {
  const stops = [120, 390, 620];
  assert.equal(restAt(stops, 390, 380, 0), 390); // hardly moved: back
  assert.equal(restAt(stops, 390, 200, 0), 120);
  assert.equal(restAt(stops, 390, 370, -0.5), 120); // a short flick down closes it
  assert.equal(restAt(stops, 620, 600, -0.5), 390);
  assert.equal(restAt(stops, 620, 500, -2.5), 120); // a hard one from the top too
  assert.equal(restAt(stops, 120, 140, 0.5), 390);
  assert.equal(restAt(stops, 120, 120, -1), 120); // nowhere lower to go
  assert.equal(restAt([120, 300], 300, 300, 1), 300);
});
