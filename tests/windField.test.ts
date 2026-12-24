import { test } from "node:test";
import assert from "node:assert/strict";
import { Fire, type FireInput } from "../src/sim/fire.ts";
import { Land } from "../src/sim/land.ts";
import type { Weather } from "../src/sim/weather.ts";
import { between, placeOnGrid, spreadOut, windsOver, type WindField } from "../src/sim/windField.ts";

const n = 200;
const w: Weather = { windSpeed: 6, windGust: 9, windFromDeg: 270, tempC: 30, rh: 15, solar: 0, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 80 };
// Grid rows run south to north, fire rows north to south.
const place = placeOnGrid(n, (c, r) => [c / (n - 1), 1 - r / (n - 1)]);
const field = (speed: number[], fromDeg: number[], gust = speed.map((s) => s * 1.5)): WindField => ({ cols: 2, rows: 2, place, speed, gust, fromDeg });
const land = new Land(new Float32Array(n * n), n, 10, 40.78, -111.5);
const burn = (o: Partial<FireInput>, col = 100, row = 100) => {
  const f = new Fire({
    land, fuel: new Uint8Array(n * n).fill(102), tallCover: new Uint8Array(n * n), tallHeight: new Float32Array(n * n), canopyBase: new Float32Array(n * n),
    canopyDensity: new Float32Array(n * n), structures: [], hazards: [], seed: 5, start: 0, weather: () => w, embers: false, ...o,
  });
  f.ignite(col, row);
  f.advance(900);
  return f;
};

test("the same wind at every grid point gives the same fire as one wind", () => {
  const one = burn({}), many = burn({ winds: () => field([6, 6, 6, 6], [270, 270, 270, 270]) });
  let different = 0, burned = 0;
  one.state.forEach((v, i) => { burned += v ? 1 : 0; different += !v !== !many.state[i] ? 1 : 0; });
  assert.ok(burned > 300 && different <= burned * 0.01, `${different} of ${burned} cells differ`);
});

test("each corner of the map gets its own wind, the right way up", () => {
  // South-west, south-east, north-west, north-east.
  const v = spreadOut(field([1, 2, 3, 4], [270, 270, 270, 270]), n, 10, 0, 0, 1), m = 20;
  const east = (r: number, c: number) => v[2 * (r * m + c)];
  assert.ok(Math.abs(east(0, 0) - 3) < 0.1 && Math.abs(east(0, m - 1) - 4) < 0.1, "north edge");
  assert.ok(Math.abs(east(m - 1, 0) - 1) < 0.1 && Math.abs(east(m - 1, m - 1) - 2) < 0.1, "south edge");
});

test("a fire in the windy half outruns one in the calm half", () => {
  const winds = () => field([1, 1, 9, 9], [270, 270, 270, 270]);
  assert.ok(burn({ winds }, 60, 30).stats().burnedHa > 2 * burn({ winds }, 60, 170).stats().burnedHa);
});

test("between hours a wind turns the short way, and outside them there's none", () => {
  const a = field([5, 5, 5, 5], [350, 350, 350, 350]), b = field([5, 5, 5, 5], [10, 10, 10, 10]);
  const mid = between(a, b, 0.5).fromDeg[0];
  assert.ok(Math.min(mid, 360 - mid) < 0.01, `${mid}`);
  const winds = windsOver([0, 3600e3], [a, b], 0);
  assert.equal(winds(0)!.fromDeg[0], 350);
  assert.ok(winds(1800)!.speed[0] > 4.9);
  assert.equal(winds(3601), null);
});

test("the drawn wind is the wind the fire feels, corner by corner", () => {
  const f = burn({ winds: () => field([1, 1, 9, 9], [270, 270, 270, 270]) }), v = f.windMap(), m = f.land.wind.m;
  const speed = (r: number, c: number) => Math.hypot(v[2 * (r * m + c)], v[2 * (r * m + c) + 1]);
  assert.ok(speed(2, m >> 1) > 3 * speed(m - 3, m >> 1), "windy north, calm south");
  const cell = Math.floor(2.5 * f.land.wind.step), spot = f.inspect(f.n >> 1, cell);
  assert.ok(Math.abs(spot.wind - speed(2, m >> 1)) < 0.2 * spot.wind);
});
