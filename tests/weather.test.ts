import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWeather, parseHours, weatherAt } from "../src/weather/feeds.ts";
import { KINDS, usualCover } from "../src/weather/kinds.ts";
import { between, drawn, inWords, sunPosition, weathered, type Weather } from "../src/weather/weather.ts";

const kind = (id: string): Weather => KINDS.find((k) => k.id === id)!.w;
const bare = { wet: 0, cover: 0, laden: 0 };
const near = (a: number, b: number, off: number, what = "") => assert.ok(Math.abs(a - b) <= off, `${what} ${a}, not ${b}`);
/** Three hours the way Open-Meteo sends them: clear and cold, snow, then fog. */
const hourly = {
  time: ["2026-12-26T12:00", "2026-12-26T13:00", "2026-12-26T14:00"], temperature_2m: [-6, -2, -1], precipitation: [0, 0, 3], snowfall: [0, 0, 2.1], snow_depth: [0.2, 0.2, 0.22],
  weather_code: [0, 73, 45], cloud_cover: [100, 100, 100], cloud_cover_low: [0, 100, 100], cloud_cover_mid: [0, 0, 0], cloud_cover_high: [100, 0, 0], visibility: [24000, 900, null],
  wind_speed_10m: [2, 6, 1], wind_direction_10m: [350, 10, 200], wind_gusts_10m: [4, 12, null],
};

test("Open-Meteo's hours become weather, and gaps in them don't matter", () => {
  const [a, b, c] = parseHours(hourly);
  assert.equal(a.time, Date.UTC(2026, 11, 26, 12));
  near(a.w.cloud, 0.35, 0.01, "thin high cloud");
  // It gives what fell in the hour before, so 13:00 is halfway between none and 3 mm: all of it snow, at 0.7 cm to the mm.
  near(b.w.snow, 1.5, 1e-9, "snow at 13:00");
  near(b.w.rain, 0, 1e-9, "rain at 13:00");
  assert.ok(c.w.fog === 1 && c.w.windGust === 1 && c.w.sight === 24000);
  const half = weatherAt([a, b, c], a.time + 1800e3);
  near(half.windFromDeg % 360, 0, 1e-9, "from 350 to 10 degrees goes by north");
  assert.equal(weatherAt([a, b, c], 0), a.w);
  assert.equal(weatherAt([a, b, c], c.time + 9e9), c.w);
  assert.deepEqual(parseHours({ ...hourly, temperature_2m: [null, null, null] }), []);
});

test("the browser asks one service, for the canyon, and says nothing else", async () => {
  const real = globalThis.fetch, asked: [string, RequestInit][] = [];
  globalThis.fetch = (async (u: string, o: RequestInit) => (asked.push([u, o]), new Response(JSON.stringify({ hourly })))) as typeof fetch;
  try {
    assert.equal((await fetchWeather(40.7412, -111.4567)).length, 3);
    const url = new URL(asked[0][0]);
    assert.equal(url.host, "api.open-meteo.com");
    assert.deepEqual([...url.searchParams.keys()], ["latitude", "longitude", "hourly", "wind_speed_unit", "timezone", "past_days", "forecast_days"]);
    assert.deepEqual([asked.length, Object.keys(asked[0][1])], [1, ["signal"]]);
    globalThis.fetch = (async () => new Response("", { status: 503 })) as typeof fetch;
    await assert.rejects(fetchWeather(40.7, -111.4), /503/);
  } finally {
    globalThis.fetch = real;
  }
});

test("weather in words", () => {
  assert.equal(inWords(kind("clear")), "clear");
  assert.equal(inWords(kind("clouds")), "partly cloudy");
  assert.equal(inWords(kind("fog")), "fog");
  assert.equal(inWords(kind("rain")), "rain");
  assert.equal(inWords(kind("storm")), "thunderstorm");
  assert.equal(inWords(kind("snow")), "snow");
  assert.equal(inWords({ ...kind("snow"), snow: 0.4, windGust: 14 }), "light snow, windy");
});

test("each kind of weather is drawn as what it is", () => {
  const air = (id: string, t = 3) => drawn(kind(id), t, bare);
  assert.ok(air("storm").gloom > air("rain").gloom && air("rain").gloom > air("clear").gloom && air("clear").gloom === 0);
  assert.ok(air("fog").mist > 0 && air("rain").mist === 0 && air("snow").sight < air("rain").sight && air("rain").sight < air("clear").sight);
  // Wind from the west blows east, and stays between the mean and the gust.
  const west = { ...kind("clear"), windFromDeg: 270, windSpeed: 4, windGust: 12 };
  for (let t = 0; t < 200; t += 3) {
    const { east, south } = drawn(west, t, bare);
    assert.ok(east > 3.99 && east < 12.01 && Math.abs(south) < 1e-9, `${east}, ${south} at ${t}`);
  }
});

test("rain wets the ground, snow covers it, and both go again", () => {
  let g = weathered(bare, kind("rain"), 0, 60, true);
  assert.ok(g.wet > 0.9 && g.cover === 0);
  for (let k = 0; k < 60; k++) g = weathered(g, kind("clear"), 0, 10, true);
  assert.equal(g.wet, 0);
  g = weathered(bare, kind("snow"), 0, 70, true);
  assert.ok(g.cover === 1 && g.laden === 1);
  // The real thing goes by how much snow is measured to lie there, not by what someone sees fall in a minute.
  near(weathered(bare, kind("snow"), 0.3, 300, false).cover, 0.3, 1e-9);
});

test("snow lies here in winter and not in summer", () => {
  const on = (d: string) => usualCover(new Date(`${d}T19:00Z`));
  assert.equal(on("2026-07-04"), 0);
  assert.equal(on("2026-10-05"), 0);
  assert.equal(on("2026-01-20"), 1);
  assert.equal(on("2026-05-10"), 0);
  assert.ok(on("2026-11-20") > 0 && on("2026-11-20") < 1);
  for (let d = 0; d < 365; d++) {
    const at = Date.UTC(2026, 0, 1 + d, 19), step = usualCover(new Date(at + 86400e3)) - usualCover(new Date(at));
    assert.ok(Math.abs(step) < 0.35, `it jumps by ${step} on day ${d}`);
  }
});

test("the sun is where it should be", () => {
  // Highest at the two solstices for 40.75 degrees north: 90 - 40.75 plus or minus 23.44.
  const top = (day: number) => Math.max(...Array.from({ length: 288 }, (_, k) => sunPosition(new Date(day + k * 300e3), 40.75, -111.45).elevation)) * (180 / Math.PI);
  near(top(Date.UTC(2026, 5, 21, 6)), 72.69, 0.1, "June");
  near(top(Date.UTC(2026, 11, 21, 6)), 25.81, 0.1, "December");
  near(sunPosition(new Date("2026-03-20T19:33Z"), 40.75, -111.45).azimuth * (180 / Math.PI), 180, 1.5, "south at noon");
  assert.equal(between(kind("clear"), kind("rain"), 1).rain, kind("rain").rain);
});
