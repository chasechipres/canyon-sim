import { test } from "node:test";
import assert from "node:assert/strict";
import { Fire, UNBURNED, type FireInput } from "../src/sim/fire.ts";
import { Land } from "../src/sim/land.ts";
import { NOBODY, RESPONSES, forceFrom, forceOnRecord, lineRate } from "../src/sim/response.ts";
import { settle } from "../src/sim/settings.ts";
import type { Weather } from "../src/sim/weather.ts";

const n = 200, cell = 10, start = Date.parse("2026-08-20T21:00Z");
const calm: Weather = { windSpeed: 1, windGust: 1, windFromDeg: 270, tempC: 25, rh: 30, solar: 500, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 90 };
const level = new Land(new Float32Array(n * n).fill(2000), n, cell, 40.78, -111.5);
const make = (o: Partial<FireInput> = {}, w = calm, fuel = 101) => {
  const f = new Fire({
    land: level, fuel: new Uint8Array(n * n).fill(fuel), tallCover: new Uint8Array(n * n), tallHeight: new Float32Array(n * n), canopyBase: new Float32Array(n * n),
    canopyDensity: new Float32Array(n * n), structures: [], hazards: [], seed: 3, start, embers: false, weather: () => w, ...o,
  });
  f.ignite(100, 100);
  return f;
};
const some = { ...NOBODY, engines: 4 };

test("line goes in at the published rates", () => {
  // NWCG: three people on an engine, 24 chains an hour in short grass. Broyles 2011: 20 people in brush, 7 to 16.5.
  assert.ok(Math.abs(lineRate("engines", 101, 0) - 24 * 20.1168) < 1e-9);
  assert.ok(lineRate("crews", 142, 0) > 7 * 20 && lineRate("crews", 142, 0) < 16.5 * 20.2);
  assert.equal(lineRate("dozers", 165, 0.7), 0, "no bulldozer works a steep wooded slope");
  assert.ok(lineRate("dozers", 101, 0.1) > lineRate("dozers", 101, 0.5));
});

test("with nobody sent, the fire is the same as before there were firefighters", () => {
  const a = make(), b = make({ force: () => NOBODY });
  a.advance(7200);
  b.advance(7200);
  assert.deepEqual(a.state, b.state);
  assert.equal(b.stats().line, 0);
  assert.equal(b.stats().contained, 0);
});

test("a few engines ring a slow grass fire, and it stops for good", () => {
  const free = make(), fought = make({ force: () => some });
  free.advance(3 * 3600);
  fought.advance(3 * 3600);
  const s = fought.stats();
  assert.equal(s.contained, 1);
  assert.ok(s.burnedHa < free.stats().burnedHa / 4, `${s.burnedHa} ha fought, ${free.stats().burnedHa} ha left alone`);
  assert.ok(fought.events.some((e) => e.kind === "crew" && /around the fire/.test(e.text)));
  fought.advance(3600);
  assert.equal(fought.stats().burnedHa, s.burnedHa);
  for (let i = 0; i < n * n; i++) if (fought.line[i]) assert.equal(fought.state[i], UNBURNED, "line doesn't burn");
});

test("they build no more line than their rate allows", () => {
  const f = make({ force: () => some });
  f.advance(600);
  const most = (4 * lineRate("engines", 101, 0)) / 6;
  assert.ok(f.stats().line <= most + 2 * cell, `${f.stats().line} m in 10 minutes, at most ${most}`);
});

test("people on foot leave a hot front alone", () => {
  const gale = { ...calm, windSpeed: 12, windGust: 12, rh: 8, tempC: 35 };
  const f = make({ force: () => ({ ...NOBODY, crews: 3 }) }, gale, 104);
  f.advance(900);
  const free = make({}, gale, 104);
  free.advance(900);
  const front = (x: Fire) => { let c = 100; while (x.state[100 * n + c + 1]) c++; return c; };
  assert.ok(front(free) - front(f) <= 2, "the head runs as if they weren't there");
});

test("aircraft stay on the ground at night", () => {
  const f = make({ force: () => ({ ...NOBODY, aircraft: 5 }) }, { ...calm, solar: 0 });
  f.advance(3600);
  assert.equal(f.stats().line, 0);
});

test("the settings bring crews in over time, and every ready-made response is allowed", () => {
  const s = settle({ engines: 10, firstCrews: 30, allCrews: 2 });
  assert.equal(forceFrom(s, 29 * 60).engines, 0);
  assert.equal(forceFrom(s, 90 * 60).engines, 5);
  assert.equal(forceFrom(s, 9 * 3600).engines, 10);
  for (const r of RESPONSES) settle(r.sends);
});

test("a real fire's crews follow its reports", () => {
  const f = forceOnRecord([{ h: 4, acres: 300, contained: 0, engines: 8, crews: 0, dozers: 1, aircraft: 2 }, { h: 10, acres: 400, contained: 60, engines: 4, crews: 1, dozers: 1, aircraft: 0 }], 15, 5)!;
  assert.equal(f(600).engines, 0);
  assert.equal(f(4 * 3600).engines, 8);
  assert.equal(f(7 * 3600).engines, 6);
  assert.equal(f(30 * 3600).engines, 4);
  assert.equal(forceOnRecord([{ h: 4, acres: 300, contained: 0 }], 15, 5), null, "a report without a count says nothing about who came");
  const late = forceOnRecord([{ h: 26, acres: 300, contained: 70, engines: 6, crews: 2, dozers: 0, aircraft: 0 }], 15, 5)!;
  assert.equal(late(5.25 * 3600).engines, 6, "crews first counted the next day didn't all come the next day");
});
