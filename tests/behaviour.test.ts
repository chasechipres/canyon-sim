import { test } from "node:test";
import assert from "node:assert/strict";
import { crownFire, crownBed, runningCrownRate, torchingIntensity, SURFACE, TORCHING, CROWNING } from "../src/sim/crown.ts";
import { DeadFuel, airAtFuel, daylight, equilibriumMoisture, liveMoisture, siteClass } from "../src/sim/moisture.ts";
import { clearSky, sunPosition, type Weather } from "../src/sim/weather.ts";

const near = (a: number, b: number, tol: number, what = "") => assert.ok(Math.abs(a - b) <= tol, `${what} ${a}, expected ${b}`);
const LAT = 40.78, LON = -111.5;
const base: Weather = { windSpeed: 4, windGust: 8, windFromDeg: 225, tempC: 30, rh: 15, solar: 850, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 70 };
const noon = new Date("2026-07-15T19:30:00Z"); // about solar noon here

test("crowns light when surface fire passes Van Wagner's threshold", () => {
  near(torchingIntensity(1, 100), 168.4, 0.5, "1 m base"); // (0.01 * 3050)^1.5
  assert.ok(torchingIntensity(4) > 7 * torchingIntensity(1));
  assert.equal(crownFire(0.05, 100, 0.5, 2, 15, 0.15).kind, SURFACE);
});

test("open stands torch, dense stands in wind carry a running crown fire", () => {
  const bed = crownBed({ d1: 0.04, d10: 0.05, d100: 0.07, herb: 0.6, woody: 0.8 });
  const windy = runningCrownRate(bed, 25 * 88, 0, 0); // 25 mph at 20 ft
  const calm = runningCrownRate(bed, 3 * 88, 0, 0);
  // Rothermel 1991's crown fires run at roughly 1 to 4 mph in winds like this.
  assert.ok(windy > 0.45 && windy < 2, `running crown fire ${windy} m/s`);
  assert.equal(crownFire(0.1, 1500, windy, 1, 15, 0.2).kind, CROWNING);
  assert.equal(crownFire(0.05, 800, calm, 1, 15, 0.05).kind, TORCHING);
  const c = crownFire(0.1, 1500, windy, 1, 15, 0.2);
  assert.ok(c.ros > 0.1 && c.intensity > 5000 && c.crownBurned > 0 && c.crownBurned <= 1);
  assert.equal(crownFire(0.1, 5000, windy, 1, 15, 0.01).kind, SURFACE, "broadleaf stands don't crown");
});

test("dead fuel settles where the tables say", () => {
  near(equilibriumMoisture(26.7, 20), 4.25, 0.1); // 80 F, 20%
  near(equilibriumMoisture(15.6, 60), 11, 0.6);
});

test("sun dries fuel and wind cools it", () => {
  const still = airAtFuel(30, 15, 900, 0.5), windy = airAtFuel(30, 15, 900, 6), night = airAtFuel(30, 15, 0, 1);
  assert.ok(still.tempC > windy.tempC && windy.tempC > 30);
  assert.ok(still.rh < windy.rh);
  assert.deepEqual(night, { tempC: 30, rh: 15 });
});

test("the sun is where it should be", () => {
  const s = sunPosition(noon, LAT, LON);
  near((s.elevation * 180) / Math.PI, 90 - LAT + 21.5, 0.6, "noon height in mid July");
  near((s.azimuth * 180) / Math.PI, 180, 4, "noon is due south");
  assert.ok(sunPosition(new Date("2026-07-15T08:00:00Z"), LAT, LON).elevation < 0, "2 am is dark");
  const am = sunPosition(new Date("2026-07-15T14:00:00Z"), LAT, LON); // 8 am
  assert.ok(am.azimuth > 1.2 && am.azimuth < 1.9, "morning sun in the east");
  near(clearSky(s.elevation), 960, 60);
  near(daylight(new Date("2026-06-21T12:00:00Z"), LAT), 15, 0.3);
});

test("south slopes in the open are driest, shaded north slopes dampest", () => {
  const d = new DeadFuel(LAT, LON);
  const late = new Date("2026-10-01T19:30:00Z");
  d.settle({ ...base, solar: 650 }, late);
  const south = d.m[3 * siteClass(0.5, Math.PI, 0)], north = d.m[3 * siteClass(0.5, 0, 0)], shaded = d.m[3 * siteClass(0.5, 0, 0.9)];
  assert.ok(south < north && north < shaded, `${south} ${north} ${shaded}`);
});

test("fine fuel follows the air in hours, logs in days", () => {
  const d = new DeadFuel(LAT, LON);
  d.settle(base, noon);
  const before = d.m.slice(0, 3);
  const humid = { ...base, rh: 90, solar: 0, tempC: 12 };
  for (let h = 0; h < 6; h++) d.advance(1, humid, new Date(noon.getTime() + (10 + h) * 3600e3));
  const [a, b, c] = [0, 1, 2].map((j) => d.m[j] - before[j]);
  assert.ok(a > 12 && b > 3 && b < a && c < 2 && c > 0, `rose by ${a}, ${b}, ${c}`);
  d.advance(5, { ...humid, rain: 3 }, noon);
  assert.ok(d.m[0] > 28, "soaked after rain");
});

test("live plants green up in a mild June and cure in a hot dry August or cold winter", () => {
  const run = (minC: number, vpd: number, daylightH: number) => liveMoisture(Array.from({ length: 25 }, () => ({ minC, vpd, daylight: daylightH })));
  assert.ok(run(8, 1100, 15).herb > 200);
  assert.deepEqual(run(-12, 200, 9.2), { herb: 30, woody: 60 });
  assert.ok(run(12, 3400, 13.5).herb < 40);
});
