import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Arrival } from "../src/app/arriving.ts";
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

test("the loading sign goes once moving around is smooth, and never stays for good", () => {
  /** Seconds until it goes. */
  const after = (dt: number, at: (t: number) => [boolean, boolean]) => {
    const it = new Arrival();
    for (let t = dt; ; t += dt) if (it.turn(dt, ...at(t))) return t;
  };
  const quick = after(1 / 60, (t) => [t > 3, t > 4]);
  assert.ok(quick > 4.4 && quick < 4.7, `after ${quick} s, with everything there after 4`);
  assert.ok(after(1 / 60, (t) => [t > 3, false]) < 11.2, "someone on the move, for whom ground is always on its way");
  assert.ok(after(0.2, (t) => [t > 3, true]) < 11.5, "a device that's always slow");
  assert.ok(after(1 / 60, () => [false, false]) < 45.1, "a file that never comes");
});
