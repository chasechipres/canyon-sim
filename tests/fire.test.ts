import { test } from "node:test";
import assert from "node:assert/strict";
import { Fire, UNBURNED, type FireInput, type Structure } from "../src/sim/fire.ts";
import { Access } from "../src/sim/access.ts";
import { Land } from "../src/sim/land.ts";
import type { Weather } from "../src/sim/weather.ts";
import { thinned } from "../src/map/scenario.ts";
import type { Road } from "../src/map/decode.ts";

const n = 120, cell = 10, start = Date.parse("2026-08-20T21:00Z");
const calm: Weather = { windSpeed: 0, windGust: 0, windFromDeg: 270, tempC: 30, rh: 15, solar: 0, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 80 };
const west: Weather = { ...calm, windSpeed: 6, windGust: 6 };
const level = new Land(new Float32Array(n * n).fill(2000), n, cell, 40.78, -111.5);
const all = (v: number) => new Uint8Array(n * n).fill(v);
const make = (weather: Weather | ((t: number) => Weather), o: Partial<FireInput> = {}) =>
  new Fire({
    land: level, fuel: all(102), tallCover: all(0), tallHeight: new Float32Array(n * n), canopyBase: new Float32Array(n * n),
    canopyDensity: new Float32Array(n * n), structures: [], hazards: [], seed: 7, start, embers: false,
    weather: typeof weather === "function" ? weather : () => weather, ...o,
  });
/** Metres burned from a cell in one direction. */
const reach = (f: Fire, c0: number, r0: number, dc: number, dr: number) => {
  let k = 0;
  while (f.state[(r0 + dr * (k + 1)) * n + c0 + dc * (k + 1)]) k++;
  return k * cell * Math.hypot(dc, dr);
};
const home = (col: number, row: number, o: Partial<Structure> = {}): Structure => ({ kind: "home", cells: [row * n + col], col, row, hardened: false, clearEdge: false, ...o });

test("no wind on level ground burns a circle at the Rothermel rate", () => {
  const f = make(calm);
  f.ignite(60, 60);
  f.advance(300 / f.headRate(60 * n + 60));
  for (const [c, r] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1]]) {
    const d = reach(f, 60, 60, c, r);
    assert.ok(Math.abs(d - 300) <= 25, `${d} m toward ${c},${r}, expected 300`);
  }
});

test("wind carries the head downwind at its rate, with a slow back", () => {
  const steady = make(west);
  steady.ignite(30, 60);
  const rate = steady.headRate(60 * n + 30);
  steady.advance(400 / rate);
  const head = reach(steady, 30, 60, 1, 0);
  assert.ok(Math.abs(head - 400) <= 60, `head ${head}`);
  assert.ok(reach(steady, 30, 60, -1, 0) < head / 4);
});

test("a wind shift only speeds the fire up from then on, not back in time", () => {
  // 50 minutes of calm, then wind. The first minute of wind may add a minute's run, not 50.
  const f = make((t) => (t < 3000 ? calm : { ...west, windSpeed: 12, windGust: 12 }), { fuel: all(121) });
  f.ignite(20, 60);
  f.advance(2990);
  const before = reach(f, 20, 60, 1, 0);
  f.advance(70);
  const ran = reach(f, 20, 60, 1, 0) - before, most = f.headRate(60 * n + 100) * 1.3 * 70 + 2 * cell;
  assert.ok(ran <= most, `ran ${ran} m in a minute, can't be more than ${most}`);
});

test("fire never outruns the wind, even in tall hay in a gale", () => {
  const f = make({ ...west, windSpeed: 25, windGust: 35, rh: 5, tempC: 38 }, { fuel: all(109) });
  f.ignite(30, 60);
  f.advance(60);
  const { fastest } = f.stats();
  assert.ok(fastest > 3 && fastest < 25, `${fastest} m/s`);
});

test("gusts in otherwise calm air give real numbers", () => {
  const f = make({ ...calm, windGust: 8 }, { embers: true });
  f.ignite(60, 60);
  f.advance(1800);
  const s = f.stats();
  assert.ok(Object.values(s).every((v) => typeof v === "boolean" || Number.isFinite(v)), JSON.stringify(s));
  assert.ok(s.burnedHa > 0.1);
});

test("fire runs uphill, and one long step equals many short ones", () => {
  const elev = Float32Array.from({ length: n * n }, (_, i) => 2000 + (i % n) * cell * 0.4);
  const land = new Land(elev, n, cell, 40.78, -111.5);
  const go = (parts: number) => {
    const f = make(calm, { land });
    f.ignite(60, 60);
    for (let k = 0; k < parts; k++) f.advance(1800 / parts);
    return f;
  };
  const a = go(1), b = go(40);
  assert.ok(reach(a, 60, 60, 1, 0) > 2 * reach(a, 60, 60, -1, 0));
  assert.ok(Math.abs(a.stats().burnedHa - b.stats().burnedHa) <= 0.03 * a.stats().burnedHa + 0.02, `${a.stats().burnedHa} vs ${b.stats().burnedHa}`);
});

test("a cleared line one cell wide holds surface fire without embers", () => {
  const fuel = all(102);
  for (let r = 0; r < n; r++) fuel[r * n + 70] = 99;
  const f = make(west, { fuel });
  f.ignite(30, 60);
  f.advance(3 * 3600);
  for (let r = 0; r < n; r++) for (let c = 71; c < n; c++) assert.equal(f.state[r * n + c], UNBURNED);
});

test("embers cross that line in strong wind", () => {
  const fuel = all(147);
  for (let r = 0; r < n; r++) fuel[r * n + 70] = 99;
  let over = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const f = make({ ...west, windSpeed: 11, windGust: 16, solar: 700 }, { fuel, embers: true, seed });
    f.ignite(30, 60);
    f.advance(3600);
    if (f.state.some((v, i) => v && i % n > 75)) over++;
  }
  assert.ok(over >= 4, `${over} of 6`);
});

test("snow and soaking rain stop fire", () => {
  for (const w of [{ ...calm, snowDepth: 0.3 }, { ...calm, rain: 4, rh: 95 }]) {
    const f = make(w, { before: Array.from({ length: 24 }, (_, i) => ({ time: new Date(start - (24 - i) * 3600e3), w })) });
    f.ignite(60, 60);
    f.advance(1800);
    assert.ok(f.stats().burnedHa <= 0.01);
  }
});

test("dense conifers over burning brush crown; the same stand thinned doesn't", () => {
  const f32 = (v: number) => new Float32Array(n * n).fill(v);
  const run = (fuel: number, density: number, base: number, cover: number) => {
    const f = make({ ...west, windSpeed: 12, windGust: 12, solar: 700 }, { fuel: all(fuel), tallCover: all(cover), tallHeight: f32(16), canopyBase: f32(base), canopyDensity: f32(density) });
    f.ignite(30, 60);
    f.advance(1800);
    return f.stats();
  };
  const dense = run(165, 0.2, 0.5, 40), open = run(thinned(165), 0.1, 2.5, 24);
  assert.ok(dense.crownHa > 0.5 * dense.burnedHa, `${dense.crownHa} of ${dense.burnedHa} ha`);
  assert.ok(open.crownHa < 0.1 * open.burnedHa, `${open.crownHa} of ${open.burnedHa} ha`);
});

test("homes in tall brush burn; hardened homes with cleared ground mostly stand", () => {
  const run = (safe: boolean) => {
    let lost = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const fuel = all(145);
      if (safe) for (let r = 57; r <= 63; r++) for (let c = 77; c <= 83; c++) fuel[r * n + c] = 99;
      const f = make({ ...west, solar: 700 }, { fuel, seed, embers: true, structures: [home(80, 60, { hardened: safe, clearEdge: safe })] });
      f.ignite(40, 60);
      f.advance(2 * 3600);
      lost += f.stats().homesLost;
    }
    return lost;
  };
  const bare = run(false), safe = run(true);
  assert.ok(bare >= 16 && safe <= 5, `${bare} and ${safe} of 20 lost`);
});

test("same seed, same fire; a far-off change leaves the rest of the luck alone", () => {
  const go = (extra: Structure[], seed = 42) => {
    const f = make({ ...west, windGust: 14, solar: 600 }, { fuel: all(145), embers: true, seed, structures: [home(60, 58), ...extra] });
    f.ignite(20, 60);
    f.advance(2400);
    return f;
  };
  const a = go([]), b = go([]), c = go([home(5, 5)]), d = go([], 43);
  assert.deepEqual(a.stats(), b.stats());
  assert.deepEqual(a.litAt.subarray(0, 50 * n), c.litAt.subarray(0, 50 * n).map((v, i) => (i === 5 * n + 5 ? Infinity : v)));
  assert.equal(a.structLitAt[0], c.structLitAt[0]);
  assert.notDeepEqual(a.stats(), d.stats());
});

test("a tank in the fire fails once", () => {
  const f = make(west, { hazards: [{ kind: "propane", col: 70, row: 60 }, { kind: "propane", col: 5, row: 5 }] });
  f.ignite(50, 60);
  f.advance(3600);
  assert.equal(f.events.filter((e) => e.kind === "tank").length, 1);
  assert.deepEqual(f.hazards.map((h) => h.state), [2, 0]);
});

test("fire across the only road cuts off the homes behind it, until it burns past", () => {
  const road = (line: [number, number][]): Road => ({ id: 1, kind: "residential", name: "", width: 7, line });
  const homes = [home(100, 58), home(20, 58)];
  const y = (n - 60 - 0.5) * cell; // a road along row 60, leaving the map in the west
  const access = new Access([road([[0, y], [1050, y]])], homes, n, cell);
  const fuel = all(145);
  for (let c = 0; c < n; c++) fuel[60 * n + c] = 91;
  const f = make({ ...calm, windSpeed: 2, windGust: 3, solar: 700 }, { fuel, structures: homes, access });
  f.ignite(60, 64);
  let cut = 0;
  for (let k = 0; k < 60; k++) {
    f.advance(120);
    cut = Math.max(cut, f.stats().homesCutOff);
  }
  assert.ok(cut >= 1);
  assert.ok(f.cutOffAt[0] < Infinity);
});
