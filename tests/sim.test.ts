import { test } from "node:test";
import assert from "node:assert/strict";
import { FireSim, UNBURNED, type SimInput, type Structure } from "../src/fire/sim.ts";
import type { Weather } from "../src/fire/weather.ts";

const n = 121;
const cell = 10;
function flat(fuel = 102, opts: Partial<SimInput> = {}): SimInput {
  return {
    n, cell,
    elev: new Float32Array(n * n).fill(2000),
    fuel: new Uint8Array(n * n).fill(fuel),
    canopyCover: new Uint8Array(n * n),
    canopyHeight: new Uint8Array(n * n),
    structures: [],
    hazards: [],
    seed: 7,
    ...opts,
  };
}
const calm: Weather = { windSpeed: 0, windGust: 0, windFromDeg: 270, tempC: 30, rh: 15, liveHerb: 30, liveWoody: 80, snowDepth: 0 };
const west: Weather = { ...calm, windSpeed: 6, windGust: 6, windFromDeg: 270 };

/** Burned distance from the centre along a row or column, metres. */
function reach(sim: FireSim, dc: number, dr: number): number {
  const c0 = (n - 1) / 2;
  let k = 0;
  while (true) {
    const c = c0 + dc * (k + 1), r = c0 + dr * (k + 1);
    if (c < 0 || r < 0 || c >= n || r >= n || sim.state[r * n + c] === UNBURNED) break;
    k++;
  }
  return k * cell;
}

test("no wind on flat ground burns a near circle at the Rothermel rate", () => {
  const sim = new FireSim(flat());
  sim.spotting = false;
  sim.setWeather(calm);
  const ros = sim.rosAt(0);
  sim.ignite(60, 60);
  const t = 300 / ros; // long enough to go ~300 m
  sim.advance(t);
  const dists = [reach(sim, 1, 0), reach(sim, -1, 0), reach(sim, 0, 1), reach(sim, 0, -1)];
  for (const d of dists) assert.ok(Math.abs(d - 300) <= 20, `reach ${d} m vs 300 m expected (${dists})`);
  const diag = reach(sim, 1, 1) * Math.SQRT2;
  assert.ok(Math.abs(diag - 300) <= 25, `diagonal reach ${diag}`);
});

test("a west wind pushes the head east, with a slow backing fire", () => {
  const sim = new FireSim(flat());
  sim.spotting = false;
  sim.setWeather(west);
  sim.ignite(30, 60);
  const ros = sim.rosAt(60 * n + 30);
  sim.advance(400 / ros);
  const head = reach2(sim, 30, 60, 1);
  const back = reach2(sim, 30, 60, -1);
  assert.ok(Math.abs(head - 400) <= 50, `head ran ${head} m, expected ~400`);
  assert.ok(back < head / 4, `backing ${back} m vs head ${head} m`);
});

function reach2(sim: FireSim, c0: number, r0: number, dir: number): number {
  let k = 0;
  while (true) {
    const c = c0 + dir * (k + 1);
    if (c < 0 || c >= n || sim.state[r0 * n + c] === UNBURNED) break;
    k++;
  }
  return k * cell;
}

test("fire runs faster uphill", () => {
  const elev = new Float32Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) elev[r * n + c] = 2000 + c * cell * 0.4; // 40% slope rising east
  const sim = new FireSim(flat(102, { elev }));
  sim.spotting = false;
  sim.setWeather(calm);
  sim.ignite(60, 60);
  sim.advance(600);
  assert.ok(reach(sim, 1, 0) > 2 * reach(sim, -1, 0), `uphill ${reach(sim, 1, 0)} vs downhill ${reach(sim, -1, 0)}`);
});

test("a cleared break one cell wide stops surface fire without embers", () => {
  const fuel = new Uint8Array(n * n).fill(102);
  for (let r = 0; r < n; r++) fuel[r * n + 70] = 99; // north-south line of bare ground
  const sim = new FireSim(flat(102, { fuel }));
  sim.spotting = false;
  sim.setWeather(west);
  sim.ignite(30, 60);
  sim.advance(3 * 3600);
  for (let r = 0; r < n; r++) for (let c = 71; c < n; c++) assert.equal(sim.state[r * n + c], UNBURNED);
});

test("wet fuel or snow doesn't burn", () => {
  const sim = new FireSim(flat());
  sim.setWeather({ ...calm, snowDepth: 0.3 });
  sim.ignite(60, 60);
  sim.advance(600);
  assert.ok(sim.stats().burnedHa <= 0.01);
});

test("a home in the path catches fire, and a hardened home with cleared ground around it holds", () => {
  const home = (hardened: boolean): Structure => ({ id: 1, kind: "home", cells: [60 * n + 80], col: 80, row: 60, hardened });
  const run = (hardened: boolean, clear: boolean) => {
    const fuel = new Uint8Array(n * n).fill(145); // SH5: tall, dry shrubs
    if (clear) for (let r = 57; r <= 63; r++) for (let c = 77; c <= 83; c++) fuel[r * n + c] = 99;
    let lost = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const sim = new FireSim(flat(145, { fuel, structures: [home(hardened)], seed }));
      sim.spotting = false;
      sim.setWeather(west);
      sim.ignite(40, 60);
      sim.advance(2 * 3600);
      lost += sim.stats().homesLost;
    }
    return lost;
  };
  assert.ok(run(false, false) >= 8, "an unprotected home in tall brush should almost always burn");
  assert.ok(run(true, true) <= 3, "hardened with 30 m cleared should mostly survive");
});

test("a propane tank fails when fire reaches it", () => {
  const sim = new FireSim(flat(102, { hazards: [{ kind: "propane", col: 70, row: 60, radius: 20 }] }));
  sim.spotting = false;
  sim.setWeather(west);
  sim.ignite(50, 60);
  sim.advance(3600);
  assert.ok(sim.events.some((e) => e.kind === "hazard"));
});

test("same seed, same fire", () => {
  const go = () => {
    const sim = new FireSim(flat(145, { seed: 42 }));
    sim.setWeather({ ...west, windGust: 12 });
    sim.ignite(20, 60);
    sim.advance(1800);
    return sim.stats();
  };
  assert.deepEqual(go(), go());
});
