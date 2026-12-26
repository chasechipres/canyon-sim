import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { canyonTime, clock, degF } from "../src/app/dom.ts";

test("temperatures and times as people there read them, in summer and winter", () => {
  assert.equal(degF(-3), "27°F");
  assert.match(clock(canyonTime("2026-07-04", 18)), /6:00/);
  assert.match(clock(canyonTime("2026-01-04", 18)), /6:00/);
});

test("nothing the app knows can be sent out: it only ever fetches", () => {
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
  for (const f of files) {
    const s = readFileSync(`src/${f}`, "utf8");
    assert.ok(!/XMLHttpRequest|sendBeacon|WebSocket|method:\s*["']P(OST|UT)|EventSource/.test(s), `${f} can send data out`);
    if (/\bfetch\(/.test(s)) assert.ok(["map/files.ts", "map/load.ts", "map/load.worker.ts", "weather/feeds.ts", "scene/models.ts"].includes(f), `${f} calls fetch`);
  }
});
