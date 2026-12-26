import { test } from "node:test";
import assert from "node:assert/strict";
import { Flight } from "../src/crews/flight.ts";
import { hottest } from "../src/crews/hotspots.ts";
import { calmGround, openWater } from "../src/crews/ground.ts";
import { Roads, type Spot } from "../src/crews/roads.ts";
import { Roster, SHIFT, flies, latest, stands, stretches, type Land, type Unit } from "../src/crews/roster.ts";
import type { Road } from "../src/map/decode.ts";
import { Fire } from "../src/sim/fire.ts";
import { Land as Ground } from "../src/sim/land.ts";
import { add, noFire } from "../src/sim/frame.ts";
import { type Step } from "../src/sim/messages.ts";
import type { Force } from "../src/sim/response.ts";
import type { Weather } from "../src/sim/weather.ts";

const n = 200, cell = 10, S = n * cell, H = S / 2;
const hotDay: Weather = { windSpeed: 4.5, windGust: 6, windFromDeg: 270, tempC: 31, rh: 12, solar: 500, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 90 };
const world = (e: number, nn: number): Spot => [e - H, H - nn];
const roads: Road[] = [
  { id: 1, kind: "motorway", name: "", width: 10, line: [[0, 100], [1000, 100], [2000, 100]] },
  { id: 2, kind: "residential", name: "", width: 6, line: [[1000, 100], [1000, 300], [1000, 500], [1000, 700]] },
  { id: 3, kind: "residential", name: "", width: 6, line: [[300, 1500], [500, 1500]] }, // joined to nothing
];
/** A fire in grass and sagebrush on level ground, forty minutes old when everyone comes. */
function burn(w = hotDay, force: Force = { engines: 5, crews: 2, dozers: 1, aircraft: 4 }) {
  const f = new Fire({
    land: new Ground(new Float32Array(n * n).fill(2000), n, cell, 40.78, -111.5), fuel: new Uint8Array(n * n).fill(122), tallCover: new Uint8Array(n * n), tallHeight: new Float32Array(n * n),
    canopyBase: new Float32Array(n * n), canopyDensity: new Float32Array(n * n), structures: [], hazards: [], seed: 3, start: Date.parse("2026-08-20T21:00Z"), embers: false, weather: () => w,
    force: (t) => (t < 2400 ? { engines: 0, crews: 0, dozers: 0, aircraft: 0 } : { ...force, engines: Math.min(force.engines, 1 + (t - 2400) / 900) }),
  });
  f.ignite(60, 100);
  f.advance(9000);
  const land: Land = {
    cell, start: world(605, 995), roads: new Roads(roads, S, S, world), water: { x: -800, z: -800, y: 0 }, calm: () => 0, height: () => 0, built: () => false,
    at: (c, r) => world((c + 0.5) * cell, S - (r + 0.5) * cell),
    litAt: (x, z) => {
      const c = Math.floor((x + H) / cell), r = Math.floor((z + H) / cell);
      return c < 0 || r < 0 || c >= n || r >= n ? Infinity : f.litAt[r * n + c];
    },
  };
  return { f, land };
}
const { f, land } = burn(), all = new Roster(land);
all.hear(f.shifts);
const near = (p: object | null) => p && Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Math.round(v * 1e6)]));
const at = (u: Unit, t: number) => (u.flight ? u.flight.at(t) : stands(u, t));

test("the fire notes every cell of line, who was there and nothing it reads back", () => {
  assert.ok(f.shifts.length > 10);
  assert.equal(f.shifts.reduce((a, s) => a + s.built.length / 3, 0) * cell, f.stats().line);
  for (const s of f.shifts) for (let k = 0; k < s.built.length; k += 3) {
    assert.ok(s.built[k] >= 0 && s.built[k] < 4);
    assert.equal(f.line[s.built[k + 2] * n + s.built[k + 1]], 1);
  }
});

test("as many are shown as the simulation has there", () => {
  for (const s of f.shifts) {
    const here = all.units.filter((u) => u.from <= s.t && u.until > s.t), count = (...c: string[]) => here.filter((u) => c.includes(u.craft)).length;
    assert.deepEqual([count("engine"), count("crew"), count("dozer"), count("helicopter", "tanker")], [Math.ceil(s.there.engines - 1e-6), s.there.crews, s.there.dozers, s.there.aircraft]);
  }
  assert.equal(new Set(all.units.map((u) => u.name)).size, all.units.length, "no two share a name");
});

test("any moment looks the same however the news arrived", () => {
  const bit = new Roster(land);
  for (let k = 0; k <= f.shifts.length; k++) {
    bit.hear(f.shifts.slice(0, k));
    const t = f.shifts[Math.max(0, k - 1)].t + 20;
    for (const [i, u] of bit.units.entries()) assert.deepEqual(near(at(u, t)), near(at(all.units[i], t)), `${u.name} at ${t}`);
  }
});

test("people keep out of the flames, on their own feet", () => {
  for (const u of all.units.filter((q) => !flies(q.craft))) {
    let inside = 0, looks = 0;
    for (let t = u.from; t < f.t; t += 15) {
      const p = stands(u, t);
      looks++;
      if (land.litAt(p.x, p.z) <= t) inside++;
      assert.ok(p.pace < 7, `${u.name} goes ${p.pace} m/s`); // 16 mph, and 14 on the drive in
    }
    // The line itself runs corner to corner past burned cells, so a few looks land just inside.
    assert.ok(inside / looks < 0.12, `${u.name} stood in burned ground ${inside} of ${looks} times`);
  }
});

test("they build where the simulation built, and no more", () => {
  const spots = new Set(f.shifts.flatMap((s) => s.built.flatMap((_, k) => (k % 3 ? [] : [land.at(s.built[k + 1], s.built[k + 2]).join()]))));
  for (const b of all.bits) assert.ok(spots.has(b.b.join()));
  const shown = all.units.reduce((a, u) => a + u.built[u.built.length - 1].m, 0);
  assert.ok(shown <= f.stats().line && shown > 0.7 * f.stats().line, `${shown} m of ${f.stats().line}`);
});

test("aircraft fly smoothly, clear of the ground, and drop on the edge", () => {
  const { f, land } = burn(hotDay, { engines: 0, crews: 0, dozers: 0, aircraft: 4 }), all = new Roster(land), planes = all.units;
  all.hear(f.shifts);
  assert.deepEqual(planes.map((u) => u.name), ["Helicopter 1", "Airtanker 1", "Helicopter 2", "Helicopter 3"]);
  for (const u of planes) {
    let last = u.flight!.at(u.from + 1);
    for (let t = u.from + 2; t < f.t; t++) {
      const p = u.flight!.at(t);
      if (p && last) assert.ok(Math.hypot(p.x - last.x, p.z - last.z, p.up - last.up) < 135, `${u.name} jumps at ${t}`);
      if (p) assert.ok(p.up > 5, `${u.name} is ${p.up} m up at ${t}`);
      last = p;
    }
  }
  assert.ok(all.falls.length > 8, `${all.falls.length} drops`);
  const held = f.shifts.reduce((a, s) => a + s.built.filter((v, k) => k % 3 === 0 && v === 3).length, 0) * cell;
  assert.equal(planes.reduce((a, u) => a + u.built[u.built.length - 1].m, 0), held, "every metre the simulation gives aircraft is somebody's drop");
  for (const u of planes) for (const d of u.drops) assert.match(latest(u.doing, d.t)!.text, /Dropping/);
});

test("aircraft stay down at night", () => {
  const dark = burn({ ...hotDay, solar: 0 }), r = new Roster(dark.land);
  r.hear(dark.f.shifts);
  assert.equal(r.falls.length, 0);
  for (const u of r.units.filter((q) => q.flight)) assert.equal(u.flight!.at(5000), null);
});

test("everyone has left once nobody is there", () => {
  const r = new Roster(land), gone = { ...f.shifts[5], t: f.shifts[5].t + SHIFT, there: { engines: 0, crews: 0, dozers: 0, aircraft: 0 }, built: [] };
  r.hear([...f.shifts.slice(0, 6), gone]);
  for (const u of r.units) assert.ok(u.until < gone.t + 1200, `${u.name} stays until ${u.until}`);
});

test("the way in follows roads that lead out", () => {
  const k = land.roads.near(world(400, 1500), () => true), way = land.roads.wayIn(k, 500);
  assert.deepEqual(way[way.length - 1], world(1000, 700), "not the nearer road that goes nowhere");
  assert.deepEqual(way[0], world(1000, 200));
});

test("stretches of line are unbroken", () => {
  assert.deepEqual(stretches([[1, 1], [9, 9], [2, 1], [9, 10]]), [[[1, 1], [2, 1]], [[9, 9], [9, 10]]]);
});

test("a circle is joined without a jolt, clockwise", () => {
  const g = new Flight(), t = g.circle(0, { x: 0, z: 0, r: 100, up: 50, speed: 20 }, 30, { x: 900, z: 40, up: 80, vx: -20, vz: 0, vu: 0 }), a = g.at(t - 0.001)!, b = g.at(t + 0.001)!;
  for (const k of ["x", "z", "up", "vx", "vz"] as const) assert.ok(Math.abs(a[k] - b[k]) < 0.1, k);
  const p = g.at(t + 10)!, q = g.at(t + 11)!;
  assert.ok(Math.abs(Math.hypot(p.x, p.z) - 100) < 1e-6 && p.x * q.z - p.z * q.x > 0, "x is east and z south, so this is clockwise from above");
});

test("the ground flights are measured from has no steps and stays above the hills", () => {
  const hill = (x: number, z: number) => 300 * Math.exp(-(x * x + z * z) / 90000), over = calmGround(hill, -1000, -1000, 2000, 2000);
  for (let x = -900; x < 900; x += 7) {
    assert.ok(over(x, 30) > hill(x, 30) - 12);
    assert.ok(Math.abs(over(x + 1, 30) - over(x, 30)) < 1.6);
  }
});

test("helicopters dip in open water, not on the bank of a bent pond", () => {
  const bent: [number, number][] = [[0, 0], [200, 0], [200, 200], [160, 200], [160, 40], [0, 40]], [x, y] = openWater({ ring: bent })!;
  assert.ok((x > 160 && x < 200) || (y > 0 && y < 40));
  assert.equal(openWater({ ring: [[0, 0], [20, 0], [20, 20], [0, 20]] }), null, "too small");
});

test("hot spots are the strongest flames now, well apart", () => {
  const f = noFire(1, 100, 100), n = 5, step = { cells: new Int32Array(n), lit: new Float32Array(n), look: new Uint8Array(4 * n), structLit: new Float32Array(0) } as Step;
  [[15, 25, 900, 200], [17, 25, 900, 190] /* beside a stronger one */, [60, 70, 950, 120], [40, 25, 100, 250] /* burned out */, [15, 70, 1200, 250] /* not lit yet */].forEach(([c, r, at, strong], k) => {
    step.cells[k] = r * 100 + c;
    step.lit[k] = at;
    step.look.set([strong, 20, 20, 0], 4 * k); // flames for 160 s
  });
  add(f, step);
  const { spots, around } = hottest(f, 1000, 5);
  assert.deepEqual(spots.map((s) => [s.col, s.row]), [[15, 25], [60, 70]]);
  assert.deepEqual(around, { c0: 15, r0: 25, c1: 60, r1: 70 });
});
