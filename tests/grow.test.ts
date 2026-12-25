import { test } from "node:test";
import assert from "node:assert/strict";
import { add, litAt, movedFrame, movedStep, noFire } from "../src/sim/frame.ts";
import type { Meta } from "../src/map/decode.ts";
import { readMap } from "../src/map/readFiles.ts";
import { cellAt } from "../src/map/scenario.ts";
import { homeOf, infoOf, shiftBetween, squaresIn, widened, type Window } from "../src/map/window.ts";
import type { Fire } from "../src/sim/fire.ts";
import { NEVER, type Step } from "../src/sim/messages.ts";
import { Rig } from "../src/sim/rig.ts";
import { shiftWinds } from "../src/sim/windField.ts";

const none = { west: false, north: false, east: false, south: false };
const m = { size_m: 12000, square_m: 3000, grid: { px: 1200, cell_m: 10 }, whole: [-15000, -6000, 12000, 12000] } as unknown as Meta;

test("a window grows only where it's asked to, and only as far as the map goes", () => {
  const home: Window = { x: -3000, y: -3000 }, one = widened(m, home, { ...none, north: true, east: true })!;
  assert.deepEqual(one, { x: -3000, y: -3000, wide: 15000, tall: 15000, from: home });
  assert.equal(widened(m, one, { ...none, north: true, east: true }), null, "that's where the map ends");
  const two = widened(m, one, { ...none, west: true, north: true })!;
  assert.deepEqual([two.x, two.y, two.wide, two.tall], [-6000, -3000, 18000, 15000]);
  assert.equal(homeOf(two), home);
  assert.deepEqual(shiftBetween(m, home, two), { dc: 300, dr: 300 });
  // The same place, looked up in both.
  const [c, r] = cellAt(infoOf(m, home), 4005, 2005), [c2, r2] = cellAt(infoOf(m, two), 7005, 2005);
  assert.deepEqual([c2 - c, r2 - r], [300, 300]);
  assert.equal(squaresIn(m, two).length, 30);
  assert.deepEqual([squaresIn(m, two)[0], squaresIn(m, two)[29]], ["3-0", "8-4"]);
});

test("a fire near the edge of its window carries on past it, as if the room had been there all along", () => {
  const weather = { windSpeed: 13, windGust: 20, windFromDeg: 250, tempC: 33, rh: 8, solar: 500, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 70 };
  const run = { seed: 4, start: Date.parse("2026-08-20T14:00-06:00"), weather: () => weather, settings: { engines: 6, firstCrews: 30 } };
  const home: Window = { x: -3000, y: -3000 }, small = readMap(home), { meta } = small, from = new Rig(small), at = (w: Window) => cellAt(infoOf(meta, w), 6700 - w.x, 4200 - w.y);
  const to = widened(meta, home, { ...none, east: true })!, rig = new Rig(readMap(to), undefined, from), HOURS = 5;
  const kept = [0, 500, 1199].map((r) => from.land.wind.at(from.land.wind.index(r * 1200 + 700), 9, 1)), now = [0, 500, 1199].map((r) => rig.land.wind.at(rig.land.wind.index(r * 1500 + 700), 9, 1));
  assert.deepEqual(now, kept, "the wind where the fire already was doesn't change");

  let grown: Fire = from.fire(run), when = 0;
  grown.ignite(...at(home));
  while (grown.t < HOURS * 3600) {
    grown.advance(60);
    if (when || !grown.nearEdge(200).east) continue;
    when = grown.t;
    grown = rig.grow(grown, from, run);
  }
  assert.ok(when > 0 && when < (HOURS - 1) * 3600, `it grew at ${when / 60} min`);
  assert.ok(grown.touched.c1 > 1210, `the fire only reached column ${grown.touched.c1}`);
  assert.equal(grown.stats().leftMap, false);

  const whole = rig.fire(run);
  whole.ignite(...at(to));
  whole.advance(HOURS * 3600);
  assert.deepEqual(grown.stats(), whole.stats());
  assert.deepEqual(grown.litAt, whole.litAt);
  assert.deepEqual(grown.events, whole.events);
});

test("what's on screen stays put when the window grows", () => {
  const step = (t: number, col: number): Step => ({ type: "step", run: 1, grown: 0, t, n: 10, rows: 8, cells: new Int32Array([6 * 10 + col]), lit: new Float32Array([t - 1]), look: new Uint8Array([1, 2, 3, 4]), structLit: new Float32Array([10, 20]), cutOffAt: new Float32Array([NEVER, 30]), tankAt: new Float32Array(0), stats: [], events: [{ t: 0, kind: "start", text: "", col, row: 6 }], shifts: [{ t: 300, there: { engines: 1, crews: 0, dozers: 0, aircraft: 0 }, day: true, open: true, stuck: [], built: [0, col, 6] }] });
  const by = { n: 310, rows: 12, dc: 300, dr: 0, building: [2, 0], of: 4 }, was = noFire(1, 10, 8);
  add(was, step(60, 5));
  const f = movedFrame(was, by), g = movedStep(step(120, 7), by);
  add(f, g); // sent just before the window grew
  assert.deepEqual([f.box, f.count, litAt(f, 305, 6), litAt(f, 307, 6), litAt(f, 5, 6)], [{ c: 305, r: 6, w: 3, h: 1 }, 2, 59, 119, NEVER]);
  assert.deepEqual([...f.look.subarray(4 * (6 * 310 + 307), 4 * (6 * 310 + 308))], [1, 2, 3, 4]);
  assert.deepEqual([g.events[0].col, g.events[0].row], [307, 6]);
  assert.deepEqual(g.shifts[0].built, [0, 307, 6]);
  assert.deepEqual([...g.structLit], [20, NEVER, 10, NEVER].map(Math.fround));
  const winds = { times: [0], fields: [{ cols: 2, rows: 2, place: [1, 0.01, 0.002, 2, 0.003, 0.01] as [number, number, number, number, number, number], speed: [], gust: [], fromDeg: [] }] };
  const [a, b, c, d, e, h] = shiftWinds(winds, 300, 100).fields[0].place, spot = (p: number[], col: number, row: number) => [p[0] + p[1] * col + p[2] * row, p[3] + p[4] * col + p[5] * row];
  spot([a, b, c, d, e, h], 340, 170).forEach((v, k) => assert.ok(Math.abs(v - spot(winds.fields[0].place, 40, 70)[k]) < 1e-9));
});
