import { test } from "node:test";
import assert from "node:assert/strict";
import { numbers, unblosc } from "../src/weather/blosc.ts";
import { fetchModel, fromGrid, toGrid, withModelWind } from "../src/weather/hrrr.ts";
import { liveWinds, placeOf } from "../src/weather/live.ts";

const bytes = (b64: string) => Uint8Array.from(Buffer.from(b64, "base64")).buffer;
// Packed by numcodecs 0.x (the library the archive is written with), LZ4 at level 9 with byte shuffling.
const SINGLE = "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";
const HALF = "AgEhArgLAAC4CwAAIAMAABQAAACgAQAA9C0AZmaaM2YzZjMAZs1mzTOaAGbNGk2As+YaTWaazQAaTYCazeYAM01mmrPN5gANGiYzQEBNWlpmZnNzc4ABAPEOc3NzZmZaWk1AMzMmGg0A5s2zgGZNGgDms5pmMxoGAKEAzZpmMwCaM81mBQAxms0AcABQZmbNAJocABGaeQABgAATM3gA8ASz5gAzZoCzzQAaM2aAmrPNAA0afgAcTX4ABH0A8AxNQDMmGhoNAM2zmoBmMxoAzbOATTMA5rOATRpiAAJ+AAGAABCaYgAhmgB/ADBmADMeAAL5ACIzmvYAYTNmmrPmGgYAMAAaTYUAAvsAHzP7AAgAfgAB+wAgmmZ3ACPNmngAIU0agwABeQABgAABbQFAmmZmAAsBD3kBDDAaM037AAJ+AA95AT0QZvkAD3kBZwIVAgN5AR/NeQHMGDPyAg95ATwf5vICHAx5ARCAnAAP8gJXAIsDA+sDBWsEAIMAAQYAD/ICFBZNawQfmmsECw95AQQB7QMA9gABeAAPawQiHA15AQBxBAZrBALrBAlrBA95AVlQzWbNZgBkAQAA8AUAMjY5Ozw9Pj9AQEBBQUJCQ0NDRAEAEEUBABJGAQATRwEAH0gBABMDLgASRz0AAEgAIEVFUwDwF0RDQ0JCQkFBQEA/Pj49PDo4Ni6utLi5vLy9vr/AwMHBwcLCw8PEAQARxQEAEcYBABPHAQAfyAEAFAMvABHHPQARxkkAEMVUAPALxMPDwsLBwcHAwL++vby8ubi0rjI2ODo8PT78AAD7ABhC+wASRb4ABMwAD/oAExRILwACPQAQRvoABPsAEkP7AOJAPz49PDs5NjKAsri5u/sAEsD7AAf8AAK9ABTGzAAP+wAxEsL7AMK+vby6uLauLjQ4Ojz3ARBB/AAP+wAvC/wAAfsABPwAAPsAAfcB4j08PDk4NC6ytri6vL2+9wEfwvcBMQQqAQM5AQH3AQP2AQH3ARLA9wF/u7m2sgAyOPICax+68gI7BPsAD/IC/xoP7QM6D+kEAw/yAmtQwcHAwMA=";
const BLOCKS = "AgEhBMBdAADAXQAAyQoAABQAAAAiAAAAHwABAP//////////////////////////////blAAAAAAAGMAAAAfAAEA/+8vgIAEAP/sb0BAgIDAwAgA////6u8gIEBAYGCAgKCgwMDg4BAA/////////+b/DxAQICAwMEBAUFBgYHBwgICQkKCgsLDAwNDQ4ODw8CAA/////////z9QUGBgcHDlCQAA8P////8LAACAgAAAQECAgKCgwMDg4AAAEBAgIDAwQEBQUGBgcHCAgIiIkJCYmKCgqKiwsLi4wMDIyNDQ2Njg4Ojo8PD4+AAABAQICAwMEBAUFBgYHBwgICQkKCgsLDAwNDQ4ODw8QEBEREhITExQUFRUWFhcXGBgZGRoaGxscHB0dHh4fHyAgIKChISGhoiIioqMjI6OkJCSkpSUlpaYmJqanJyenqCgoqKkpKamqKiqqqysrq6wsLKytLS2tri4urq8vL6+wMDCwsTExsbIyMrKzMzOztDQ0tLU1NbW2Nja2tzc3t7g4OLi5OTm5ujo6urs7O7u8PDy8vT09vb4+Pr6/Pz+/gAAAQECAgMDBAQFBQYGBwcICAkJCgoLCwwMDQ0ODg8PEBARERISExMUFBUVFhYXFxgYGRkaGhsbHBwdHR4eHx8gICEhIiIjIyQkJSUmJicnKCgpKSoqKyssLC0tLi4vLzAwMTEyMjMzNDQ1NTY2Nzc4ODk5Ojo7Ozw8PT0+Pj8/QEBBQUJCQ0NEREVFRkZHR0hISUlKSktLTExNTU5OT09QUFFRUlJTU1RUVVVWVldXWFhZWVpaW1tcXF1dXl5fX2BgYWFiYmNjZGRlZWZmZ2doaGlpampra2xsbW1ubm9vcHBxcXJyc3N0dHV1dnZ3d3h4eXl6ent7fHx9fX5+f3+AgICAgYGBgYKCgoKDg4ODhISEhIWFhYWGhoaGh4eHh4iIiIiJiYmJioqKiouLi4uMjIyMjY2NjY6Ojo6Pj4+PkJCQkJGRkZGSkpKSk5OTk5SUlJSVlZWVlpaWlpeXl5eYmJiYmZmZmZqampqbm5ubnJycnJ2dnZ2enp6en5+fn6CgoKChoaGhoqKioqOjo6OkpKSkpaWlpaampqanp6enqKioqKmpqamqqqqqq6urq6ysrKytra2trq6urq+vr6+wsLCwsbGxsbKysrKzs7OztLS0tLW1tbW2tra2t7e3t7i4uLi5ubm5urq6uru7u7u8vLy8vb29vb6+vr6/v7+/wMDAwMHBwcHCwsLCw8PDw8TExMTFxcXFxsbGxsfHx8fIyMjIycnJycrKysrLy8vLzMzMzM3Nzc3Ozs7Oz8/Pz9DQ0NDR0dHR0tLS0tPT09PU1NTU1dXV1dbW1tbX19fX2NjY2NnZ2dna2tra29vb29zc3Nzd3d3d3t7e3t/f39/g4ODg4eHh4eLi4uLj4+Pj5OTk5OXl5eXm5ubm5+fn5+jo6Ojp6enp6urq6uvr6+vs7Ozs7e3t7e7u7u7v7+/v8PDw8PHx8fHy8vLy8/Pz8/T09PT19fX19vb29vf39/f4+Pj4+fn5+fr6+vr7+/v7/Pz8/P39/f3+/v7+/////wAAAAAAAAAAAQEBAQEBAQECAgICAgISAwICABMEAQATBQEAEwYBABMHAQATCAEAEwkBABMKAQATCwEAEwwBABMNAQATDgEAEw8BABMQAQATEQEAExIBABMTAQATFAEAExUBABMWAQATFwEAExgBABMZAQATGgEAExsBABMcAQATHQEAEx4BABMfAQATIAEAEyEBABMiAQATIwEAEyQBABMlAQATJgEAEycBABMoAQATKQEAEyoBABMrAQATLAEAEy0BABMuAQATLwEAEzABABMxAQATMgEAEzMBABM0AQATNQEAEzYBABM3AQATOAEAEzkBABM6AQATOwEAEzwBABM9AQATPgEAEz8BABNAAQATQQEAE0IBABNDAQATRAEAE0UBABNGAQATRwEAE0gBABNJAQATSgEAE0sBABNMAQATTQEAE04BABNPAQATUAEAE1EBABNSAQATUwEAE1QBABNVAQATVgEAE1cBABNYAQATWQEAE1oBABNbAQATXAEAE10BABNeAQATXwEAE2ABABNhAQATYgEAE2MBABNkAQATZQEAE2YBABNnAQATaAEAE2kBABNqAQATawEAE2wBABNtAQATbgEAE28BABNwAQATcQEAE3IBABNzAQATdAEAE3UBABN2AQATdwEAE3gBABN5AQATegEAE3sBABN8AQATfQEAE34BABN/AQAbgAEAG4EBABuCAQAbgwEAG4QBABuFAQAbhgEAG4cBABuIAQAbiQEAG4oBABuLAQAbjAEAG40BABuOAQAbjwEAG5ABABuRAQAbkgEAG5MBABuUAQAblQEAG5YBABuXAQAbmAEAG5kBABuaAQAbmwEAG5wBABudAQAbngEAG58BABugAQAboQEAG6IBAACkBwgCABukAQAbpQEAG6YBABunAQAA4AcIAgAbqQEAG6oBABurAQAbrAEAABwICAIAG64BABuvAQAbsAEAG7EBAABYCAgCABuzAQAbtAEAG7UBABu2AQAAlAgIAgAbuAEAG7kBABu6AQAbuwEAANAICAIAG70BABu+AQAbvwEAG8ABAAAMCQgCABvCAQAbwwEAG8QBABvFAQAASAkIAgAbxwEAG8gBABvJAQAbygEAAIQJCAIAG8wBABvNAQAbzgEAG88BAADACQgCABvRAQAb0gEAG9MBABvUAQAA/AkIAgAb1gEAG9cBABvYAQAb2QEAADgKCAIAG9sBABvcAQAb3QEAG94BAAB0CggCABvgAQAb4QEAG+IBABvjAQAAsAoIAgAb5QEAG+YBABvnAQAb6AEAAOwKCAIAG+oBABvrAQAb7AEAG+0BAAAoCwgCABvvAQAb8AEAG/EBAABYCwgCABvzAQAb9AEAAHwLCAIAG/YBABv3AQAAoAsIAgAb+QEAG/oBAADECwgCABv8AQAb/QEAAOgLCAIAG/8BAAD8Cw8CAAkCFgwPAgAHBDAMDwIABQJGDA8CAAcDXwwPAgAGA3cMDwIABgOPDA8CAAYDpwwPAgAGA78MDwIABgPXDA8CAAYD7wwPAgAGAwcNDwIABgMfDQ8CAAYDNw0PAgAGA08NDwIABgNnDQ8CAAYDfw0PAgAGA5cNDwIABgOvDQ8CAAYDxw0PAgAGA98NDwIABgP3DQ8CAAYDDw4PAgAGAycODwIABgM/Dg8CAAYDVw4PAgAGA28ODwIABgOHDg8CAAYDnw4PAgAGA7cODwIABgPPDg8CAAYD5w4PAgAGA/8ODwIABgMXDw8CAAYDLw8PAgAGA0cPDwIABgNfDw8CAAYDdw8PAgAGA48PDwIABgOnDw8CAAYDvw8PAgAGA9cPDwIABgPvDw8CAAYDBxAPAgAGAx8QDwIABgM3EA8CAAYDTxAPAgAGA2cQDwIABgN/EA8CAAYDlxAPAgAGA68QDwIABgPHEA8CAAYD3xAPAgAGA/cQDwIABgMPEQ8CAAYDJxEPAgAGAz8RDwIABgNXEQ8CAAYDbxEPAgAGA4cRkDs7Ozs7Ozs7OzsAAABXAAA/P0ABAB9BAQAcH0IBAKwfQwEA///uH0QBAP//////////////9x9FAQD/////////XlBFRUVFRQ==";

test("unpacks what the archive's own library packed", () => {
  const f4 = numbers(unblosc(bytes(SINGLE)), "<f4"), f2 = numbers(unblosc(bytes(HALF)), "<f2");
  assert.equal(f4.length, 1500);
  for (let i = 0; i < 1500; i++) {
    assert.ok(Math.abs(f4[i] - (Math.sin(i / 40) * 9 + (i % 97 ? 0 : 0.37))) < 1e-5, `single ${i}`);
    assert.ok(Math.abs(f2[i] - Math.sin(i / 40) * 9) < 0.056, `half ${i}`);
  }
  numbers(unblosc(bytes(BLOCKS)), "<f4").forEach((v, i) => assert.equal(v, i >> 1));
});

test("a damaged or short file is refused", () => {
  assert.throws(() => unblosc(bytes(SINGLE).slice(0, 400)), /cut short/);
  const bad = new Uint8Array(bytes(HALF));
  bad.fill(255, 24, 40); // the first instructions, right after the header
  assert.throws(() => unblosc(bad.buffer), /damaged/);
});

test("places land where NOAA's own grid puts them", () => {
  // HRRR's published first grid point: 21.138123 N, 122.719528 W.
  const [c, r] = toGrid(21.138123, -122.719528);
  assert.ok(Math.abs(c) < 0.01 && Math.abs(r) < 0.01, `${c}, ${r}`);
  const back = fromGrid(...toGrid(40.78, -111.5));
  assert.ok(Math.abs(back.lat - 40.78) < 1e-9 && Math.abs(back.lon + 111.5) < 1e-9);
});

/** A tile as the archive would serve it, stored without packing. */
function tile(value: (h: number, r: number, c: number) => number, T = 2): ArrayBuffer {
  const v = Float32Array.from({ length: T * 150 * 150 }, (_, i) => value(Math.floor(i / 22500), Math.floor(i / 150) % 150, i % 150));
  const out = new Uint8Array(16 + v.byteLength), d = new DataView(out.buffer);
  out.set([2, 1, 2, 4]);
  d.setUint32(4, v.byteLength, true);
  d.setUint32(8, v.byteLength, true);
  d.setUint32(12, out.length, true);
  out.set(new Uint8Array(v.buffer), 16);
  return out.buffer;
}
const box = { south: 40.76, west: -111.52, north: 40.82, east: -111.45 };
const about = JSON.stringify({ dtype: "<f4", chunks: [2, 150, 150], shape: [2, 1059, 1799] });

test("reads the newest finished run, with true compass directions and empty tiles as zero", async () => {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    if (url.includes("_20z_")) return new Response("", { status: 404 }); // the 20:00 run isn't there yet
    if (url.endsWith(".zarray")) return new Response(about);
    if (/DSWRF|APCP|SNOD/.test(url)) return new Response("", { status: 404 });
    const v = url.includes("UGRD") ? 5 : url.includes("VGRD") ? 0 : url.includes("GUST") ? 3 : url.includes("TMP") ? 293.15 : 20;
    return new Response(tile((h) => v + (url.includes("TMP") ? h : 0)));
  };
  const m = await fetchModel(box, new Date("2026-08-01T21:20Z"), get);
  assert.equal(m.made.toISOString(), "2026-08-01T19:00:00.000Z");
  assert.deepEqual(m.times.map((t) => t.toISOString().slice(11, 16)), ["20:00", "21:00"]);
  assert.equal(m.points.length, m.cols * m.rows);
  assert.ok(m.points[0].lat <= box.south && m.points.at(-1)!.lat >= box.north);
  const w = m.at[1][0];
  assert.ok(Math.abs(w.tempC - 21) < 0.01 && Math.abs(w.windSpeed - 5) < 1e-5 && w.windGust === w.windSpeed);
  // This far west the model's rows run 8.7 degrees north of true east, so wind along them comes from 261.3, not 270.
  assert.ok(Math.abs(w.windFromDeg - 261.3) < 0.3, `from ${w.windFromDeg}`);
  assert.deepEqual([w.solar, w.rain, w.snowDepth], [0, 0, 0]);
  assert.ok(asked.every((u) => !/40\.|111\./.test(u)), "the address of the map must not be sent");
});

test("a missing wind file is an error, not calm", async () => {
  const get = async (url: string) => (url.endsWith(".zarray") ? new Response(about) : new Response("", { status: 404 }));
  await assert.rejects(fetchModel(box, new Date("2026-08-01T21:20Z"), get), /didn't load/);
});

const map = { center: { lat: 40.7831, lon: -111.4955 }, focus: [2500, 2100] as [number, number], size_m: 12000, grid: { px: 1200, cell_m: 10 } }, here = { x: 0, y: 0 };

test("fire cells know where they are", () => {
  // The map's own corners, worked out with PROJ from its UTM extent, are within 100 m.
  const at = placeOf(map, here), focus = at(249.5, 1200 - 210.5);
  assert.ok(Math.abs(focus.lat - 40.7831) < 1e-9 && Math.abs(focus.lon + 111.4955) < 1e-9);
  assert.ok(at(0, 0).lat > at(0, 1199).lat && at(0, 0).lon < at(1199, 0).lon, "row 0 is the north edge");
  // Move the window 9 km west and 3 km south, and the same spot is 900 columns further east and 300 rows further north in it.
  const moved = placeOf(map, { x: -9000, y: -3000 }), same = moved(249.5 + 900, 1200 - 210.5 - 300);
  assert.ok(Math.abs(same.lat - focus.lat) < 1e-9 && Math.abs(same.lon - focus.lon) < 1e-9, "a moved window still knows where it is");
});

test("live winds cover the whole map, survive the trip to a worker, and set the shown wind for their hours only", async () => {
  const get = async (url: string) => {
    if (url.endsWith(".zarray")) return new Response(about);
    if (/DSWRF|APCP|SNOD/.test(url)) return new Response("", { status: 404 });
    const v = url.includes("UGRD") ? 5 : url.includes("GUST") ? 9 : url.includes("TMP") ? 293.15 : 0;
    return new Response(tile(() => v));
  };
  const { run, winds } = structuredClone(await liveWinds(map, here, get)), f = winds.fields[0], [a, b, c, d, e, g] = f.place;
  for (const [q, r] of [[0, 0], [1199, 0], [0, 1199], [1199, 1199]]) {
    const x = a + b * q + c * r, y = d + e * q + g * r;
    assert.ok(x >= 0 && y >= 0 && x <= f.cols - 1 && y <= f.rows - 1, `corner ${q}, ${r} is off the grid`);
  }
  const hour = (time: Date) => ({ time, w: { windSpeed: 1, windGust: 2, windFromDeg: 90, tempC: 20, rh: 20, solar: 0, rain: 0, snowDepth: 0, liveHerb: 30, liveWoody: 80 } });
  const [before, during] = withModelWind([hour(new Date(run.made.getTime() - 3600e3)), hour(run.times[0])], run, 40.7831, -111.4955);
  assert.equal(before.w.windSpeed, 1);
  assert.ok(Math.abs(during.w.windSpeed - 5) < 1e-4 && during.w.windGust === 9 && during.w.tempC === 20);
});
