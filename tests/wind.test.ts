import { test } from "node:test";
import assert from "node:assert/strict";
import { seasonalMoisture } from "../src/sim/moisture.ts";
import { TerrainWind, towardAngle, windAtFlames } from "../src/sim/wind.ts";
import { parseHours, weatherAt } from "../src/weather/feeds.ts";
import { readMap } from "../src/map/readFiles.ts";

const n = 256, cell = 20;
const grid = (f: (x: number, y: number) => number) => {
  const e = new Float32Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) e[r * n + c] = f((c - n / 2 + 0.5) * cell, (n / 2 - r - 0.5) * cell);
  return e;
};
const mid = (n / 4) * (n / 2) + n / 4; // centre of the wind grid
const east = 0, north = Math.PI / 2;

test("level ground leaves the wind alone", () => {
  const w = new TerrainWind(grid(() => 2000), n, cell);
  const [u, v] = w.at(mid, 5, towardAngle(270));
  assert.ok(Math.abs(u - 5) < 1e-3 && Math.abs(v) < 1e-3);
});

test("wind over a ridge speeds up by 2h/L at the crest", () => {
  const h = 60, L = 400; // height h / (1 + (x/L)^2), running north-south
  const w = new TerrainWind(grid((x) => h / (1 + (x / L) ** 2)), n, cell);
  const [u, v] = w.at(mid, 1, east);
  const want = 1 + (2 * h) / L;
  assert.ok(Math.abs(u - want) < 0.05, `crest wind ${u}, theory ${want}`);
  assert.ok(Math.abs(v) < 0.02);
  const foot = w.at(mid - 20, 1, east)[0]; // 800 m upwind, in the slow air at the foot
  assert.ok(foot < 1, `foot ${foot}`);
  const along = w.at(mid, 1, north);
  assert.ok(Math.abs(along[1] - 1) < 0.05, "wind along the ridge hardly changes");
});

test("a round hill turns the wind around it, evenly on both sides", () => {
  const w = new TerrainWind(grid((x, y) => 80 * Math.exp(-(x * x + y * y) / (2 * 300 * 300))), n, cell);
  const up = w.at(mid - 8 - 8 * w.m, 1, east), down = w.at(mid - 8 + 8 * w.m - w.m, 1, east);
  assert.ok(up[1] > 0.005 && down[1] < -0.005, `north side ${up[1]}, south side ${down[1]}`);
});

test("breezes blow up a sunny slope and down a dark one, and a gale hides them", () => {
  const w = new TerrainWind(grid((x) => 100 * Math.tanh(x / 300)), n, cell); // rises to the east
  assert.ok(w.at(mid, 0, 0, 900)[0] > 0.8);
  assert.ok(w.at(mid, 0, 0, 0)[0] < -0.4);
  assert.ok(Math.abs(w.at(mid, 15, north, 900)[0] - w.at(mid, 15, north)[0]) < 0.3);
});

test("the real canyon gets a full, finite wind field with believable extremes", () => {
  const map = readMap();
  const w = new TerrainWind(map.elev, map.meta.grid.px, map.meta.grid.cell_m);
  for (const from of [0, 90, 225]) {
    const f = w.field(10, towardAngle(from));
    let sum = 0, max = 0;
    for (let j = 0; j < f.length; j += 2) {
      const s = Math.hypot(f[j], f[j + 1]);
      assert.ok(Number.isFinite(s) && s >= 1 && s <= 20.01, `wind ${s}`);
      sum += s;
      max = Math.max(max, s);
    }
    const mean = sum / (f.length / 2);
    assert.ok(mean > 7 && mean < 12 && max > 13, `from ${from}: mean ${mean}, max ${max}`);
  }
});

test("trees shelter the flames", () => {
  assert.ok(windAtFlames(1, 0.8, 50) < 0.2);
  assert.ok(windAtFlames(6, 0, 0) > 0.45);
});

test("hourly weather is read, blended and turned into live fuel moisture", () => {
  const N = 24 * 23;
  const time = Array.from({ length: N }, (_, i) => new Date(Date.UTC(2026, 5, 1) + i * 3600e3).toISOString().slice(0, 16));
  const fill = (v: number) => time.map(() => v);
  const h = parseHours({
    time, temperature_2m: fill(12), relative_humidity_2m: fill(50), wind_speed_10m: fill(3), wind_gusts_10m: fill(2),
    wind_direction_10m: time.map((_, i) => (i % 2 ? 10 : 350)), snow_depth: fill(0), precipitation: fill(0), shortwave_radiation: fill(500),
  }, 40.8);
  assert.equal(h.length, N);
  assert.equal(h[5].w.windGust, 3, "gusts are never below the mean wind");
  assert.ok(h[N - 1].w.liveHerb > 80 && h[N - 1].w.liveWoody > 130, `mild June plants are green, got ${h[N - 1].w.liveHerb}`);
  const w = weatherAt(h, new Date(h[0].time.getTime() + 1800e3));
  assert.ok(Math.min(w.windFromDeg, 360 - w.windFromDeg) < 1e-6, "350 to 10 passes through north");
});

test("oak is in leaf in August and dry by October, whatever the weather", () => {
  const at = (day: string) => seasonalMoisture(new Date(day + "T12:00Z"));
  assert.ok(at("2026-05-20").woody > 150 && at("2026-08-15").woody > 80 && at("2026-08-15").woody < 100);
  assert.ok(at("2026-10-15").woody < at("2026-08-15").woody && at("2026-08-15").herb < 40);
  const step = Math.abs(at("2026-07-31").woody - at("2026-08-01").woody);
  assert.ok(step < 3, "no jump between months");
});
