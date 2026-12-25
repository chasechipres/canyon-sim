// The rain simulation: no water lost, numbers as published, and floods the size the USGS expects.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { test } from "node:test";
import { decode } from "fast-png";
import { readMap } from "../src/map/readFiles.ts";
import { windowAt } from "../src/map/window.ts";
import { NESTED, atlasStorm, depth, listed, type Atlas14 } from "../src/sim/rain/atlas14.ts";
import { packBeds, readBeds } from "../src/sim/rain/beds.ts";
import { Creeks } from "../src/sim/rain/creek.ts";
import { headFor, overRoad, through } from "../src/sim/rain/culverts.ts";
import { drains, upstream } from "../src/sim/rain/drains.ts";
import { Basin, Flood, Tally, type FloodFrame } from "../src/sim/rain/flood.ts";
import { NO_PLAN, depthAt, flowsAt, pondSites } from "../src/sim/rain/protect.ts";
import { flowAt } from "../src/sim/rain/section.ts";
import { OAK, PAVED, SAGE, TABLE, curveNumber, runoff, wetter } from "../src/sim/rain/soak.ts";
import { fallen, liftAt, plainStorm, rateAt, total } from "../src/sim/rain/storm.ts";
import { areaOf, expected } from "../src/sim/rain/usgs.ts";

const file = (f: string) => readFileSync(new URL(`../data/${f}`, import.meta.url));
const json = <T>(f: string) => JSON.parse(file(f).toString()) as T;
const near = (a: number, b: number, off: number, what = "") => assert.ok(Math.abs(a - b) <= off, `${what} ${a} isn't within ${off} of ${b}`);
const atlas = json<Atlas14>("atlas14.json"), CFS = 35.3147;

const beds = readBeds(new Uint8Array(gunzipSync(file("creeks.bin"))), 1500);
let made: Basin | undefined;
function canyon() {
  if (!made) {
    const { meta } = readMap(), w = windowAt(meta, ...meta.focus), soil = json<{ mixes: (number[] | null)[] }>("soil.json");
    assert.equal(meta.elev.base_m, 1500);
    made = new Basin(meta, w, readMap(w), json("wet-places.json"), { cell: decode(file("soil.png")).data as Uint8Array, mixes: soil.mixes }, beds);
  }
  return made;
}

test("water runs downhill to an edge, out of hollows too, and every cell is counted once", () => {
  const n = 40, elev = Float32Array.from({ length: n * n }, (_, i) => 100 - Math.floor(i / n) + ((i * 7919) % 13) / 10);
  elev[20 * n + 20] = 10; // a pit
  const d = drains(elev, n, 10);
  assert.deepEqual([...d.cell].sort((a, b) => a - b), [...elev.keys()]);
  let out = 0;
  d.down.forEach((to, q) => (to < 0 ? (out += d.area[q]) : assert.ok(to > q)));
  assert.equal(out, n * n);
});

test("curve numbers are the tables', and runoff follows them", () => {
  assert.deepEqual(TABLE[OAK].slice(1), [30, 41, 48]);
  assert.deepEqual(TABLE[SAGE].slice(1), [51, 63, 70]);
  near(curveNumber(SAGE, [0, 0, 1, 0], 0.05), 63, 0.01, "at the 5% slope the tables are for");
  assert.ok(curveNumber(SAGE, [0, 0, 1, 0], 0.4) > 64 && curveNumber(SAGE, [0, 0, 1, 0], 0.4) < 70);
  assert.equal(curveNumber(PAVED, [0, 0, 1, 0], 0.4), 92);
  assert.ok(wetter(63, "dry") < 63 && wetter(63, "soaked") > 63);
  near(runoff(3 * 25.4, 70) / 25.4, 0.714, 0.001); // 3 inches on 70: S 4.286, (3 - 0.857)^2 / (3 + 3.429)
  assert.equal(runoff(5, 60), 0);
  for (let cn = 31; cn < 100; cn++) assert.ok(runoff(50, cn) >= runoff(50, cn - 1));
});

test("storms are NOAA's amounts where it gives them, and in order between", () => {
  near(depth(atlas, 100, 60) / 25.4, 1.72, 1e-9);
  near(depth(atlas, 10, 1440, 2) / 25.4, atlas.places[2].inches[9][3], 1e-9);
  assert.ok(listed(atlas, 100, 60) && !listed(atlas, 150, 60) && !listed(atlas, 100, 90));
  for (const p of [0, 1, 2]) for (const mins of [5, 20, 45, 90, 300, 1000]) {
    for (const [a, b] of [[1, 1.5], [1.5, 7], [7, 80], [80, 150], [150, 1000]]) assert.ok(depth(atlas, a, mins, p) < depth(atlas, b, mins, p));
    assert.ok(depth(atlas, 70, mins, p) < depth(atlas, 70, mins * 1.3, p));
    assert.ok(depth(atlas, 70, mins, p, "low") < depth(atlas, 70, mins, p) && depth(atlas, 70, mins, p) < depth(atlas, 70, mins, p, "high"));
  }
  for (const mins of [15, 60, 200, 1440]) {
    const s = atlasStorm(atlas, 100, mins);
    near(total(s), depth(atlas, 100, mins), 0.01, `${mins} minutes`);
    if (mins <= NESTED) near(Math.max(...s.mm), depth(atlas, 100, 5), 0.01, "the heaviest 5 minutes");
    else assert.ok(Math.max(...s.mm) < depth(atlas, 100, 5));
    near(fallen(s, 1e9), total(s), 1e-6);
  }
  // Half a day has NOAA's own table: 55.9% of the rain is down in the first 8.3% of the time.
  const half = atlasStorm(atlas, 100, 720);
  near(fallen(half, 0.083 * 720 * 60) / total(half), 0.559, 0.002);
  near(fallen(half, 0.25 * 720 * 60) / total(half), 0.979, 0.002);
  const day = atlasStorm(atlas, 100, 1440);
  near(liftAt(day, 1000), 1, 1e-9);
  near(liftAt(day, 3000), 3.96 / 3.19, 0.01, "a day's rain is heavier on the high ground");
  const plain = plainStorm(40, 60);
  near(total(plain), 40, 1e-6);
  assert.equal(rateAt(plain, 3601), 0);
});

test("pipes and roads carry more the deeper the water", () => {
  near(headFor(through(1, 36), 36), 1, 1e-6);
  // Water as high as the top of a 24 inch pipe pushes 10 to 13 cubic feet a second through it.
  const q = through(24 * 0.0254, 24) * CFS;
  assert.ok(q > 10 && q < 13, `${q}`);
  assert.ok(through(1, 48) > through(1, 24) && through(1, 0) === 0);
  assert.ok(overRoad([0.1, 0, 0.1], 10, 0.3) > overRoad([0.1, 0, 0.1], 10, 0.15));
  const ditch = { step: 1, ground: [3, 2, 1, 0, 1, 2, 3] };
  assert.ok(flowAt(ditch, 3, 2, 0.05) > 2 * flowAt(ditch, 3, 1, 0.05) && flowAt(ditch, 3, 0, 0.05) === 0);
});

test("not a drop is lost on the way down the canyon", () => {
  const { ground, mouth } = canyon(), ponds = pondSites(ground, mouth, 4);
  assert.equal(ponds.length, 4);
  const c = new Creeks(ground, atlasStorm(atlas, 100, 60), "soaked", upstream(ground, mouth), ponds);
  for (let k = 0; k < 120; k++) c.step();
  assert.ok(c.ran > 10000);
  near((c.left + c.standing) / c.ran, 1, 1e-3);
});

test("the canyon's flood is the size the USGS expects, and ponds hold some of it back", () => {
  const { ground, mouth } = canyon(), part = upstream(ground, mouth), km2 = (ground.area[mouth] * 100) / 1e6;
  near(km2, 7.16, 0.05);
  near(areaOf(expected(km2, 100).flow), km2, 0.01);
  const flood = (years: number, mins: number, ponds = 0) => {
    const c = new Creeks(ground, atlasStorm(atlas, years, mins), "dry", part, pondSites(ground, mouth, ponds));
    let peak = 0;
    while (c.t < (mins + 100) * 60) {
      c.step();
      peak = Math.max(peak, c.flowAt(mouth));
    }
    return peak;
  };
  const e = expected(km2, 100), hour = flood(100, 60), three = flood(100, 180);
  for (const q of [hour, three, flood(100, 1440)]) assert.ok(q > e.low && q < e.high, `${(q * CFS).toFixed(0)} against ${(e.low * CFS).toFixed(0)} to ${(e.high * CFS).toFixed(0)} cubic feet a second`);
  assert.ok(flood(10, 60) < hour);
  assert.ok(flood(100, 180, 6) < 0.8 * three);
});

test("bigger pipes and a raised road never make a road flood sooner", () => {
  const { spots } = canyon();
  assert.ok(spots.length > 1000 && spots.some((s) => s.under));
  for (const s of spots) {
    const now = flowsAt(s, NO_PLAN), big = flowsAt(s, { ...NO_PLAN, culverts: 48 }), up = flowsAt(s, { ...NO_PLAN, raised: true }), clogged = flowsAt(s, { ...NO_PLAN, culverts: 0 });
    now.forEach((q, j) => assert.ok((!j || q >= now[j - 1]) && big[j] >= q && up[j] >= q && clogged[j] <= q));
  }
  const flows = flowsAt(spots[0], NO_PLAN);
  assert.equal(depthAt(flows, 0), 0);
  assert.equal(depthAt(flows, 1e6), 3);
});

test("a storm cuts homes off and lets them out again, and a raised road spares some", () => {
  const { basin: { info: { n, rows } }, flood } = (() => {
    const basin = canyon();
    // A heavier storm than any, so few steps are enough.
    const flood = new Flood(basin, { storm: { step: 5, mm: [12, 20, 12] }, wet: "dry" });
    while (!flood.done) flood.step();
    return { basin, flood };
  })();
  const run = (plan: Partial<typeof NO_PLAN>) => {
    const frames: FloodFrame[] = [], t = new Tally(flood, { ...NO_PLAN, ...plan });
    while (!t.catchUp((f) => frames.push(f), 5)); // in turns, as the worker does
    return { frames, result: t.result() };
  };
  const as = run({}), raised = run({ raised: true }), ponds = run({ ponds: 6 });
  assert.equal(as.frames.length, flood.end / flood.every + 1);
  as.frames.forEach((f, k) => {
    assert.equal(f.t, k * flood.every);
    assert.ok(f.shut.every((i) => i < n * rows));
  });
  assert.ok(as.result.cutOff > 0 && as.frames[0].cutOff === 0);
  assert.equal(as.result.cutOff >= Math.max(...as.frames.map((f) => f.cutOff)), true);
  assert.ok(as.result.first > 0 && as.result.longest > 0 && as.result.longest * 60 <= flood.end);
  assert.ok(raised.result.cutOff < as.result.cutOff);
  assert.ok(ponds.result.peak < as.result.peak);
  assert.equal(raised.result.peak, as.result.peak);
});

test("creek beds are kept closely enough, and never run uphill", () => {
  const again = readBeds(packBeds(beds.slice(0, 500), 1500), 1500);
  again.forEach((b, k) => {
    assert.equal(b.cell, beds[k].cell);
    near(b.z, beds[k].z, 0.021);
    near(b.x, beds[k].x, 0.1);
  });
  const some = new Set([beds[3].cell, beds[90].cell]);
  assert.equal(readBeds(packBeds(beds.slice(0, 500), 1500), 1500, (c) => some.has(c)).length, 2);
  const { lines: l } = canyon();
  assert.ok(l.x.length > 10000);
  let up = 0;
  l.next.forEach((to, k) => (up += to >= 0 && l.z[to] > l.z[k] + 0.1 ? 1 : 0));
  assert.ok(up < l.x.length / 200, `${up} of ${l.x.length} points run uphill`);
});
