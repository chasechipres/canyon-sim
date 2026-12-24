import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Fire, type FireInput } from "../src/sim/fire.ts";
import { Land } from "../src/sim/land.ts";
import { SETTINGS, readSettings, settle, stepOf, type Settings } from "../src/sim/settings.ts";
import type { Weather } from "../src/sim/weather.ts";
import { page } from "../scripts/settings.ts";

const n = 100;
const windy: Weather = { windSpeed: 5, windGust: 9, windFromDeg: 270, tempC: 30, rh: 15, solar: 700, rain: 0, snowDepth: 0, liveHerb: 60, liveWoody: 90 };
const land = new Land(Float32Array.from({ length: n * n }, (_, i) => 2000 + (i % n) * 2), n, 10, 40.78, -111.5);
function burn(settings?: Partial<Settings>, o: Partial<FireInput> = {}) {
  const f = new Fire({
    land, fuel: Uint8Array.from({ length: n * n }, (_, i) => ((i / n | 0) % 3 ? 147 : 122)), tallCover: new Uint8Array(n * n), tallHeight: new Float32Array(n * n),
    canopyBase: new Float32Array(n * n), canopyDensity: new Float32Array(n * n), structures: [], hazards: [], seed: 3, start: Date.parse("2026-08-20T21:00Z"),
    weather: () => windy, settings, ...o,
  });
  f.ignite(25, 50);
  f.advance(1200);
  return f;
}
const size = (f: Fire) => f.stats().burnedHa;

test("every normal value is inside its own range", () => {
  for (const [k, s] of Object.entries(SETTINGS)) assert.ok(s.value >= s.min && s.value <= s.max && s.from && s.label, k);
});

test("spelling out the normal values gives exactly the same fire as leaving them out", () => {
  assert.deepEqual(burn(settle()).state, burn().state);
});

test("a wrong name or a value out of range is refused, not ignored", () => {
  assert.throws(() => settle({ windspeed: 2 } as never), /no setting called windspeed/);
  assert.throws(() => settle({ toString: 2 } as never), /no setting/);
  assert.throws(() => settle({ emberCatch: 3 }), /between 0 and 1/);
  assert.throws(() => settle({ windScale: NaN }), /between/);
});

test("the main settings push the fire the way they say", () => {
  const usual = size(burn());
  const smaller: Partial<Settings>[] = [{ spreadRate: 0.5 }, { shrubRate: 0.2 }, { grassRate: 0.5 }, { windScale: 0.3 }, { deadOffset: 8 }, { shrubMoisture: 180 }];
  for (const c of smaller) assert.ok(size(burn(c)) < usual, `${JSON.stringify(c)} should make a smaller fire`);
  assert.ok(size(burn({ spreadRate: 1.5 })) > usual);
  assert.equal(size(burn({ timberRate: 0.2 })), usual, "no trees here, so the rate under trees changes nothing");
});

test("turning the wind turns the fire", () => {
  const middle = (f: Fire) => {
    let r = 0, k = 0;
    f.state.forEach((v, i) => { if (v) { r += (i / n) | 0; k++; } });
    return r / k;
  };
  const flat: Partial<FireInput> = { land: new Land(new Float32Array(n * n), n, 10, 40.78, -111.5), embers: false };
  assert.ok(middle(burn({ windTurn: 45 }, flat)) > middle(burn({}, flat)) + 3, "clockwise from a west wind blows south-east");
});

test("no embers with the ember rate at zero", () => {
  const strong = { weather: () => ({ ...windy, windSpeed: 12, windGust: 16, liveWoody: 60, liveHerb: 30 }) };
  assert.ok(burn({ emberRate: 2 }, strong).stats().spotFires > 0);
  assert.equal(burn({ emberRate: 0 }, strong).stats().spotFires, 0);
});

test("docs/SETTINGS.md is up to date", () => {
  assert.equal(readFileSync(new URL("../docs/SETTINGS.md", import.meta.url), "utf8"), page(), "run npm run settings");
});


test("sliders can land on the normal value and don't jump", () => {
  for (const [k, s] of Object.entries(SETTINGS)) {
    const step = stepOf(s), at = (s.value - s.min) / step;
    assert.ok(Math.abs(at - Math.round(at)) < 1e-6 && (s.max - s.min) / step >= 80 && (s.max - s.min) / step <= 1000, `${k}: ${step}`);
  }
});

test("saved settings that no longer make sense are dropped", () => {
  assert.deepEqual(readSettings({ windScale: 1.2, spreadRate: SETTINGS.spreadRate.value, emberCatch: 9, gone: 1, homeHeat: "7000" }), { windScale: 1.2 });
  assert.deepEqual([readSettings(null), readSettings("x"), readSettings([1])], [{}, {}, {}]);
});
