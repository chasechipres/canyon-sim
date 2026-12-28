import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Arrival, lit } from "../src/app/arriving.ts";
import { readMeta } from "../src/map/readFiles.ts";
import { lens, stamp } from "../src/scene/opening.ts";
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

test("people can move once the canyon is here and smooth, and nobody is kept out for good", () => {
  /** When it opens, s, and how. */
  const opens = (dt: (t: number) => number, at: (t: number) => [boolean, number]) => {
    const it = new Arrival();
    for (let t = 0; ; ) {
      t += dt(t);
      const how = it.turn(dt(t), ...at(t));
      if (how) return { t, how };
    }
  };
  const often = () => 1 / 60;
  const quick = opens(often, (t) => [t > 4, t]);
  assert.ok(quick.how === "ready" && quick.t > 4.5 && quick.t < 4.7, `after ${quick.t} s, with everything there after 4`);
  const jerky = opens((t) => (t > 4 && t < 6 && t % 0.5 < 0.1 ? 0.1 : 1 / 60), (t) => [t > 4, t]);
  assert.ok(jerky.how === "ready" && jerky.t > 6 && jerky.t < 7, `after ${jerky.t} s, with pictures late until 6`);
  assert.ok(opens(() => 0.2, (t) => [t > 3, t]).t < 8.5, "a device that's always slow");
  const stuck = opens(often, (t) => [false, Math.min(t, 5)]);
  assert.ok(stuck.how === "late" && stuck.t < 15.1, "a file that never comes");
  const slow = opens(often, (t) => [false, t]);
  assert.ok(slow.how === "late" && slow.t > 39 && slow.t < 40.1, "a very slow line");
});

test("the loading screen's drawing is of today's opening view and map", () => {
  const svg = readFileSync(new URL("../src/app/opening.svg", import.meta.url), "utf8");
  assert.equal(svg.match(/data-of="([^"]*)"/)?.[1], stamp(readMeta()), "run npm run opening");
  assert.ok(lens(0.46) === 55 && lens(2.2) === 40 && Math.abs(lens(1) - 47.5) < 1e-9);
});
test("lines light up file by file, and never all of them before it opens", () => {
  assert.ok(lit(0, 300) > 0 && lit(150, 300) > lit(149, 300));
  assert.ok(lit(900, 300) < 1);
});
