import { test } from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../src/app/charts.ts";
import { smooth } from "../src/app/trace.ts";
import { Fire, type FireInput, type Stats } from "../src/sim/fire.ts";
import { Land } from "../src/sim/land.ts";
import { packStep, routes } from "../src/sim/routes.ts";
import { moments, roundTimes, roundUp, speeds } from "../src/sim/story.ts";
import type { Weather } from "../src/sim/weather.ts";

const n = 200, cell = 10, start = Date.parse("2026-08-20T21:00Z");
const windy: Weather = { windSpeed: 8, windGust: 8, windFromDeg: 270, tempC: 32, rh: 12, solar: 500, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 70 };
const level = new Land(new Float32Array(n * n).fill(2000), n, cell, 40.78, -111.5);
const burn = (minutes: number, o: Partial<FireInput> = {}, starts: [number, number][] = [[40, 100]]) => {
  const f = new Fire({
    land: level, fuel: new Uint8Array(n * n).fill(145), tallCover: new Uint8Array(n * n), tallHeight: new Float32Array(n * n), canopyBase: new Float32Array(n * n),
    canopyDensity: new Float32Array(n * n), structures: [], hazards: [], seed: 3, start, embers: false, weather: () => windy, ...o,
  });
  for (const s of starts) f.ignite(...s);
  f.advance(minutes * 60);
  return f;
};
const steps = (r: Float32Array) => Array.from({ length: r.length / 4 }, (_, k) => ({ c: r[4 * k], r: r[4 * k + 1], t: r[4 * k + 2], jump: r[4 * k + 3] }));

test("the front's route goes from the start to the farthest cell, cell by cell, and never back in time", () => {
  const f = burn(40), [route] = routes(f), at = steps(route), end = at.at(-1)!;
  assert.deepEqual([at[0].c, at[0].r, at[0].t], [40, 100, 0]);
  assert.ok(end.c > 60 && Math.abs(end.r - 100) < 12, `downwind, to ${end.c}, ${end.r}`);
  let far = 0;
  for (let i = 0; i < n * n; i++) if (f.litAt[i] < Infinity) far = Math.max(far, Math.hypot((i % n) - 40, ((i / n) | 0) - 100));
  assert.ok(Math.hypot(end.c - 40, end.r - 100) >= 0.93 * far);
  for (let k = 1; k < at.length; k++) {
    assert.ok(at[k].t > at[k - 1].t, "later each step");
    assert.ok(Math.max(Math.abs(at[k].c - at[k - 1].c), Math.abs(at[k].r - at[k - 1].r)) <= 2 && !at[k].jump, "one move at a time");
    assert.equal(at[k].t, f.litAt[at[k].r * n + at[k].c]);
  }
});

test("a route across bare ground says an ember carried the fire", () => {
  // A strip 100 m wide that can't burn, right across the way.
  const fuel = new Uint8Array(n * n).fill(145);
  for (let i = 0; i < n * n; i++) if (i % n >= 60 && i % n < 70) fuel[i] = 99;
  const f = burn(45, { fuel, embers: true, settings: { emberRate: 3 } }), at = steps(routes(f)[0]);
  assert.ok(at.at(-1)!.c >= 70, "it got across");
  const over = at.findIndex((s) => s.c >= 70);
  assert.equal(at[over].jump, 1);
  assert.ok(at[over - 1].c < 60);
});

test("two starts give two routes, and keeping the last heads doesn't send one astray", () => {
  const f = burn(30, {}, [[40, 60], [50, 140]]), first = routes(f);
  assert.deepEqual(first.map((r) => [r[0], r[1]].join()).sort(), ["40,60", "50,140"]);
  const heads = first.map((r): [number, number] => [r[r.length - 4], r[r.length - 3]]);
  f.advance(300);
  for (const [k, r] of routes(f, heads).entries()) assert.ok(Math.hypot(r[r.length - 4] - heads[k][0], r[r.length - 3] - heads[k][1]) < 25);
  assert.deepEqual(routes(burn(0, {}, [])), []);
});

test("steps across and down survive packing", () => {
  for (const [c, r] of [[0, 1], [-1, 0], [-250, 249], [250, -249], [1, -1]]) {
    const v = packStep(c, r);
    assert.deepEqual([v >> 16, (v << 16) >> 16], [c, r]);
  }
});

test("a zigzag route is evened out, keeps its ends, and doesn't smear a jump", () => {
  const r = new Float32Array(4 * 60);
  for (let k = 0; k < 60; k++) r.set([k < 30 ? k : k + 40, k % 2, 60 * k, k === 30 ? 1 : 0], 4 * k);
  const s = smooth(r, (c, q) => [10 * c, 10 * q]);
  assert.deepEqual([s[0].x, s[0].z, s.at(-1)!.x, s.at(-1)!.z], [0, 0, 990, 10]);
  assert.ok(s.slice(8, 20).every((p) => p.z > 3 && p.z < 7));
  const jump = s.findIndex((p) => p.jump);
  assert.deepEqual([s[jump - 1].x, s[jump].x], [290, 700]);
  assert.ok(s.every((p, k) => !k || p.far > s[k - 1].far));
});

const st = (o: Partial<Stats>): Stats => ({ t: 0, burnedHa: 0, crownHa: 0, flamingCells: 1, homes: 0, homesLost: 0, homesThreatened: 0, homesCutOff: 0, spotFires: 0, fastest: 0, tallest: 0, leftMap: false, line: 0, contained: 0, ...o });

test("only the moments that matter are marked, in order, and nothing is lost from the list", () => {
  const wind = (t: number, speed: number, from: number) => ({ t, kind: "weather" as const, text: "Wind", wind: [speed, from] as [number, number] });
  const events = [
    { t: 0, kind: "start" as const, text: "Fire started", col: 1, row: 2 },
    wind(600, 5, 200), wind(1200, 6.5, 200), wind(1800, 8, 205), wind(2400, 9.2, 205), wind(3000, 9, 270),
    { t: 700, kind: "structure" as const, text: "An outbuilding caught fire from embers" },
    { t: 800, kind: "structure" as const, text: "A home caught fire from embers" }, { t: 900, kind: "structure" as const, text: "A home caught fire from flames nearby" },
    { t: 1000, kind: "spot" as const, text: "Embers" }, { t: 1100, kind: "spot" as const, text: "Embers" },
  ];
  const stats = Array.from({ length: 101 }, (_, k) => st({ t: 60 * k, burnedHa: k <= 40 ? 2 * k : 80, homesLost: Math.min(12, k), flamingCells: k < 60 ? 5 : 0 }));
  const all = moments(events, stats), key = all.filter((m) => m.key);
  assert.ok(events.every((e) => all.some((m) => m.t === e.t && m.kind === e.kind)));
  assert.deepEqual(key.map((m) => `${m.t} ${m.text}`), [
    "0 Fire started", "180 10 acres burned", "600 10 homes lost", "800 The first home caught fire from embers", "1000 Embers",
    "1260 100 acres burned", "2400 Wind", "3000 Wind", "3600 The last flames went out",
  ]);
  assert.equal(all.find((m) => m.t === 0)!.row, 2);
});

test("speeds are evened out without changing their level", () => {
  const s = speeds(Array.from({ length: 60 }, (_, k) => st({ t: 60 * k, fastest: k % 2 ? 2 : 0 })));
  assert.equal(s.length, 60);
  assert.ok(s.every((v) => v > 0.7 && v < 1.3), `${[...s].map((v) => v.toFixed(2))}`);
  assert.deepEqual([...speeds([st({ fastest: 3 })])], [3]);
});

test("times on the map are round on the clock there, and few", () => {
  const at = Date.parse("2026-08-20T18:20-06:00"), say = (t: number) => new Date(at + t * 1000 - 6 * 3600e3).toISOString().slice(11, 16);
  assert.deepEqual(roundTimes(at, 0, 3 * 3600, 4).map(say), ["19:00", "20:00", "21:00"]);
  assert.deepEqual(roundTimes(at, 0, 30 * 60, 4).map(say), ["18:30", "18:40"]);
  assert.deepEqual(roundTimes(at, 0, 22 * 3600, 4).map(say), ["00:00", "06:00", "12:00"]);
  for (let h = 1; h <= 24; h++) assert.ok(roundTimes(at, 0, h * 3600, 4).length <= 5);
});

test("a chart reads between its points, and its scale ends on a round number", () => {
  const d = { x: [0, 10, 20], y: [0, 100, 50] };
  assert.deepEqual([-5, 0, 5, 15, 99].map((x) => valueAt(d, x)), [0, 0, 50, 75, 50]);
  assert.deepEqual([0.3, 1, 7, 12, 480, 2400].map(roundUp), [0.5, 1, 10, 20, 500, 2500]);
});
