import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { canyonTime, lasted } from "../src/app/dom.ts";
import { mergeTags, planFromJson, planToJson, readTags } from "../src/map/storage.ts";
import { emptyPlan } from "../src/map/scenario.ts";

const tag = (o: object) => ({ id: "a", kind: "propane", x: 10, y: 20, note: "by the shed", created: "2026-08-01", ...o });

test("tags survive export and import; junk doesn't get in", () => {
  const file = JSON.parse(JSON.stringify({ app: "canyon-sim", tags: [tag({}), tag({ kind: "constructor" }), tag({ x: -5 }), tag({ y: 1e9 }), null, tag({ x: "10" }), tag({ id: "b", note: "x".repeat(900) })] }));
  const t = readTags(file, 5000);
  assert.deepEqual(t.map((x) => x.id), ["a", "b"]);
  assert.deepEqual(t[0], tag({}));
  assert.equal(t[1].note.length, 200);
  assert.throws(() => readTags({ hello: 1 }, 5000), /no map tags/);
  assert.deepEqual(mergeTags([tag({ note: "old" }), tag({ id: "c" })] as never, t).map((x) => [x.id, x.note.length]), [["c", 11], ["a", 11], ["b", 200]]);
});

test("a plan survives being saved", () => {
  const p = emptyPlan(100);
  p.land[7] = 3;
  p.hardened.add(4);
  p.clearEdge.add(9);
  assert.deepEqual(planFromJson(JSON.parse(JSON.stringify(planToJson(p))), 100), p);
  assert.deepEqual(planFromJson({ land: [[500, 1], [3, 99]] }, 100), emptyPlan(100));
  assert.deepEqual(planFromJson(null, 100), emptyPlan(100));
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
    if (/\bfetch\(/.test(s)) assert.ok(["map/load.ts", "map/load.worker.ts", "sim/worker.ts", "weather/feeds.ts", "app/overlay.ts"].includes(f), `${f} calls fetch`);
  }
  assert.ok(!/tag/i.test(readFileSync("src/weather/feeds.ts", "utf8").replace(/\/\/.*/g, "")), "the weather code knows about tags");
});
